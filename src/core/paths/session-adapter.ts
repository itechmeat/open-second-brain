/**
 * The session-adapter vocabulary every consumer of a transcript shares:
 * the extension a session file is written with and the closed set of
 * adapter ids the shipped adapters carry.
 *
 * This vocabulary sits below both of them that read it: the host facts
 * (`core/runtime/host-facts.ts`, which declares where each runtime keeps
 * its sessions and which adapter reads them) and the session adapters
 * themselves (`core/brain/sessions/types.ts`, which re-exports these
 * names so every importer keeps its path). Beside the vocabulary stands the
 * one reader of the head an adapter is chosen from, and the setting that
 * names further roots of transcripts; it imports the files module only.
 */

import { isAbsolute } from "node:path";

import { readRegularHeadBytes } from "../fs/index.ts";

/** The extension a session transcript is written with, stated once for every consumer that has to decide whether a file is one. */
export const SESSION_FILE_EXTENSION = ".jsonl";

/**
 * The runtimes whose adapters ship in this tree.
 *
 * Closed, because it is what `--format` is validated against: a value that
 * arrives as a raw CLI string is either one of these or a typo, and
 * {@link isSessionAdapterId} is the boundary between the two. The registry
 * itself is keyed by `string` and open to a caller's own adapter, so this
 * vocabulary answers "which runtimes ship here", not "which adapters can
 * exist".
 */
export const SESSION_ADAPTER_ID = Object.freeze({
  claude: "claude",
  codex: "codex",
  hermes: "hermes",
  opencode: "opencode",
  grok: "grok",
} as const);

export type SessionAdapterId = (typeof SESSION_ADAPTER_ID)[keyof typeof SESSION_ADAPTER_ID];

/** The shipped adapter ids, in registry order. */
export const SESSION_ADAPTER_IDS: ReadonlyArray<SessionAdapterId> = Object.freeze([
  SESSION_ADAPTER_ID.claude,
  SESSION_ADAPTER_ID.codex,
  SESSION_ADAPTER_ID.hermes,
  SESSION_ADAPTER_ID.opencode,
  SESSION_ADAPTER_ID.grok,
]);

export function isSessionAdapterId(value: unknown): value is SessionAdapterId {
  return (
    typeof value === "string" && (SESSION_ADAPTER_IDS as ReadonlyArray<string>).includes(value)
  );
}

/** One tool call of a session turn. */
export interface SessionToolCall {
  /** Tool name as emitted by the runtime, e.g. `brain_feedback`. */
  readonly name: string;
  /** Tool input as the runtime serialised it. Validated downstream. */
  readonly input: Record<string, unknown>;
  /** Optional tool-use id for tool_result correlation. */
  readonly id?: string;
}

/** How one tool call ended. */
export interface SessionToolOutcome {
  /** The id of the call, {@link SessionToolCall.id}. */
  readonly id: string;
  readonly failed: boolean;
}

/** How far a transcript was read, and what stood before that place. */
export interface TranscriptPlace {
  readonly offset: number;
  /** A hash of the bytes before the offset, so a rewritten file is noticed. */
  readonly seal: string;
}

/** One turn with the byte its line begins at. */
export interface PlacedTurn {
  readonly offset: number;
  readonly turn: SessionTurn;
}

/** One look at a transcript, on from a place. */
export type TranscriptRead =
  | { readonly state: "gone" | "rewritten" }
  | {
      readonly state: "read";
      readonly turns: ReadonlyArray<PlacedTurn>;
      readonly place: TranscriptPlace;
      /** The reading went on from a place or began at the first byte: no turn was left out. */
      readonly complete: boolean;
      /** The end of the file was reached and no cut line stands there. */
      readonly whole: boolean;
    };

