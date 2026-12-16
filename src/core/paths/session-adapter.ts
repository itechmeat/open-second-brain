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

/**
 * The head a session log is recognised from: the first this many complete
 * lines, read within the byte bound below.
 */
export const SESSION_DETECT_HEAD_LINES = 20;
/** The head read is capped at this many bytes; a last line cut by it is ignored. */
export const SESSION_DETECT_HEAD_BYTES = 1024 * 1024;
