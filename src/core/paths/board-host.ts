/**
 * The host facts a portable board operation receives from its caller:
 * the session operations it reads and the view target resolution it
 * needs. The contract is a kernel fact, so the board and every module
 * that hands it on (the dream queue, the view) share one type without
 * importing a later module.
 */

import type { SessionAdapterId } from "./session-adapter.ts";
import type { ViewTargetHost } from "./view-target.ts";

/** One turn as a session adapter reads it, as the board takes it. */
export interface SessionTurnView {
  readonly role: "user" | "assistant" | "system" | "tool" | "meta";
  readonly text?: string;
  readonly inserted?: boolean;
  readonly sidechain?: boolean;
  readonly agentId?: string;
}

/** A session adapter as the board reads a transcript with it. */
export interface SessionAdapterView {
  readonly id: string;
  iterate(path: string): AsyncIterable<SessionTurnView>;
}

/** The session import ledger as the board reads it. */
export interface SessionLedgerView {
  readonly entries: Readonly<Record<string, unknown>>;
}

/** The session facts the board receives from its caller. */
export interface SessionHost {
  /** Probe each shipped adapter's `detect()` over a transcript head. */
  detectAdapterFromHead(lines: ReadonlyArray<string>): SessionAdapterView | null;
  /** The session import ledger of `vault`. */
  readSessionLedger(vault: string): SessionLedgerView;
  /** Whether the transcript at `path` is a dream session's. */
  isDreamSessionTranscript(path: string | undefined, format?: SessionAdapterId): Promise<boolean>;
}

/** The host inputs a portable board operation receives from its caller. */
export interface BoardHost {
  readonly sessions: SessionHost;
  readonly view: ViewTargetHost;
  /** The absolute path of the runtime that runs this process, for the board's opener. */
  readonly runtimePath: string;
}

/** Raised before any read or write when a board operation got no host record. */
export class BoardHostMissingError extends TypeError {
  override readonly name = "BoardHostMissingError";
  constructor(operation: string) {
    super(`${operation}: the board host inputs are required from the caller`);
  }
}

/** Raised before any read or write when a board operation got no session host. */
export class SessionHostMissingError extends TypeError {
  override readonly name = "SessionHostMissingError";
  constructor(operation: string) {
    super(`${operation}: the session host inputs are required from the caller`);
  }
}

/** Raised before any read or write when a board operation got no view target host. */
export class ViewTargetHostMissingError extends TypeError {
  override readonly name = "ViewTargetHostMissingError";
  constructor(operation: string) {
    super(`${operation}: the view target host inputs are required from the caller`);
  }
}

/** `host`, or an explicit refusal before any read or write. */
export function requireBoardHost(host: BoardHost | undefined, operation: string): BoardHost {
  if (host === undefined || host === null) throw new BoardHostMissingError(operation);
  return host;
}

/** `host`, or an explicit refusal before any read or write. */
export function requireSessionHost(host: SessionHost | undefined, operation: string): SessionHost {
  if (host === undefined || host === null) throw new SessionHostMissingError(operation);
  return host;
}

/** `host`, or an explicit refusal before any read or write. */
export function requireViewTargetHost(
  host: ViewTargetHost | undefined,
  operation: string,
): ViewTargetHost {
  if (host === undefined || host === null) throw new ViewTargetHostMissingError(operation);
  return host;
}
