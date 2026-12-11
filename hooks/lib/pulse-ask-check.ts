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
 * (`=` with a word: `=o2b4`, `=12`, `=invented`) stands anywhere after a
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
 * reply-sign reference or a bare word of a token's form (`o2b4`), alone or
 * in brackets, at most eight of them. A token written after the question
 * mark is that line's token, checked like any other, so
 * `Continue? =invented` and `Continue? Item =invented.` are uncovered
 * question lines: the place of the token is no way around the check. A
 * question line is covered only when the line itself names the token of an
 * open or answered item of the board whose kind is `question`, `approval`
 * or `action`: `=o2b4`, or `o2b4` as a whole word (no letter, digit or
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
 * The other half of the rule (the pulse ask rule, both halves): no item
 * on the board means nothing is asked, so an agent never ends a turn
 * waiting for the owner's word. A closing line such as "Waiting for your
 * word" or "Say do the pass and I will" has no question mark, so:
 *
 * 1. Structural gates first, no prose read. The check stays silent when
 *    this turn raised or edited an ask (a `brain_pulse` write of the turn
 *    whose change is a raise or an edit of something but a notice, or a
 *    write through the shell bridge `o2b tool-call brain_pulse`, read
 *    coarsely: any write counts), when the session already holds an open
 *    ask of its own (the snapshot item's `session`, the stamp of the
 *    session that raised it, equal to this session's stamp), or when the
 *    payload says background work is still running (`background_tasks`
 *    of Claude Code, `backgroundTasks` of Grok Build: a non-empty list).
 * 2. The question-mark rule above, as before: its hit names the source
 *    `question_mark`.
 * 3. Where none fired, the last line of the closing prose names no ask's
 *    token, and a decision model is configured and enabled for
 *    the `pulse_ask` use (`src/core/pulse/ask-verdict.ts`; on by default
 *    where a decision model is enabled, never enabling one): the closing
 *    prose of the message, code and quoted lines removed, and the head of
 *    the owner's last message from the transcript (none when the person
 *    did not start the turn), both cut, go to the
 *    model for one binary verdict under the hook's budget, fail open. A
 *    verdict of waiting is a hit with the source `model`. With no decision
 *    model nothing guesses from phrases: an ask without a question mark is
 *    still missed there.
 *
 * The text of a hit names two ways and no third: raise the item and name
 * its token on that line, or take the decision and do the step now.
 *
 * Limits (stated in the spec and the documentation): an advisory
 * heuristic. The question-mark rule takes a rhetorical or quoted question
 * outside code for an ask and cannot tell that the token on a line belongs
 * to that line's question; the model's verdict is a probability held to a
 * threshold, wrong sometimes in both directions; neither guarantees
 * anything about what the agent then does. The hook continues the turn at
 * most once (`stop_hook_active`). Never throws.
 */

import { sessionStamp } from "../../src/core/agent-context/session-identity.ts";
import { resolvePulseAskCheckEnabled } from "../../src/core/config.ts";
import { decisionModelModeFor } from "../../src/core/decision-model/config.ts";
import {
  askVerdictConfig,
  closingProse,
  runAskVerdict,
  type AskVerdictFn,
} from "../../src/core/pulse/ask-verdict.ts";
import { PULSE_CHILD_ROLE, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import { TOKEN_PATTERN } from "../../src/core/pulse/resolver.ts";
import { detectHookRuntime, runsPulseToolWrite } from "./detect.ts";
import { automatedRun } from "./automated-run.ts";
import type { HookPayloadBase } from "./stdin.ts";
import type { DecisionProvider } from "../../src/core/decision-model/contract.ts";
import type { TurnSignal } from "./transcript.ts";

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
 * mark included, so `Continue?=o2b9` counts): `=` and a letter, digit or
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

/** Where a hit came from: the question-mark rule or the decision model. */
export type PulseAskSource = "question_mark" | "model";

/** A hit: the text that continues the turn, and where it came from. */
export interface PulseAskVerdict {
  readonly text: string;
  readonly source: PulseAskSource;
}

/** The verdict source as the audit line names it. */
export function verdictSourceText(source: PulseAskSource): string {
  return source === "model" ? "decision model" : "question mark";
}

/**
 * How long the decision model may take, in ms: under the hooks' own
 * ceiling, and the request itself is bounded again by the config's hook
 * budget.
 */
export const PULSE_ASK_DECISION_WAIT_MS = 1500;

/** A tool call of `brain_pulse`, bare or under a server's prefix. */
const PULSE_TOOL_NAME_RE = /(?:^|__)brain_pulse$/u;

/** The changes of a write that put an ask on the board or edit one. */
const ASK_ACTIONS: ReadonlySet<string> = new Set(["raise", "edit"]);

/**
 * Whether a `brain_pulse` call raised or edited an ask: a write whose
 * change list holds a raise or an edit of something but a notice. The
 * input is an object (Claude Code) or the serialized arguments (Codex);
 * one that cannot be read raised nothing.
 */
function callRaisesAsk(input: unknown): boolean {
  let args: unknown = input;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      return false;
    }
  }
  if (args === null || typeof args !== "object") return false;
  const write = args as { readonly op?: unknown; readonly changes?: unknown };
  if (write.op !== "write" || !Array.isArray(write.changes)) return false;
  return write.changes.some((change) => {
    if (change === null || typeof change !== "object") return false;
    const { action, kind } = change as { readonly action?: unknown; readonly kind?: unknown };
    return ASK_ACTIONS.has(String(action)) && kind !== NOTICE_KIND;
  });
}

