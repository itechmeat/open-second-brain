/**
 * Operator-readable session handoff notes (Agent Surface Suite,
 * t_28afa4d2).
 *
 * A handoff answers four questions a session leaves behind: what was
 * asked, what got done, what was learned, and what the next session
 * should pick up first. Extraction is deterministic regex over the
 * normalised turns - no LLM - so the note is reproducible and cheap;
 * the source session file remains the lossless record.
 */

import { join, relative, resolve } from "node:path";

import type { CheckoutState } from "../audit/lineage/git-identity.ts";
import type { FrontmatterMap } from "../text/index.ts";
import {
  REDACTION_PLACEHOLDER,
  redactRawOutput,
  stripPrivateAndSignIn,
  stripSignInSecrets,
} from "../redactor.ts";
import { formatFrontmatter } from "../vault.ts";
import { assertLaneWrite, withHeldFields, writeLanePage } from "../store/lane-pages.ts";
import { logRefsNamePrivatePage } from "../store/reference-privacy.ts";
import { computeSourceStamp } from "../sources/freshness.ts";
import {
  CHECKOUT_FIELDS,
  REMOTE_DENY_VISIBILITY_TOKEN,
  isoDate,
  isoSecond,
} from "../paths/index.ts";
import { pathIsInside, toPosix } from "../path-safety.ts";
import { neutralizeSingleLine, resolveSessionScope } from "../text/index.ts";
import type { SessionTurn } from "../paths/index.ts";

export interface HandoffNoteOptions {
  /** Raw session id or workstream label; normalised to a scope slug. */
  readonly sessionId: string;
  readonly agent: string;
  readonly now?: Date;
}

export interface WriteHandoffNoteInput extends HandoffNoteOptions {
  readonly turns: ReadonlyArray<SessionTurn>;
  /**
   * On-disk artifacts this note derives from (the recorded transcript,
   * typically). When present, the source-freshness contract
   * (`source_paths` / `source_hashes`) is stamped into the frontmatter
   * so the note participates in stale/orphaned detection
   * (continuity-hygiene-freshness suite).
   */
  readonly sourcePaths?: ReadonlyArray<string>;
  /** The project key of the session's folder. */
  readonly project?: string;
  /**
   * The state of the checkout the session ended in, stored as flat
   * `workspace_*` fields; `null` when its folder attests none. Absent for a
   * note that is derived again: the page keeps the project and the state it
   * was written with.
   */
  readonly workspace?: CheckoutState | null;
  /**
   * Whether `project` and `workspace` are of the folder the caller stands in,
   * because nothing names the session's: they fill a page that holds neither
   * and replace nothing.
   */
  readonly placeAssumed?: boolean;
  /**
   * Exact page path to (over)write instead of the default
   * `Brain/handoffs/<date>-<scope>.md` - the targeted-recompile
   * executor re-derives a stale note IN PLACE so its identity and
   * backlinks survive.
   */
  readonly targetPath?: string;
}

export interface HandoffNoteResult {
  readonly path: string;
  readonly scope: string;
  readonly content: string;
}

/** The frontmatter fields of {@link WriteHandoffNoteInput.workspace}. */
const WORKSPACE_FIELDS = CHECKOUT_FIELDS satisfies Record<keyof CheckoutState, string>;

/** Where the session ran, as its page holds it. */
const PLACE_FIELDS: ReadonlyArray<string> = ["project", ...Object.values(WORKSPACE_FIELDS)];

function workspaceFields(state: CheckoutState): Record<string, string> {
  return Object.fromEntries(
    (Object.keys(WORKSPACE_FIELDS) as (keyof CheckoutState)[]).flatMap((key) => {
      const value = state[key];
      return value === undefined ? [] : [[WORKSPACE_FIELDS[key], value]];
    }),
  );
}

const MAX_LINES_PER_SECTION = 5;
const MAX_REQUEST_CHARS = 500;

const COMPLETED_RE = /\b(done|completed|shipped|merged|fixed|implemented|created|added)\b/iu;
const LEARNED_RE = /\b(learned|discovered|turns out|note that|important|gotcha)\b/iu;
const NEXT_RE = /\b(next step|next session|todo|remaining|follow-up|later|pick up)\b/iu;

/** Tool names whose input.file_path marks a changed file. */
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "apply_patch", "NotebookEdit"]);

function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function collectMatching(
  turns: ReadonlyArray<SessionTurn>,
  roles: ReadonlySet<SessionTurn["role"]>,
  re: RegExp,
): string[] {
  const out: string[] = [];
  for (const turn of turns) {
    if (!roles.has(turn.role) || !turn.text) continue;
    for (const line of lines(turn.text)) {
      if (!re.test(line)) continue;
      if (!out.includes(line)) out.push(line);
      if (out.length >= MAX_LINES_PER_SECTION) return out;
    }
  }
  return out;
}

