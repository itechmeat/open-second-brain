/**
 * The end-of-turn ask check (change stale-session-after-update, design
 * D7.2; spec `pulse-owner-asks`): what an agent asks the owner in its
 * final message reaches the pulse board.
 *
 * It runs inside the Stop log guardrail's hook (`hooks/stop-log-guardrail.ts`),
 * which composes both continuations; this module reads and decides, and
 * prints nothing.
 *
 * Question lines. Only the final assistant message the Stop payload
 * carries (`last_assistant_message`) is read. A question line is a line
 * outside fenced code and not quoted (`>`), with inline code spans
 * removed, whose last character, after closing marks (`*`, `_`, quotes,
 * `)`, `]`) and white space are stripped and the token references at its
 * end set aside, is `?` or `？`; or one where a reply-sign reference
 * (`=` with a word: `=osb4`, `=12`, `=invented`) stands anywhere after a
 * question mark. Inline code spans are found per paragraph (the lines
 * between blank lines, fences and quoted lines), as CommonMark finds them:
 * a run of backticks opens a span that the next run of the same length in
 * the paragraph closes, on its line or a later one, and the search goes
 * on after it; a run with no such closing run is text, its backticks
 * literal, and the search goes on right after it. Each line is then
 * judged by its own text outside the spans, so the text between a span
 * that closes and the next one that opens counts, and a span that never
 * closes leaves the earlier spans as they are. A fence
 * is three or more backticks or tildes after any indentation and the
 * markers of the list items that hold it (`- `, `* `, `+ `, `1. `, `1) `),
 * and a backtick fence's info text holds no backtick; it is closed by a
 * line of the same mark at least as long, at any indentation. A token reference at the end after the question mark is a
 * reply-sign reference or a bare word of a token's form (`osb4`), alone or
 * in brackets, at most eight of them. A token written after the question
 * mark is that line's token, checked like any other, so
 * `Continue? =invented` and `Continue? Item =invented.` are uncovered
 * question lines: the place of the token is no way around the check. A
 * question line is covered only when the line itself names the token of an
 * open or answered item of the board whose kind is `question`, `approval`
 * or `action`: `=osb4`, or `osb4` as a whole word (no letter, digit or
 * underscore on either side) in any letter case; a number of an earlier
 * release (`=12`) only with its reply sign, since a bare number is no
 * token. The token of a notice covers no question (change pulse-notices):
 * a notice is news, counted apart from what waits for the owner, so a
 * question written against one would never be shown to the owner as an
 * ask. A line that names only a notice is uncovered like a line with no
 * token; one that names a notice and an ask is covered.
 *
 * Where it runs: a main session with a person in it (no `agent_id`, not a
 * child session, not an automated run), a final message with a question
 * line, the switch on (`pulse_ask_check_enabled`, default on), a payload
 * working folder that gives a group (the rule a `brain_pulse` write
 * applies), a machine on the brain store, a board snapshot that reads and
 * an uncovered question line. In every other case it answers `null`,
 * silently. The message is scanned first: a message that holds no question
 * line touches nothing on disk here, the machine config included; only
 * then are the switch, the store and the snapshot read (the snapshot only
 * as a regular file under `PULSE_SNAPSHOT_MAX_BYTES`, so a FIFO or a flood
 * at its place is no snapshot). Nothing is read under the payload's
 * working folder: one that is not empty always gives a group, so no
 * pointer file there is looked up. The store is found as every command
 * finds it, through the pointer files of the process's own working folder
 * and its parents and the machine config's profiles, each read only as a
 * bounded regular file opened without waiting (`pointer.ts`,
 * `profiles.ts`), so no file there holds the hook. The enclosing hook
 * still does its own work on every Stop: the guardrail's switch in the
 * machine config, the transcript and the hand-over.
 *
 * Limits (stated in the spec and the documentation): an advisory
 * heuristic. It misses an ask without a question mark, takes a rhetorical
 * or quoted question outside code for an ask, cannot tell that the token on
 * a line belongs to that line's question, and guarantees nothing about what
 * the agent then does. The hook continues the turn at most once
 * (`stop_hook_active`). Never throws.
 */

