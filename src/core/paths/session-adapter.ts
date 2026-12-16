/**
 * The session-adapter vocabulary every consumer of a transcript shares:
 * the extension a session file is written with and the closed set of
 * adapter ids the shipped adapters carry.
 *
 * This vocabulary sits below both of them that read it: the host facts
 * (`core/runtime/host-facts.ts`, which declares where each runtime keeps
 * its sessions and which adapter reads them) and the session adapters
 * themselves (`core/brain/sessions/types.ts`, which re-exports these
 * names so every importer keeps its path). It imports nothing.
 */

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
   * skill's body, a compaction summary, an environment envelope), not
   * typed by the person.
   *
   * Only `true` is carried, as for {@link sidechain}: an ordinary turn
   * emits no key and keeps its shape. Set only where the format marks such
   * a line; text a host places inside a typed turn is not told apart.
   */
  readonly inserted?: true;
}

/**
 * The head a session log is recognised from: the first this many complete
 * lines, read within the byte bound below.
 */
export const SESSION_DETECT_HEAD_LINES = 20;
/** The head read is capped at this many bytes; a last line cut by it is ignored. */
export const SESSION_DETECT_HEAD_BYTES = 1024 * 1024;
