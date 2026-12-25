/**
 * What the turns of a session show of its work (change board-observed-work,
 * decisions 1, 2 and 4): which turns a person typed, which files an edit tool
 * changed, when the shell ran `git commit`, and whether the session used the
 * board tool itself. Pure: it reads turns and gives values, no file, no clock.
 *
 * A transcript is read in parts, so {@link readTurns} takes the state the
 * part before left and gives the next one. The state is kept in the device
 * record of the session: it holds identities, times, positions and paths, and
 * no text of a request. No wording of a request is read for a decision.
 */

import {
  locateQuote,
  quoteForm,
  quoteHoldsBoardIdentity,
  quoteWordCount,
  QUOTE_LEAST_WORDS,
} from "./provenance.ts";
import { BOARD_TITLE_MAX_CHARS } from "./constants.ts";
import type { PlacedTurn, SessionTurn } from "../paths/index.ts";

/** The most files a session's record names. */
export const OBSERVED_PATHS_MAX = 64;
/** The most tool calls without an answer the state keeps; the oldest go first. */
const OPEN_CALLS_MAX = 64;

/** The tools that change a file, each with the field of its input that names the file. */
const EDIT_TOOLS: Readonly<Record<string, string>> = Object.freeze({
  Edit: "file_path",
  MultiEdit: "file_path",
  Write: "file_path",
  NotebookEdit: "notebook_path",
});
const SHELL_TOOLS: ReadonlySet<string> = new Set(["Bash", "PowerShell"]);
/** One word of a command; a quoted part of it can hold spaces. */
const SHELL_WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s;&|"'])+`;
/** The program `name`, also by its path; bare, or in a pair of quotes. */
const programOf = (name: string): string =>
  String.raw`(?:(?:[^\s;&|("']*[\\/])?${name}(?:\.exe)?|"(?:[^"]*[\\/])?${name}(?:\.exe)?"|'(?:[^']*[\\/])?${name}(?:\.exe)?')`;
/** An option, with or without a value of its own. */
const GIT_OPTION = String.raw`\s+-${SHELL_WORD}(?:\s+(?!-|commit(?:\s|$))${SHELL_WORD})?`;
/** The most options read before `commit`: a search that begins at every `git` stays short. */
const GIT_OPTIONS_MAX = 32;
const COMMAND_START = String.raw`(?:^|[\s;&|(])`;
const GIT_COMMIT = String.raw`${programOf("git")}(?:${GIT_OPTION}){0,${GIT_OPTIONS_MAX}}\s+commit`;
/** A shell and its options up to the quote that opens the command it is given. */
const SHELL_OPTIONS_MAX = 8;
const SHELL_CALL = String.raw`${programOf("(?:(?:ba|da|z|k)?sh|pwsh|powershell)")}(?:\s+-${SHELL_WORD}(?:\s+(?!-)${SHELL_WORD})?){0,${SHELL_OPTIONS_MAX}}\s+-(?:[a-z]*c|Command)\s+["']`;
const GIT_COMMIT_RE = new RegExp(
  String.raw`${COMMAND_START}(?:${GIT_COMMIT}(?=$|[\s;&|)])|${SHELL_CALL}${GIT_COMMIT}(?=$|[\s;&|)"']))`,
);
/** The board tool under any prefix a host gives the tools of a server. */
const BOARD_TOOL_RE = /(?:^|__)brain_board$/;
const BOARD_ACTIONS_TAKING_WORK: ReadonlySet<string> = new Set(["capture", "claim"]);

/** A typed request a card can be named after: its number, its identity and where its line begins. */
export interface RequestPlace {
  readonly n: number;
  readonly turn: string;
  readonly offset: number;
  /** Its place among all turns of the transcript, `null` when the reading began further on. */
  readonly index: number | null;
}

/** When a call that ran `git commit` was made and answered. */
export interface CommitSpan {
  readonly from: number;
  readonly to: number;
}