function collectChangedFiles(turns: ReadonlyArray<SessionTurn>): string[] {
  const out: string[] = [];
  for (const turn of turns) {
    for (const call of turn.toolCalls ?? []) {
      if (!WRITE_TOOLS.has(call.name)) continue;
      const filePath = call.input["file_path"] ?? call.input["path"];
      if (typeof filePath !== "string" || filePath.length === 0) continue;
      if (!out.includes(filePath)) out.push(filePath);
    }
  }
  return out;
}

function section(title: string, entries: ReadonlyArray<string>): string {
  const body =
    entries.length === 0 ? "(none captured)" : entries.map((entry) => `- ${entry}`).join("\n");
  return `## ${title}\n\n${body}`;
}

/** The roles whose words the note quotes. */
const QUOTED_ROLES: ReadonlySet<SessionTurn["role"]> = new Set(["user", "assistant"]);

/**
 * `text` with the values of passwords, keys and tokens hidden, the login of an
 * address and a token known by its vendor's prefix too. The note is short and
 * may travel to other machines: a name that starts like such a token is the
 * smaller loss.
 */
function withoutSecrets(text: string): string {
  return redactRawOutput(text, {
    maxInput: Number.POSITIVE_INFINITY,
    redactUrlCredentials: true,
    redactVendorTokens: true,
  });
}