/** One normalised turn of a session transcript. */
export interface SessionTurn {
  /** Adapter-specific stable id (UUID / sequence / synthetic). */
  readonly turnId: string;
  /** ISO-8601 UTC. Adapters synthesize from epoch if the field is absent. */
  readonly timestamp: string;
  readonly role: "user" | "assistant" | "system" | "tool" | "meta";
  /** Flat-text view of the turn's content blocks; undefined for meta. */
  readonly text?: string;
  /** Tool-use blocks emitted by the agent in this turn. */
  readonly toolCalls?: ReadonlyArray<SessionToolCall>;
  /**
   * The answers this turn gives to earlier tool calls. A call no turn answers
   * was cut off. Present only on a turn that holds an answer, and only where
   * the format says whether a call failed.
   */
  readonly toolOutcomes?: ReadonlyArray<SessionToolOutcome>;
  /**
   * Host-assigned id of the DELEGATED agent that wrote this turn.
   *
   * A sub-agent's transcript reuses its parent's session id, so the id is
   * the only thing distinguishing the two; present only where the runtime
   * records one, absent everywhere else so a flat transcript keeps the
   * pre-delegation shape exactly.
   */
  readonly agentId?: string;
  /**
   * True when the runtime marked this turn as a delegated sidechain turn.
   *
   * Only `true` is carried - an absent or false flag emits no key, for the
   * same reason the id does: an ordinary turn must stay byte-identical to
   * what it was before the boundary was readable.
   */
  readonly sidechain?: boolean;
  /**
   * True when the runtime marked this turn's text as written by the host
   * or a model into the user's role (a slash command's expansion, a
   * skill's body, a compaction summary, an environment envelope, a
   * background task's notification, a message of another agent), not typed
   * by the person.
   *
   * Only `true` is carried, as for {@link sidechain}: an ordinary turn
   * emits no key and keeps its shape. Set only where the format marks such
   * a line; text a host places inside a typed turn is not told apart.
   */
  readonly inserted?: true;
  /**
   * True when the runtime names the person as the origin of this turn.
   *
   * Only `true` is carried, and never beside {@link inserted}. Its absence
   * says nothing: older transcripts and other formats name no origin.
   */
  readonly typed?: true;
}

/**
 * The head a session log is recognised from: the first this many complete
 * lines, read within the byte bound below.
 */
export const SESSION_DETECT_HEAD_LINES = 20;
/** The head read is capped at this many bytes; a last line cut by it is ignored. */
export const SESSION_DETECT_HEAD_BYTES = 1024 * 1024;

/*
 * The one reader that gives a session log's detection head: the first
 * {@link SESSION_DETECT_HEAD_LINES} complete lines within
 * {@link SESSION_DETECT_HEAD_BYTES}, read with the same regular-file rules
 * as `readRegularHead` of the files module - a FIFO, a socket, a device or
 * a directory is never opened for a read, a symlink is followed only to a
 * regular file. The bytes come from
 * `readRegularHeadBytes`: chunks of 64 KiB over one open descriptor, and
 * the reading stops at the first of twenty newline-terminated lines found,
 * the end of the file, or the byte bound. A leading byte order mark is
 * removed after the cut decision, before any line is examined, as the
 * former `TextDecoder` read did. A last line that ends at the end of the
 * file without a newline is complete and belongs to the head; only a line
 * still open when the byte bound is reached is cut and dropped. That
 * decision is made from the flag the shared reader states - whether its
 * read reached the end of the file on the one open descriptor - before the
 * mark is removed, and no second look at the path takes place. The bytes
 * read are decoded once, so a multi-byte character split between two
 * chunks decodes as itself.
 */

/**
 * The complete lines of the detection head of the log at `path`; `null`
 * when the log is no regular file or cannot be read. Callers that must
 * tell "cannot be read" apart from "no lines" use this one; every other
 * caller keeps {@link readSessionDetectHead}.
 */