/** Whether the turn's signal shows an ask raised or edited in this turn. */
function turnRaisedAsk(turn: TurnSignal | null): boolean {
  if (turn === null) return false;
  if (
    turn.toolCalls.some((call) => PULSE_TOOL_NAME_RE.test(call.name) && callRaisesAsk(call.input))
  )
    return true;
  return turn.bashCommands.some((command) => runsPulseToolWrite(command));
}

/** One item of a snapshot, as the two gates below read it. */
interface GateItem {
  readonly state: string;
  readonly kind: string;
  readonly session?: string | null;
}

/**
 * Whether `snapshot` holds an open ask raised by the session whose stamp
 * is `session`: any project, a question, an approval or an action. An item
 * of a snapshot that names no session (an earlier release) is no one's.
 */
function openAskOfSession(
  snapshot: { readonly groups: ReadonlyArray<{ readonly items: ReadonlyArray<GateItem> }> },
  session: string | null,
): boolean {
  if (session === null) return false;
  return snapshot.groups.some((group) =>
    group.items.some(
      (item) => item.state === "open" && item.kind !== NOTICE_KIND && item.session === session,
    ),
  );
}

/** One line, cut to {@link PULSE_ASK_QUOTE_CHARS} characters with a cut mark. */
function cut(line: string): string {
  const chars = [...line];
  return chars.length <= PULSE_ASK_QUOTE_CHARS
    ? line
    : `${chars.slice(0, PULSE_ASK_QUOTE_CHARS - 1).join("")}…`;
}

/** The last line of a closing prose (`closingProse`), whole; "" when there is none. */
function lastProseLine(closing: string): string {
  return closing.split("\n").findLast((line) => line.trim() !== "") ?? "";
}

/**
 * The two ways out of a hit, the same for both sources, with the boundary
 * that picks one (the pulse ask rule): no third way, so no offer to finish
 * unchanged.
 */
const WAYS_OUT =
  "Raise %s with brain_pulse and name its token on that line when it is the owner's (an " +
  "irreversible or outward step, new scope, a real ambiguity); otherwise take the decision " +
  "yourself and do the step now. Never finish waiting for the owner's word.";

/**
 * The text that continues the turn for a hit (design D7.2, the pulse ask
 * rule). From the question-mark rule (`lines`, the uncovered question
 * lines): their count, at most three of them quoted and cut. From the
 * decision model (`lines` holds the closing line it judged): that the
 * answer withholds a step or asks the owner to choose or approve. Both say
 * that a notice asks nothing, so an agent that named a notice's token
 * understands the flag, and both name the two ways out and no third. Pure.
 */
export function pulseAskText(lines: ReadonlyArray<string>, source: PulseAskSource): string {
  const quoted = lines
    .slice(0, PULSE_ASK_QUOTED_LINES)
    .map((line) => `"${cut(line)}"`)
    .join(", ");
  if (source === "model") {
    return (
      "Open Second Brain: your answer withholds a step until the owner's word, or asks the " +
      "owner to choose or approve, and names no pulse item that asks the owner (a notice asks " +
      `nothing): ${quoted}. ` +
      WAYS_OUT.replace("%s", "it")
    );
  }
  const n = lines.length;
  const one = n === 1;
  return (
    `Open Second Brain: ${n} ${one ? "line" : "lines"} of your answer ` +
    `${one ? "asks" : "ask"} the owner a question and ${one ? "names" : "name"} no pulse ` +
    `item that asks the owner (a notice asks nothing): ${quoted}. ` +
    WAYS_OUT.replace("%s", "each")
  );
}

