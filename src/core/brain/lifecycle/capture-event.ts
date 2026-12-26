/**
 * The capture of an event that is kept until it is stored: the outbox names
 * it (`eventId`), repeats it after a refusal or a crash, and removes it only
 * once the capture says so. Around the one capture of
 * `../session-lifecycle.ts` this module adds what a repeat needs:
 *
 *   - before anything is written the log is asked for the event
 *     (`./lifecycle-line.ts`): one whose line stands, and the second firing
 *     of a recorded end, write nothing again but the transcript path;
 *   - every part tells its failed write here ({@link EventCapture.tell}).
 *     After a refusal that passes, or one that stays, no lifecycle line is
 *     written, since the line says that all of the event is stored.
 *
 * Loaded only for such an event: a caller that names none loads nothing more.
 */

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { acquireDirLock, refusedByBusyLock, STORE_LOCK_STALE_MS } from "../../store/local-lock.ts";
import {
  sessionPathsFolderRefused,
  sessionPathsLockTarget,
  type SessionPathsHome,
} from "../../store/session-paths-clear.ts";
import {
  isLastingRefusal,
  isTemporaryRefusal,
  isUnboundVaultRefusal,
} from "../../store/write-refusal.ts";
import { findLifecycleLine, SESSION_END_EVENT } from "./lifecycle-line.ts";

/** What one capture of a named event learns on its way. */
export interface EventCapture {
  /** The session runs again: its focus belongs to its next end. */
  readonly resumed: boolean;
  /**
   * Take the error of a failed write. `true` when the place refused it; a
   * write refused for what it holds, or a failed read, is `false` and
   * changes nothing.
   */
  tell(error: unknown): boolean;
  /** Whether a part was refused, so that no lifecycle line may be written. */
  held(): boolean;
  /**
   * Whether a part was refused for a cause that passes. The event is
   * captured again as a whole, so no further part is begun: each would wait
   * for the same lock.
   */
  closed(): boolean;
  /** The lifecycle line stands. */
  lineWritten(): void;
  /**
   * Keep the transcript path with `record`, which answers `false` both for
   * a path that stood already (`stands`) and for a write that failed.
   */
  keepPath(home: SessionPathsHome, record: () => boolean, stands: () => boolean): void;
}

/** What the outbox says of the event it named, as far as this module asks. */
interface NamedEventOptions {
  readonly configPath: string;
  readonly eventId: string;
  readonly resumed?: boolean;
  readonly transcriptBytes?: number;
  readonly othersAt?: ReadonlyArray<number>;
  readonly crowded?: boolean;
}

/** What this module adds to the result of the wrapped capture. */
interface NamedEventResult {
  readonly refused: boolean;
  readonly line: "written" | "none";
  /** Also when only a session of the same launcher's name runs, which keeps no focus. */
  readonly resumed: boolean;
  readonly recorded?: "event" | "end";
}

/** What the wrapped capture gives this module; `Result` is what it answers. */
export interface EventCaptureParts<Result extends { readonly event: string }> {
  readonly vault: string;
  readonly sessionId: string | undefined;
  readonly writerSession: string | undefined;
  readonly now: Date;
  readonly options: NamedEventOptions;
  /** The result of an event of which nothing was captured. */
  readonly nothing: Result;
  readonly capture: (event: EventCapture) => Promise<Result>;
  /** The last part of the capture, which a repeat makes up for. */
  readonly recordPath: (event: EventCapture) => Promise<void>;
}

/**
 * Capture an event the outbox named. Throws what the capture throws, and a
 * refusal that will not pass, so that the outbox counts the attempt; a
 * refusal that passes is said in the result.
 */
export async function captureNamedEvent<Result extends { readonly event: string }>(
  parts: EventCaptureParts<Result>,
): Promise<Result & NamedEventResult> {
  const { vault, options, nothing } = parts;
  let refused = false;
  let lasting: unknown;
  let line: "written" | "none" = "none";
  let resumed = options.resumed === true;
  let relaunched = false;

  // In a crowded outbox no event waits for its vault to be bound.
  const lasts = (error: unknown): boolean =>
    isLastingRefusal(error) || (options.crowded === true && isUnboundVaultRefusal(error));
  const tell = (error: unknown): boolean => {
    if (isTemporaryRefusal(error) && !lasts(error)) {
      refused = true;
      return true;
    }
    if (!lasts(error)) return false;
    lasting ??= error;
    return true;
  };
  const event: EventCapture = {
    get resumed() {
      return resumed;
    },
    tell,
    held: () => refused || lasting !== undefined,
    closed: () => refused,
    lineWritten: () => {
      line = "written";
    },
    keepPath: (home, record, stands) => {
      if (record() || stands()) return;
      const cause = pathRefusal(home);
      if (cause === null) record();
      // Only a held lock is worth a repeat: the index is a cache, and a
      // folder that takes none must hold neither this event nor the next.
      else if (refusedByBusyLock(cause)) tell(cause);
    },
  };

  let result = nothing;
  let recorded: "event" | "end" | undefined;
  try {
    const found = findLifecycleLine(
      { vault, configPath: options.configPath },
      {
        eventId: options.eventId,
        sessionId: parts.sessionId,
        writerSession: parts.writerSession,
        at: parts.now,
        transcriptBytes: options.transcriptBytes,
        othersAt: options.othersAt,
      },
    );
    resumed ||= found.resumedAfter;
    relaunched = found.relaunchedAfter;
    if (found.byEventId) recorded = "event";
    else if (found.endedWithin && nothing.event === SESSION_END_EVENT) recorded = "end";
    if (recorded === undefined) result = await parts.capture(event);
    else await parts.recordPath(event);
  } catch (error) {
    // A step that cannot go on over a refusal: the settings, a folder it reads.
    if (!isTemporaryRefusal(error) || lasts(error)) throw error;
    refused = true;
  }
  if (!refused && lasting !== undefined) throw lasting;
  return {
    ...result,
    refused,
    line,
    resumed: resumed || relaunched,
    ...(recorded === undefined ? {} : { recorded }),
  };
}

/**
 * Why the index of transcript paths took no entry, as far as its folder and
 * its lock tell: `null` when both are free, or when the index is not kept in
 * that place at all.
 */
function pathRefusal(home: SessionPathsHome): unknown {
  if (sessionPathsFolderRefused(home, true)) return null;
  const target = sessionPathsLockTarget(home.storeId);
  try {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    acquireDirLock(target, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "transcript path index lock",
      remedy: "the event is captured again",
    })();
    return null;
  } catch (error) {
    return error;
  }
}