export function tryReadSessionDetectHead(path: string): string[] | null {
  // Read two bytes past the bound: those bytes may hold the line
  // terminator only - LF (`\n`, one byte) or CRLF (`\r\n`, two) - of a
  // line whose content ends exactly at the bound. One byte past the bound
  // saw the `\r` of a CRLF with no `\n` after it and dropped a complete
  // line; a line still open at the bound, or one whose content runs one
  // byte past it (`N + 1` bytes and a newline), is dropped either way
  // (review round 1, finding 9): the cut decision needs the `\n`, and
  // the content boundary is enforced by byte offset.
  const read = readRegularHeadBytes(path, SESSION_DETECT_HEAD_BYTES + 2, SESSION_DETECT_HEAD_LINES);
  if (read === null) return null;
  // The byte order mark is removed after the cut decision, so a mark
  // padded past the bound still counts as a cut.
  const bytes = read.bytes;
  const marked = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return completeLines(bytes, marked ? 3 : 0, read.atEndOfFile)
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
    .slice(0, SESSION_DETECT_HEAD_LINES);
}

/** The head of the log at `path`; `[]` when it gives none. */
export function readSessionDetectHead(path: string): string[] {
  return tryReadSessionDetectHead(path) ?? [];
}

/**
 * The `\n`-terminated lines, each with its `\r` if it has one, that lie
 * whole within {@link SESSION_DETECT_HEAD_BYTES} of `bytes`: a line's
 * content (terminator aside) must end no later than the bound, counted
 * from the start of `bytes`; a last line that ends at the end of the file
 * without a newline, the file itself within the bound, is one too.
 */
function completeLines(bytes: Buffer, start: number, atEndOfFile: boolean): string[] {
  const lines: string[] = [];
  let from = start;
  while (lines.length < SESSION_DETECT_HEAD_LINES) {
    const nl = bytes.indexOf(0x0a, from);
    if (nl < 0) {
      if (atEndOfFile && from < bytes.length && bytes.length <= SESSION_DETECT_HEAD_BYTES) {
        lines.push(bytes.subarray(from).toString("utf8"));
      }
      break;
    }
    const contentEnd = nl > from && bytes[nl - 1] === 0x0d ? nl - 1 : nl;
    if (contentEnd > SESSION_DETECT_HEAD_BYTES) break;
    lines.push(bytes.subarray(from, nl).toString("utf8"));
    from = nl + 1;
  }
  return lines;
}
/*
 * The marker of a dream session (change `dream-launched-agent`, design
 * D2): what tells hooks, session capture and the day check that a
 * process runs inside a session the dream worker started, and the line
 * the session's task opens with so a transcript read later, with no
 * environment, is known for one too.
 *
 * The marker grants nothing. The credential of a run is the pair of the
 * run id and its token, checked against the run record of the dream
 * module; the marker alone only makes things stay out.
 */

/** The run id: the marker any process of a dream session carries. */
export const DREAM_RUN_ENV = "OPEN_SECOND_BRAIN_DREAM_RUN";
/** The run's token: with the run id, the credential of the session's server. */
export const DREAM_TOKEN_ENV = "OPEN_SECOND_BRAIN_DREAM_TOKEN";

/** The word the fixed task of a dream session begins with. */
export const DREAM_SESSION_WORD = "open-second-brain-dream-session";

/** Whether the process whose environment is `env` runs inside a dream session. */
export function insideDreamSession(env: Readonly<Record<string, string | undefined>>): boolean {
  const value = env[DREAM_RUN_ENV];
  return typeof value === "string" && value.trim() !== "";
}

/** The first line of a dream session's task, naming its run. */
export function dreamSessionLine(run: string): string {
  return `${DREAM_SESSION_WORD} ${run}`;
}

const LINE = new RegExp(`^\\s*${DREAM_SESSION_WORD} (\\S+)`);

/** The run named by a text that begins with the session line, or `null`. */
export function dreamSessionRunOf(text: string | undefined | null): string | null {
  if (typeof text !== "string") return null;
  return LINE.exec(text)?.[1] ?? null;
}