/** A tool call whose answer was not read yet. */
interface OpenCall {
  readonly id: string;
  readonly at: number;
  readonly path?: string;
  readonly commit?: true;
  readonly board?: true;
}

/** What the turns read so far leave for the next part of the transcript. */
export interface TurnsState {
  /** How many turns of the transcript were read, `null` when the reading began further on. */
  readonly read: number | null;
  /** How many turns were started; the number is a turn's place among them. */
  readonly n: number;
  /** The turn that runs or ran last. */
  readonly turn: { readonly id: string; readonly at: number } | null;
  /** The number of the last turn a person typed, 0 for none. */
  readonly typed: number;
  /** The last typed request that can be quoted. */
  readonly request: RequestPlace | null;
  readonly calls: ReadonlyArray<OpenCall>;
  /** The time of the last entry. */
  readonly last: number;
  /** Whether the session captured or claimed a card through the board tool. */
  readonly tooled: boolean;
}

export const NO_TURNS: TurnsState = Object.freeze({
  read: 0,
  n: 0,
  turn: null,
  typed: 0,
  request: null,
  calls: Object.freeze([]),
  last: 0,
  tooled: false,
});

/** The work of one turn, as far as this part of the transcript shows it. */
export interface TurnWork {
  readonly n: number;
  readonly turn: string;
  /** When the turn began. */
  readonly at: number;
  /** The last quotable request up to this turn. */
  readonly request: RequestPlace | null;
  /** The files an edit tool changed, as the tool named them, each once. */
  readonly paths: ReadonlyArray<string>;
  readonly commits: ReadonlyArray<CommitSpan>;
  /** The time of the last work of the turn. */
  readonly last: number;
}

export interface TurnsRead {
  readonly state: TurnsState;
  readonly work: ReadonlyArray<TurnWork>;
}

export interface TurnsRules {
  /** A request typed before this time belongs to no observed work (ms). */
  readonly since: number;
  /** Whether a card can be named after the typed turn. */
  readonly quotable: (turn: SessionTurn) => boolean;
}

/** Whether the shell command `command` runs `git commit`. */
export function runsGitCommit(command: string): boolean {
  return GIT_COMMIT_RE.test(command);
}

function openCallOf(
  call: NonNullable<SessionTurn["toolCalls"]>[number],
  at: number,
): OpenCall | null {
  if (call.id === undefined) return null;
  const field = Object.hasOwn(EDIT_TOOLS, call.name) ? EDIT_TOOLS[call.name]! : null;
  if (field !== null) {
    const path = call.input[field];
    return typeof path === "string" && path !== "" ? { id: call.id, at, path } : null;
  }
  if (SHELL_TOOLS.has(call.name)) {
    const command = call.input["command"];
    return typeof command === "string" && runsGitCommit(command)
      ? { id: call.id, at, commit: true }
      : null;
  }
  return BOARD_TOOL_RE.test(call.name) &&
    BOARD_ACTIONS_TAKING_WORK.has(String(call.input["action"]))
    ? { id: call.id, at, board: true }
    : null;
}

const timeOf = (turn: SessionTurn): number => {
  const at = Date.parse(turn.timestamp);
  return Number.isFinite(at) ? at : 0;
};

/**
 * Read `turns` on from `before`. A turn begins with each user line that holds
 * text, whoever wrote it; one that carries the answers of tools continues the
 * running turn. A line of a delegated agent is not of this session's work.
 */