/** A line whose end still waits for the value of a secret, without the marks around it. */
const AWAITS_VALUE_RE = /(?:[:=]|\b(?:bearer|basic|token))[ \t]*["'`]?$/iu;

/** The marks of a list, a quote, a heading and emphasis around the words of a line. */
const LINE_MARKS_RE = /^(?:[-*+>#]+[ \t]+)*[*_`]*|[*_`]+$/gu;

/** What may stand between a label and its value: a fence, bare marks or the word of a scheme. */
const BEFORE_VALUE_RE = /^(?:(?:`{3,}|~{3,})[^\s`~]*|["'`*_>-]+|basic|bearer|token)$/iu;

/** Stands for a value, to ask whether a label is one of a secret. */
const VALUE_PROBE = "x1y2z3w4";

/** Stands for a one-time code, which only its own label makes one. */
const CODE_PROBE = "482913";

/** A label the value of a secret stands below. */
interface OpenLabel {
  readonly words: string;
  /** Whether any one word below it is the value. */
  readonly takesAnyWord: boolean;
}

const hideSecrets = (value: string): string => withoutSecrets(stripSignInSecrets(value));

/** The label a secret is given below, or null when `line` ends in none. */
function openLabel(line: string): OpenLabel | null {
  const label = neutralizeSingleLine(line).trim().replace(LINE_MARKS_RE, "").replace(/[*`]/gu, "");
  if (!AWAITS_VALUE_RE.test(label)) return null;
  const isHidden = (value: string): boolean =>
    hideSecrets(`${label} ${value}`) !== `${label} ${value}`;
  const takesAnyWord = isHidden(VALUE_PROBE);
  return takesAnyWord || isHidden(CODE_PROBE) ? { words: label, takesAnyWord } : null;
}

/**
 * `text` with each value hidden that stands on a line below its label. One
 * word below the label of a password, key or token is the value whatever it
 * looks like; of anything else only what the label would hide on its own line,
 * and a list below a label is no value. What the text as a whole hides is left
 * as it is for that: a value over several lines is known by its shape.
 */
function withoutValuesBelow(text: string): string {
  const whole = withoutSecrets(text);
  const out: string[] = [];
  let label: OpenLabel | null = null;
  for (const line of text.split("\n")) {
    const plain = neutralizeSingleLine(line).trim();
    const isBetween = label !== null && (plain === "" || BEFORE_VALUE_RE.test(plain));
    if (isBetween) {
      out.push(line);
      continue;
    }
    const nextLabel = openLabel(line);
    if (label === null || nextLabel !== null) {
      out.push(line);
      label = nextLabel;
      continue;
    }
    // Hidden with the lines around it, and not for a second secret of its own.
    if (!whole.includes(line.trim()) && withoutSecrets(line) === line) {
      out.push(line);
      label = null;
      continue;
    }
    const words = plain.replace(LINE_MARKS_RE, "");
    const isOneWord = !/\s/u.test(words);
    // The lines of an indented value go with the first by its indent.
    const indent = /^\s*/u.exec(line)![0];
    if (isOneWord && label.takesAnyWord) out.push(indent + REDACTION_PLACEHOLDER);
    else if (!isOneWord && /^[-*+]\s/u.test(plain)) out.push(line);
    else {
      const before = label.words;
      const joined = `${before} ${words}`;
      const hidden = hideSecrets(joined);
      const value = hidden.slice(hidden.startsWith(before) ? before.length + 1 : 0);
      out.push(hidden === joined ? line : indent + value);
    }
    label = null;
  }
  return out.join("\n");
}

/**
 * What was said, line by line without its secrets, by the rule the block of a
 * session start goes by on its one line: a value on the line below its label
 * and one parted by an invisible character are hidden too. A line that holds
 * neither stays as it was said.
 */
function saidWithoutSecrets(text: string): string {
  return withoutSecrets(withoutValuesBelow(stripPrivateAndSignIn(text)))
    .split("\n")
    .map((line) => {
      const plain = neutralizeSingleLine(line).trim();
      if (plain === line.trim()) return line;
      const shown = hideSecrets(plain);
      return shown === plain ? line : shown;
    })
    .join("\n");
}

/**
 * Render the handoff note body (without frontmatter). Pure. The note is open and
 * takes single lines, so a private region of a turn is cut before any is taken:
 * its tags may stand on other lines. So are one-time codes, login links and
 * every other secret, whose label may stand on another line than its value, or
 * whose end past the limit of the request.
 */
export function buildHandoffNote(
  recorded: ReadonlyArray<SessionTurn>,
  opts: HandoffNoteOptions,
): string {
  const turns = recorded.map((turn) =>
    turn.text && QUOTED_ROLES.has(turn.role)
      ? { ...turn, text: saidWithoutSecrets(turn.text) }
      : turn,
  );
  const firstUser = turns.find((turn) => turn.role === "user" && turn.text);
  const request = firstUser?.text?.trim().slice(0, MAX_REQUEST_CHARS) ?? "(none captured)";
  const assistantRoles = new Set<SessionTurn["role"]>(["assistant"]);

  const completed = collectMatching(turns, assistantRoles, COMPLETED_RE);
  const learned = collectMatching(turns, QUOTED_ROLES, LEARNED_RE);
  const nextSteps = collectMatching(turns, QUOTED_ROLES, NEXT_RE);
  // Two paths may differ in the hidden part alone.
  const files = new Set(collectChangedFiles(turns).map(hideSecrets));

  return [
    `# Handoff - ${opts.sessionId}`,
    "",
    `Agent ${opts.agent}, ${turns.length} turn(s).`,
    "",
    `## Request\n\n${request}`,
    "",
    section("Completed work", completed),
    "",
    section("Files changed", [...files]),
    "",
    section("Learned context", learned),
    "",
    section("Next steps", nextSteps),
    "",
  ].join("\n");
}

/** Whether a file the session changed is a private page of the vault: the note lists it by path. */
function changedPrivatePage(vault: string, turns: ReadonlyArray<SessionTurn>): boolean {
  const pages = collectChangedFiles(turns)
    .map((file) => resolve(vault, file))
    .filter((file) => pathIsInside(file, vault))
    .map((file) => toPosix(relative(vault, file)));
  return logRefsNamePrivatePage(vault, pages);
}

/** Build and persist the note at `Brain/handoffs/<date>-<scope>.md`. */
export function writeHandoffNote(vault: string, input: WriteHandoffNoteInput): HandoffNoteResult {
  // Vault-identity write guard (context-integrity-gates, Unit J) on an
  // unswitched machine; a store-only one writes a lane-entry record.
  assertLaneWrite(vault);
  const now = input.now ?? new Date();
  const scope = resolveSessionScope(input.sessionId);
  const dir = join(vault, "Brain", "handoffs");
  const path = input.targetPath ?? join(dir, `${isoDate(now)}-${scope}.md`);
  const body = buildHandoffNote(input.turns, input);
  const held = input.placeAssumed === true ? withHeldFields(vault, path, {}) : {};
  const { project, workspace } = PLACE_FIELDS.some((field) => field in held) ? {} : input;
  // The frontmatter is a MAP handed to the shared emitter, not a string
  // assembled here. The hand-rolled version quoted the caller-supplied
  // scalars with `JSON.stringify` to stop a YAML-significant character
  // or a newline in a session id breaking the block; `formatFrontmatter`
  // already owns that rule, and owns it more completely - it quotes on
  // the same structural test the PARSER uses and escapes the backslash
  // and control characters `JSON.stringify` alone left to chance. One
  // emitter, so a note this module writes and a note the vault reader
  // parses cannot disagree about quoting.
  const rendered: FrontmatterMap = {
    session_id: input.sessionId,
    scope,
    agent: input.agent,
    created_at: isoSecond(now),
    turns: input.turns.length,
    ...(project !== undefined ? { project } : {}),
    ...(workspace ? workspaceFields(workspace) : {}),
    ...(changedPrivatePage(vault, input.turns) ? { visibility: REMOTE_DENY_VISIBILITY_TOKEN } : {}),
    ...(input.sourcePaths !== undefined && input.sourcePaths.length > 0
      ? computeSourceStamp(vault, input.sourcePaths)
      : {}),
  };
  // The stamp is written only when source paths were given. A write that
  // asked for the checkout replaces what the page held of it whole, with
  // nothing where the folder is no repository.
  const metadata = withHeldFields(vault, path, rendered, [
    "source_paths",
    "source_hashes",
    ...(workspace !== undefined ? PLACE_FIELDS : []),
  ]);
  // `overwrite` because both callers re-derive in place: the SessionEnd
  // hook rewrites the day's note and the targeted-recompile executor
  // refreshes an existing one by path. The atomic writer creates the
  // parent directory, so the note is never observed half-written and no
  // `mkdirSync` is needed ahead of it.
  writeLanePage(vault, path, metadata, body, { overwrite: true });
  return Object.freeze({ path, scope, content: formatFrontmatter(metadata, body) });
}