/** Whether a session's first user message makes it a dream session. */
export function beginsWithDreamSessionLine(text: string | undefined | null): boolean {
  return dreamSessionRunOf(text) !== null;
}

/** The server a dream session talks to, and its three tools. */
export const DREAM_EXECUTOR_SERVER_NAME = "open-second-brain-dream";
export const DREAM_WORK_TAKE = "dream_work_take";
export const DREAM_WORK_ANSWER = "dream_work_answer";
export const DREAM_WORK_FINISH = "dream_work_finish";
export const DREAM_EXECUTOR_TOOLS = Object.freeze([
  DREAM_WORK_TAKE,
  DREAM_WORK_ANSWER,
  DREAM_WORK_FINISH,
] as const);

/**
 * The machine config key of the extra Claude Code session roots, with its
 * environment twin: unset (no extra root), or a JSON array of absolute
 * directories, each a Claude Code `projects` folder. The scanners walk the
 * roots the host declares itself plus these.
 */
export const CLAUDE_SESSION_ROOTS_KEY = [
  "OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS",
  "claude_session_roots",
] as const;

/** What the extra Claude Code session roots setting gives. */
export interface ClaudeSessionRootsSetting {
  /** The extra `projects` folders, absolute paths, in the order they were named. */
  readonly roots: ReadonlyArray<string>;
  /** The values that were ignored, one line each naming the key and its source. */
  readonly problems: ReadonlyArray<string>;
}

/** The array of absolute directories `claude_session_roots` takes, or `null`. */
function claudeRoots(raw: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (!parsed.every((part): part is string => typeof part === "string")) return null;
  if (!parsed.every((part) => part.trim() !== "" && isAbsolute(part))) return null;
  return [...parsed];
}

/**
 * The extra Claude Code session roots from the machine config's value and
 * the environment (the environment wins), with a value the key does not
 * take ignored and named.
 */
export function claudeSessionRootsSetting(
  config: Readonly<Record<string, string | undefined>>,
  env: Readonly<Record<string, string | undefined>>,
): ClaudeSessionRootsSetting {
  const [twin, key] = CLAUDE_SESSION_ROOTS_KEY;
  const problems: string[] = [];
  let roots: ReadonlyArray<string> = [];
  for (const [source, raw] of [
    [`${key} in the machine config`, config[key]],
    [twin, env[twin]],
  ] as const) {
    if (raw === undefined) continue;
    const parsed = claudeRoots(raw);
    if (parsed === null) problems.push(`${key}: ${source} holds a value it does not take`);
    else roots = parsed;
  }
  return { roots, problems };
}

/**
 * The line named when the machine config of this process is present but
 * cannot be read or parsed. Fixed words that hold nothing of the file's
 * content: a report that echoes the failure's detail echoes the operator's
 * file, and the scanners have no place for that.
 */
const MACHINE_CONFIG_UNREADABLE_PROBLEM =
  "machine config could not be read; its settings are not in force";

/**
 * The extra Claude Code session roots of what the caller reads: the machine
 * config `readConfig` answers and the environment twin in `env`. A config
 * that is absent reads as no setting; a config that is present and cannot
 * be read is named in `problems` and its settings are not in force - the
 * environment twin is still parsed, so a root named there still holds.
 */
export function claudeSessionRootsSettingOf(
  readConfig: () => Readonly<Record<string, string | undefined>>,
  env: Readonly<Record<string, string | undefined>>,
): ClaudeSessionRootsSetting {
  try {
    return claudeSessionRootsSetting(readConfig(), env);
  } catch {
    // A config that is absent does not throw: the catch is only the
    // present-but-unreadable condition, and the environment twin is still
    // parsed there, so a root named there still holds.
    const twin = claudeSessionRootsSetting({}, env);
    return {
      roots: twin.roots,
      problems: [MACHINE_CONFIG_UNREADABLE_PROBLEM, ...twin.problems],
    };
  }
}