import { resolvePulseAskCheckEnabled } from "../../src/core/config.ts";
import { PULSE_CHILD_ROLE, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import { TOKEN_PATTERN } from "../../src/core/pulse/resolver.ts";
import { automatedRun } from "./automated-run.ts";
import type { HookPayloadBase } from "./stdin.ts";

/** The item kind whose token covers no question: a notice asks the owner nothing. */
const NOTICE_KIND = "notice";

/** How many uncovered lines the text quotes. */
export const PULSE_ASK_QUOTED_LINES = 3;

/** How many characters of one quoted line the text keeps, the cut mark included. */
export const PULSE_ASK_QUOTE_CHARS = 80;

/** The marks stripped from a line's end before its last character is read. */
const CLOSING_MARKS: ReadonlySet<string> = new Set(["*", "_", '"', "'", "”", "’", "»", ")", "]"]);

/** The marks that end a question. */
const QUESTION_MARKS: ReadonlySet<string> = new Set(["?", "？"]);

/**
 * A fence's opening: any indentation and the markers of the list items
 * that hold it, then three or more backticks or tildes, then its info text.
 */
const FENCE_OPEN_RE = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,}|~{3,})(.*)$/;

/** A fence's closing: a run of backticks or tildes alone on its line, at any indentation. */
const FENCE_CLOSE_RE = /^\s*(`{3,}|~{3,})\s*$/;

/**
 * A token reference at the end of what stands after the question mark:
 * `=` with a word, or a bare word of a token's form (`TOKEN_PATTERN` of
 * the board's resolver), after a space, a bracket, a separator, the
 * question mark itself or the line's start.
 */
const TAIL_REFERENCE_RE = new RegExp(
  `(?:^|(?<=[\\s(\\[,;\u2013\u2014?\uff1f-]))(?:=[\\p{L}\\p{N}_.-]+|${TOKEN_PATTERN})$`,
  "iu",
);

/** How many token references after a question mark are set aside, at most. */
const TAIL_REFERENCES_SET_ASIDE = 8;

/** A question mark, the first of a line. */
const QUESTION_MARK_RE = /[?？]/u;

/**
 * A reply-sign reference anywhere in what follows a question mark (that
 * mark included, so `Continue?=osb9` counts): `=` and a letter, digit or
 * underscore, after white space, a bracket, a separator or a question mark.
 */
const REPLY_REFERENCE_RE = /(?<=[\s([,;–—?？-])=[\p{L}\p{N}_]/u;

/** What may stand between the question mark and a token reference after it, or around one. */
const TAIL_SEPARATORS: ReadonlySet<string> = new Set(["(", "[", ",", ";", "-", "\u2013", "\u2014"]);

/** The length of the run of backticks at `at`. */
function backticksAt(line: string, at: number): number {
  let n = 0;
  while (line[at + n] === "`") n += 1;
  return n;
}

/** `chars` without the closing marks and white space at its end (and, with `separators`, those too). */
function stripEnd(chars: string[], separators: boolean): void {
  while (chars.length > 0) {
    const last = chars[chars.length - 1]!;
    if (CLOSING_MARKS.has(last) || /\s/u.test(last) || (separators && TAIL_SEPARATORS.has(last))) {
      chars.pop();
    } else {
      break;
    }
  }
}

/**
 * Whether a line, inline code removed, is a question line (see the module
 * docblock): a reply-sign reference anywhere after its first question
 * mark, or, closing marks stripped and the token references at its end
 * set aside, a question mark at its end. The references stay on the line,
 * which is then checked for a token like any other.
 */
function asksQuestion(text: string): boolean {
  // One look from the first mark on, so a line of many marks costs one pass.
  const mark = text.search(QUESTION_MARK_RE);
  if (mark !== -1 && REPLY_REFERENCE_RE.test(text.slice(mark))) return true;
  const chars = [...text.trimEnd()];
  stripEnd(chars, false);
  for (let set = 0; ; set += 1) {
    const last = chars[chars.length - 1];
    if (last !== undefined && QUESTION_MARKS.has(last)) return true;
    // A bounded look: a line of endless references is no question line.
    if (set === TAIL_REFERENCES_SET_ASIDE) return false;
    const reference = TAIL_REFERENCE_RE.exec(chars.join(""));
    if (reference === null) return false;
    chars.splice(chars.length - [...reference[0]].length);
    stripEnd(chars, true);
  }
}

/**
 * The question lines of one paragraph's `lines` (see the module docblock):
 * the code spans of the paragraph found across its lines, then each line
 * judged by its text outside them. Linear in the paragraph's length: each
 * run of backticks is looked at once, and the next run of each length is
 * found through a cursor that only moves forward.
 */
function paragraphQuestionLines(lines: ReadonlyArray<string>): string[] {
  const text = lines.join("\n");
  const runs: Array<{ readonly start: number; readonly length: number }> = [];
  for (let i = 0; i < text.length;) {
    if (text[i] !== "`") {
      i += 1;
      continue;
    }
    const n = backticksAt(text, i);
    runs.push({ start: i, length: n });
    i += n;
  }
  // The runs of each length, by their index in `runs`, and how far each was looked at.
  const byLength = new Map<number, number[]>();
  for (const [k, run] of runs.entries()) {
    const same = byLength.get(run.length);
    if (same === undefined) byLength.set(run.length, [k]);
    else same.push(k);
  }
  const cursor = new Map<number, number>();
  const code = new Uint8Array(text.length);
  for (let k = 0; k < runs.length;) {
    const run = runs[k]!;
    const same = byLength.get(run.length)!;
    let c = cursor.get(run.length) ?? 0;
    while (c < same.length && same[c]! <= k) c += 1;
    cursor.set(run.length, c);
    if (c === same.length) {
      // No closing run: the backticks are text, and the search goes on after them.
      k += 1;
      continue;
    }
    const close = runs[same[c]!]!;
    code.fill(1, run.start, close.start + close.length);
    k = same[c]! + 1;
  }
  const out: string[] = [];
  let at = 0;
  for (const line of lines) {
    let outside = "";
    for (let i = 0; i < line.length; i += 1) if (code[at + i] === 0) outside += line[i];
    if (asksQuestion(outside)) out.push(line.trim());
    at += line.length + 1;
  }
  return out;
}

/**
 * The question lines of `message`, each trimmed, in the order they stand
 * (see the module docblock): fenced and quoted lines ask nothing, and the
 * other lines are judged paragraph by paragraph. Pure.
 */
export function questionLines(message: string): string[] {
  const out: string[] = [];
  let fence: { readonly mark: string; readonly length: number } | null = null;
  let paragraph: string[] = [];
  const flush = (): void => {
    if (paragraph.length > 0) out.push(...paragraphQuestionLines(paragraph));
    paragraph = [];
  };
  for (const line of message.split(/\r\n|\r|\n/)) {
    if (fence !== null) {
      // Only a fence of the same mark, at least as long, with nothing after it, closes.
      const run = FENCE_CLOSE_RE.exec(line)?.[1];
      if (run !== undefined && run[0] === fence.mark && run.length >= fence.length) fence = null;
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    const opening = FENCE_OPEN_RE.exec(line);
    // A backtick fence's info text holds no backtick (CommonMark).
    if (opening !== null && !(opening[1]![0] === "`" && opening[2]!.includes("`"))) {
      flush();
      const run = opening[1]!;
      fence = { mark: run[0]!, length: run.length };
      continue;
    }
    if (line.trimStart().startsWith(">")) {
      flush();
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out;
}

/** A character that continues a word, in any script: a token is never part of one. */
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Whether `line` names `token` (see the module docblock): as a whole word,
 * with no letter, digit or underscore on either side, after its reply sign
 * `=` or, for a token with letters, bare.
 */
function namesToken(line: string, token: string): boolean {
  const lower = line.toLowerCase();
  const wanted = token.toLowerCase();
  const bareCounts = /[a-z]/.test(wanted);
  let from = 0;
  for (;;) {
    const at = lower.indexOf(wanted, from);
    if (at === -1) return false;
    from = at + 1;
    const before = at === 0 ? "" : lower[at - 1]!;
    const after = lower[at + wanted.length] ?? "";
    if (WORD_CHAR_RE.test(after)) continue;
    if (before === "=") return true;
    if (bareCounts && !WORD_CHAR_RE.test(before)) return true;
  }
}

/**
 * The question lines of `message` that name none of `tokens`, the tokens
 * of the board's open and answered questions, approvals and actions. Pure.
 */
export function uncoveredQuestionLines(message: string, tokens: Iterable<string>): string[] {
  const known = [...tokens].filter((t) => t.length > 0);
  return questionLines(message).filter((line) => !known.some((t) => namesToken(line, t)));
}

/** One line, cut to {@link PULSE_ASK_QUOTE_CHARS} characters with a cut mark. */
function cut(line: string): string {
  const chars = [...line];
  return chars.length <= PULSE_ASK_QUOTE_CHARS
    ? line
    : `${chars.slice(0, PULSE_ASK_QUOTE_CHARS - 1).join("")}…`;
}

/**
 * The text that continues the turn for the uncovered `lines` (design
 * D7.2): their count, at most three of them quoted and cut, the way to
 * raise them, and that a line which asks the owner nothing needs nothing.
 * It says that a notice asks nothing, so an agent that named a notice's
 * token on its question understands the flag (change pulse-notices).
 * Pure.
 */
export function pulseAskText(lines: ReadonlyArray<string>): string {
  const n = lines.length;
  const one = n === 1;
  const quoted = lines
    .slice(0, PULSE_ASK_QUOTED_LINES)
    .map((line) => `"${cut(line)}"`)
    .join(", ");
  return (
    `Open Second Brain: ${n} ${one ? "line" : "lines"} of your answer ` +
    `${one ? "asks" : "ask"} the owner a question and ${one ? "names" : "name"} no pulse ` +
    `item that asks the owner (a notice asks nothing): ${quoted}. Raise each with ` +
    "brain_pulse and name its token on that line. " +
    "If a line asks the owner nothing, finish without changing anything."
  );
}

/** Whether the payload is a subagent's: a non-empty `agent_id`. */
function subagent(payload: HookPayloadBase): boolean {
  const id = (payload as { readonly agent_id?: unknown }).agent_id;
  return typeof id === "string" && id.length > 0;
}

/** What the check reads beside the payload; the process's own by default. */
export interface PulseAskCheckOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly configPath?: string;
}

/**
 * The ask check's text for a Stop `payload`, or `null` when it has nothing
 * to say or must stay silent (see the module docblock). Never throws.
 */
export async function pulseAskCheck(
  payload: HookPayloadBase,
  options: PulseAskCheckOptions = {},
): Promise<string | null> {
  try {
    const env = options.env ?? process.env;
    const { configPath } = options;
    if (payload.stop_hook_active === true) return null;
    if (subagent(payload)) return null;
    if (env[SESSION_ROLE_ENV] === PULSE_CHILD_ROLE) return null;
    if (automatedRun(env)) return null;
    const message = payload.last_assistant_message;
    if (typeof message !== "string" || message.length === 0) return null;
    // A payload working folder, the rule a `brain_pulse` write applies: one
    // that is not empty always gives a group, so no project is looked up
    // here (that read the folder's pointer file with no bound: review of
    // the asks, finding 3).
    if (typeof payload.cwd !== "string" || payload.cwd.trim() === "") return null;
    // The message first: one that asks nothing touches nothing on disk.
    if (questionLines(message).length === 0) return null;
    if (!resolvePulseAskCheckEnabled(configPath)) return null;
    const [{ openPulseStore }, { readPulseSnapshot }] = await Promise.all([
      import("../../src/core/pulse/handler.ts"),
      import("../../src/core/pulse/snapshot.ts"),
    ]);
    const store = openPulseStore(configPath).store;
    if (store === null) return null;
    const snapshot = readPulseSnapshot(store);
    if (snapshot === null) return null;
    // Only an ask covers a question: a notice is news, counted apart from
    // what waits for the owner, and asks nothing (change pulse-notices).
    const tokens = snapshot.groups.flatMap((group) =>
      group.items
        .filter(
          (item) =>
            (item.state === "open" || item.state === "answered") && item.kind !== NOTICE_KIND,
        )
        .map((item) => item.number),
    );
    const uncovered = uncoveredQuestionLines(message, tokens);
    return uncovered.length === 0 ? null : pulseAskText(uncovered);
  } catch {
    return null;
  }
}
