/**
 * The host launch of a detached command from a portable module of the
 * migration or the dream trigger: the command prefix and the spawn
 * operation arrive from host or entry code, so the caller's tests and
 * fresh-process traces keep one launch point (`o2b-command.ts`).
 */

import { MissingOperationError } from "../paths/index.ts";

/** Options of one detached spawn that the callers of this port set. */
export interface DetachedLaunchOptions {
  /** The child's environment; absent keeps the host's live environment. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** A file the child's error output goes to, truncated first. */
  readonly stderrLog?: string;
  /** Append to `stderrLog` instead of truncating it. */
  readonly appendStderrLog?: boolean;
}

/** The `o2b` argv prefix and the detached spawn of one host. */
export interface DetachedCommandLauncher {
  /** The argv prefix that runs this checkout's CLI. */
  command(): ReadonlyArray<string>;
  /** Start a detached background child for `argv`; throws when it cannot start. */
  spawn(argv: ReadonlyArray<string>, options: DetachedLaunchOptions): void;
}

/** Raised before any effect when a portable operation got no launcher. */
export class DetachedLauncherMissingError extends MissingOperationError {
  override readonly name = "DetachedLauncherMissingError";
  constructor(subject: string) {
    super(`the ${subject} requires its detached launch operation`);
  }
}

/** `launcher`, or an explicit refusal naming `subject`. */
export function requireDetachedLauncher(
  launcher: DetachedCommandLauncher | undefined,
  subject: string,
): DetachedCommandLauncher {
  if (launcher === undefined) throw new DetachedLauncherMissingError(subject);
  return launcher;
}
