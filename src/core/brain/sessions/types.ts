/**
 * Public contract for `o2b brain import-session` adapters (§16).
 *
 * Each runtime (Claude Code, Codex CLI, Hermes, opencode) stores
 * chat transcripts in its own JSONL schema (opencode via the spool
 * the bundled plugin writes). An adapter normalises one
 * such schema into the `SessionTurn` shape so the orchestrator
 * (`sessions/import.ts`) can extract `@o2b` markers from text and
 * replay `brain_feedback` tool-use calls without caring which
 * runtime wrote the file.
 *
 * Closed-set ID enum: extending to a new runtime requires adding a
 * new id literal here, a new module under `sessions/`, and a registry
 * entry — no other code path needs to change.
 *
 * An adapter no longer carries a `defaultAgent`. It duplicated `id` in all
 * five shipped adapters, and its single consumer stamped it onto every
 * imported signal ahead of the operator's own `--agent` - so three
 * runtimes attributed memory to `claude` / `codex` / `hermes`, strings
 * `normalizeAgentArgument` rejects as placeholders everywhere else, and
 * the flag the CLI validated could never take effect. Identity now comes
 * from the caller, or from the delegated turn itself.
 */

/**
 * What every adapter puts in {@link SessionTurn.timestamp} when the line
 * it read carried no usable one: the Unix epoch, as an ISO instant.
 *
 * `SessionTurn.timestamp` is not optional, so an adapter facing a line
 * without a clock has to write something, and all five write this. That
 * made the sentinel a real part of the contract while it was spelled
 * `new Date(0).toISOString()` in five files and described in prose in a
 * sixth (`resolveEventInstant`, which already reads `ms <= 0` as "no
 * timestamp"). A consumer that did not know the convention could not
 * distinguish "recorded at the epoch" from "not recorded", and the
 * transcript export's `--since` window did exactly that: it compared the
 * sentinel as an instant, found it before every realistic window, and
 * silently dropped the transcript - the outcome its own docblock forbids.
 *
 * Naming it is what lets a consumer ask the question. It is a SENTINEL,
 * not a time: code that means "is this turn inside a window" must check
 * for it before it parses.
 */
export const SESSION_TIMESTAMP_UNKNOWN = new Date(0).toISOString();

// The extension and the adapter-id vocabulary are facts of the kernel
// paths module, re-exported here by name so every importer keeps its
// path. Their docblocks live with the bodies there.
export {
  isSessionAdapterId,
  SESSION_ADAPTER_ID,
  SESSION_ADAPTER_IDS,
  SESSION_FILE_EXTENSION,
} from "../../paths/index.ts";
export type { SessionAdapterId, SessionToolCall, SessionTurn } from "../../paths/index.ts";
import type { SessionTurn, TranscriptPlace, TranscriptRead } from "../../paths/index.ts";

export interface SessionAdapter {
  /**
   * Registry key. `string` rather than {@link SessionAdapterId} so that
   * registering an adapter is the ONE change adding a runtime requires -
   * a union here would make every new adapter a change to this file too,
   * and would put a test's own adapter outside the type system entirely.
   * The shipped adapters carry ids from {@link SESSION_ADAPTER_ID}.
   */
  readonly id: string;
  /**
   * Match the first line of the session file. Adapters identify by
   * structural fields (`"originator":"codex_exec"`, `"role":"session_meta"`,
   * etc.), not fuzzy text. False positives across adapters are
   * unacceptable — they would silently mis-parse content.
   */
  detect(firstLine: string): boolean;
  /** Stream normalised turns from a single .jsonl file. */
  iterate(path: string): AsyncIterable<SessionTurn>;
  /**
   * Read on from `place`, `null` for the first look: a part of the file, never
   * all of a large one. A last line without its end is left for the next look.
   * Only an adapter whose format tells typed requests and failed calls has it.
   */
  readOn?(path: string, place: TranscriptPlace | null): TranscriptRead;
  /** The turn whose line begins at `offset`, or `null`. */
  readTurnAt?(path: string, offset: number): SessionTurn | null;
}

/**
 * Typed error surface for the session import flow. `code` lets the
 * CLI map back to the §6.8 exit-code matrix:
 *
 *   - `DETECT_FAIL` — autodetect didn't recognise the file. Exit 2,
 *     user should pass `--format`.
 *   - `IO` — read / open failure. Exit 1.
 *   - `PARSE` — JSONL or per-line JSON failure. Exit 1.
 *   - `UNKNOWN_FORMAT` — `--format` argument doesn't match any
 *     registered adapter. Exit 2.
 */
export class SessionImportError extends Error {
  readonly code: "DETECT_FAIL" | "IO" | "PARSE" | "UNKNOWN_FORMAT";

  constructor(code: "DETECT_FAIL" | "IO" | "PARSE" | "UNKNOWN_FORMAT", message: string) {
    super(message);
    this.name = "SessionImportError";
    this.code = code;
  }
}