/** Whether the payload is a subagent's: a non-empty `agent_id`. */
function subagent(payload: HookPayloadBase): boolean {
  const id = (payload as { readonly agent_id?: unknown }).agent_id;
  return typeof id === "string" && id.length > 0;
}

/**
 * Whether the payload says background work is still running: Claude Code's
 * `background_tasks` or Grok Build's `backgroundTasks`, a non-empty list.
 */
function backgroundWorkRunning(payload: HookPayloadBase): boolean {
  for (const key of ["background_tasks", "backgroundTasks"]) {
    const value = (payload as Record<string, unknown>)[key];
    if (Array.isArray(value) && value.length > 0) return true;
  }
  return false;
}

/** What the check reads beside the payload; the process's own by default. */
export interface PulseAskCheckOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly configPath?: string;
  /**
   * The turn's signal from the transcript; absent, no gate of the turn
   * applies and the model sees no prompt.
   */
  readonly turn?: TurnSignal;
  /** The vault of the config, for the decision model's vault opt-out; absent, none. */
  readonly vault?: string | null;
  /** An injected verdict function (tests); the production one calls the decision model. */
  readonly verdict?: AskVerdictFn;
  /** An injected decision provider (tests) for the production verdict function. */
  readonly provider?: DecisionProvider;
}

/**
 * The ask check's verdict for a Stop `payload`, or `null` when it has
 * nothing to say or must stay silent (see the module docblock). Never
 * throws.
 */
export async function pulseAskVerdict(
  payload: HookPayloadBase,
  options: PulseAskCheckOptions = {},
): Promise<PulseAskVerdict | null> {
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
    // The structural gates, which read no prose.
    if (backgroundWorkRunning(payload)) return null;
    const turn = options.turn ?? null;
    if (turnRaisedAsk(turn)) return null;
    // The message next: one that asks nothing and offers a model no prose
    // touches nothing more on disk.
    const questions = questionLines(message);
    const closing = closingProse(message);
    if (questions.length === 0 && closing === "") return null;
    if (!resolvePulseAskCheckEnabled(configPath)) return null;
    // Whether a model judges at all is read before the board: with the use
    // off and no question line, the snapshot is not read.
    const config = askVerdictConfig(configPath, options.vault ?? null, options.env);
    const modelOn = config !== null && decisionModelModeFor(config, "pulse_ask") !== "off";
    if (questions.length === 0 && !modelOn) return null;
    const [{ openPulseStore }, { readPulseSnapshot }] = await Promise.all([
      import("../../src/core/pulse/handler.ts"),
      import("../../src/core/pulse/snapshot.ts"),
    ]);
    const store = openPulseStore(configPath).store;
    if (store === null) return null;
    const snapshot = readPulseSnapshot(store);
    if (snapshot === null) return null;
    // The session's stamp by the one rule both sides resolve it by: the
    // launcher's variable, else the host's own session id on Claude Code.
    const runtime = detectHookRuntime(payload, env as Record<string, string | undefined>);
    const session = sessionStamp({
      env,
      hostSessionId:
        runtime === "claudecode" && typeof payload.session_id === "string"
          ? payload.session_id
          : null,
    });
    if (openAskOfSession(snapshot, session)) return null;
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
    if (uncovered.length > 0)
      return { text: pulseAskText(uncovered, "question_mark"), source: "question_mark" };
    // The question-mark rule found nothing uncovered: a decision model may
    // still see a wait. Fail open on anything but a verdict of waiting.
    if (!modelOn || config === null || closing === "") return null;
    // A closing line that names an ask's token carries that ask: no prose
    // is sent for it.
    const last = lastProseLine(closing);
    if (tokens.some((token) => namesToken(last, token))) return null;
    const verdict =
      options.verdict ??
      ((input) =>
        runAskVerdict(config, {
          ...input,
          ...(options.provider !== undefined ? { provider: options.provider } : {}),
        }));
    const answer = await verdict({
      closing,
      prompt: turn?.userPrompt ?? null,
      remainingMs: PULSE_ASK_DECISION_WAIT_MS,
      ...(options.env !== undefined ? { env: options.env } : {}),
    });
    if (answer !== "waiting") return null;
    return { text: pulseAskText([last], "model"), source: "model" };
  } catch {
    return null;
  }
}

/**
 * The ask check's text for a Stop `payload`, or `null` when it has nothing
 * to say or must stay silent (see the module docblock). Never throws.
 */
export async function pulseAskCheck(
  payload: HookPayloadBase,
  options: PulseAskCheckOptions = {},
): Promise<string | null> {
  return (await pulseAskVerdict(payload, options))?.text ?? null;
}
