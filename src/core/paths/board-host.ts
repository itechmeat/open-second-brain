/**
 * The host facts a portable board operation receives from its caller:
 * the session operations it reads and the view target resolution it
 * needs. The contract is a kernel fact, so the board and every module
 * that hands it on (the dream queue, the view) share one type without
 * importing a later module.
 */

import { MissingOperationError, requirePolicyOperations } from "./platform-dirs.ts";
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

/** The machine whose session logs are asked for: its home folder and its environment. */
export interface SessionRootsContext {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The platform whose rules apply; the running process's when absent. */
  readonly platform?: string;
  /** The extra Claude Code `projects` roots the operator named; none when absent. */
  readonly claudeSessionRoots?: ReadonlyArray<string>;
}

/** One folder a runtime writes its session logs under, as the board walks it. */
export interface SessionRootView {
  /** The runtime that writes there. */
  readonly runtime: string;
  readonly id: string;
  readonly path: string;
  readonly glob: string;
  readonly adapter: SessionAdapterId | null;
  readonly format: string;
}

/** Where a directory's repository lies, as git reports it. */
export interface RepositoryLayoutView {
  /** The working tree of the directory. */
  readonly topLevel: string;
  /** The directory's git directory. */
  readonly gitDir: string;
  /** The repository's common git directory. */
  readonly commonDir: string;
  /** The superproject's working tree inside a submodule, else `null`. */
  readonly superproject: string | null;
  /** Whether the repository is bare, `null` when it was not asked. */
  readonly bare: boolean | null;
  /** The configured working tree, `null` when none is set or it was not asked. */
  readonly worktree: string | null;
}

/** The session facts the board receives from its caller. */
export interface SessionHost {
  /** Probe each shipped adapter's `detect()` over a transcript head. */
  detectAdapterFromHead(lines: ReadonlyArray<string>): SessionAdapterView | null;
  /** The session import ledger of `vault`. */
  readSessionLedger(vault: string): SessionLedgerView;
  /** Whether the transcript at `path` is a dream session's. */
  isDreamSessionTranscript(path: string | undefined, format?: SessionAdapterId): Promise<boolean>;
  /** Every folder the runtimes of `context` write their session logs under, in a fixed order. */
  sessionRoots(context: SessionRootsContext): ReadonlyArray<SessionRootView>;
}

/** The host inputs a portable board operation receives from its caller. */
export interface BoardHost {
  readonly sessions: SessionHost;
  readonly view: ViewTargetHost;
  /** The absolute path of the runtime that runs this process, for the board's opener. */
  readonly runtimePath: string;
  /** The environment of the calling session, asked for at each call and never kept. */
  environment(): Readonly<Record<string, string | undefined>>;
  /** The user's home folder as the system names it. */
  homeFolder(): string;
  /** The values of the machine config at `configPath`; none when there is no such file. */
  machineConfig(configPath: string | undefined): Readonly<Record<string, string>>;
  /** The agent name `configPath` gives this machine. */
  agentName(configPath: string | undefined): string;
  /** The repository `directory` lies in, or `null`; the time limit is the host's when absent. */
  repositoryLayout(
    directory: string,
    options?: { readonly timeoutMs?: number },
  ): RepositoryLayoutView | null;
}

/** A function of {@link BoardHost} an operation reads, by the name a refusal gives it. */
export type BoardHostMember =
  | "environment"
  | "homeFolder"
  | "machineConfig"
  | "agentName"
  | "repositoryLayout"
  | `sessions.${SessionHostMember}`
  | `view.${ViewTargetHostMember}`;
export type SessionHostMember = keyof SessionHost;
export type ViewTargetHostMember = "configuredViewTargetDir" | "resolveViewTargetDir";

/** Raised before any read or write when a board operation got no host record. */
export class BoardHostMissingError extends MissingOperationError {
  override readonly name = "BoardHostMissingError";
  constructor(operation: string) {
    super(`${operation}: the board host inputs are required from the caller`);
  }
}

/** Raised before any read or write when a board operation got no session host. */
export class SessionHostMissingError extends MissingOperationError {
  override readonly name = "SessionHostMissingError";
  constructor(operation: string) {
    super(`${operation}: the session host inputs are required from the caller`);
  }
}

/** Raised before any read or write when a board operation got no view target host. */
export class ViewTargetHostMissingError extends MissingOperationError {
  override readonly name = "ViewTargetHostMissingError";
  constructor(operation: string) {
    super(`${operation}: the view target host inputs are required from the caller`);
  }
}

/**
 * `host`, or an explicit refusal before any read or write: of a missing
 * record, of a missing session or view target record a member names, and of
 * a missing function by its name. `members` are the ones the caller reads.
 */
export function requireBoardHost<H extends Partial<BoardHost>>(
  host: H | undefined,
  operation: string,
  members: ReadonlyArray<BoardHostMember> = [],
): H {
  if (host === undefined || host === null) throw new BoardHostMissingError(operation);
  const of = (group: string): string[] =>
    members.filter((m) => m.startsWith(`${group}.`)).map((m) => m.slice(group.length + 1));
  requirePolicyOperations(
    host,
    members.filter((member) => !member.includes(".")),
    operation,
  );
  const sessions = of("sessions");
  if (sessions.length > 0) {
    requireSessionHost(host.sessions, operation, sessions as SessionHostMember[]);
  }
  const view = of("view");
  if (view.length > 0) requireViewTargetHost(host.view, operation, view as ViewTargetHostMember[]);
  return host;
}

/** `host` with the functions `members` names, or an explicit refusal before any read or write. */
export function requireSessionHost(
  host: SessionHost | undefined,
  operation: string,
  members: ReadonlyArray<SessionHostMember> = [],
): SessionHost {
  if (host === undefined || host === null) throw new SessionHostMissingError(operation);
  requirePolicyOperations(host, members, operation);
  return host;
}

/** `host` with the functions `members` names, or an explicit refusal before any read or write. */
export function requireViewTargetHost(
  host: ViewTargetHost | undefined,
  operation: string,
  members: ReadonlyArray<ViewTargetHostMember> = [],
): ViewTargetHost {
  if (host === undefined || host === null) throw new ViewTargetHostMissingError(operation);
  requirePolicyOperations(host, members, operation);
  return host;
}