export function readTurns(
  before: TurnsState,
  turns: ReadonlyArray<PlacedTurn>,
  rules: TurnsRules,
): TurnsRead {
  let { read, n, turn, typed, request, last, tooled } = before;
  let calls = [...before.calls];
  const work: TurnWork[] = [];
  const worked = (add: { path?: string; commit?: CommitSpan }, at: number): void => {
    const open = work.at(-1);
    const own: TurnWork =
      open?.n === n
        ? open
        : { n, turn: turn!.id, at: turn!.at, request, paths: [], commits: [], last: at };
    const next: TurnWork = {
      ...own,
      paths:
        add.path === undefined || own.paths.includes(add.path)
          ? own.paths
          : [...own.paths, add.path],
      commits: add.commit === undefined ? own.commits : [...own.commits, add.commit],
      last: Math.max(own.last, at),
    };
    if (own === open) work[work.length - 1] = next;
    else work.push(next);
  };
  for (const { offset, turn: entry } of turns) {
    const index = read;
    if (read !== null) read += 1;
    if (entry.sidechain === true || entry.agentId !== undefined) continue;
    if (entry.role !== "user" && entry.role !== "assistant") continue;
    const at = timeOf(entry);
    last = Math.max(last, at);
    if (entry.role === "user" && entry.toolOutcomes === undefined && entry.text !== undefined) {
      n += 1;
      turn = { id: entry.turnId, at };
      calls = [];
      if (entry.typed === true && at >= rules.since) {
        typed = n;
        if (rules.quotable(entry)) request = { n, turn: entry.turnId, offset, index };
      }
      continue;
    }
    for (const outcome of entry.toolOutcomes ?? []) {
      const call = calls.find((open) => open.id === outcome.id);
      if (call === undefined) continue;
      calls = calls.filter((open) => open !== call);
      if (outcome.failed || turn === null) continue;
      if (call.board === true) tooled = true;
      else if (call.path !== undefined) worked({ path: call.path }, at);
      else worked({ commit: { from: call.at, to: at } }, at);
    }
    for (const call of entry.toolCalls ?? []) {
      const open = openCallOf(call, at);
      if (open !== null) calls.push(open);
    }
    calls = calls.slice(-OPEN_CALLS_MAX);
  }
  return { state: { read, n, turn, typed, request, calls, last, tooled }, work };
}

// ----- The title and the quote ----------------------------------------------

/** One line of a typed request that may be shown, in the parts its private regions leave. */
export type ShownLine = ReadonlyArray<string>;

/** What a card says of its request. */
export interface RequestWords {
  readonly title: string;
  /** One contiguous span of the line the title is of. */
  readonly quote: string;
}

const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "word" });

/** `line` in at most `max` characters, cut between two words. */
export function cutAtWord(line: string, max: number): string {
  if ([...line].length <= max) return line;
  let kept = "";
  let length = 0;
  for (const { segment } of WORD_SEGMENTER.segment(line)) {
    length += [...segment].length;
    if (length > max) break;
    kept += segment;
  }
  return kept.trimEnd();
}

const oneSpaced = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** Whether `quote` backs a card: two words, no identity of a board, and it is found in `text`. */
const backs = (quote: string, text: string): boolean =>
  quoteWordCount(quote) >= QUOTE_LEAST_WORDS &&
  !quoteHoldsBoardIdentity(quote) &&
  locateQuote(quote, text) !== null;

/**
 * The title and the quote of the first of `lines` that can be quoted from
 * `text`, the turn they are of; `null` when none can. A quote is a part as it
 * is written, or as it reads without its marks: the mark of a list, and one
 * whose partner was cut off, are not found in the turn.
 */
export function requestWords(lines: ReadonlyArray<ShownLine>, text: string): RequestWords | null {
  for (const parts of lines) {
    const asRead = parts.map(quoteForm);
    for (const said of [parts, asRead]) {
      const title = cutAtWord(oneSpaced(said.join(" ")), BOARD_TITLE_MAX_CHARS);
      if (title === "" || quoteHoldsBoardIdentity(title)) continue;
      for (const part of said) {
        const quote = cutAtWord(part.trim(), BOARD_TITLE_MAX_CHARS);
        if (backs(quote, text)) return { title, quote };
      }
    }
  }
  return null;
}
