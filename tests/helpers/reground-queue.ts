/**
 * The queue of undelivered start text parts, for tests that fill or drain it:
 * the marks of a queue made outside every project, and a take from the folder
 * the queue was made in, whichever that was.
 */
import {
  LEDGER_KEY_REGROUND,
  takeRegroundPart,
  type RegroundTake,
} from "../../hooks/lib/injection-ledger.ts";
import { REGROUND_QUEUE_VERSION } from "../../hooks/lib/reground-marks.ts";
import type { RegroundMarks } from "../../hooks/lib/reground-queue.ts";
import { readHookStamp } from "../../hooks/lib/session-state.ts";

export const NO_PROJECT: RegroundMarks = { project: null, version: REGROUND_QUEUE_VERSION };

export function takeOwnPart(vault: string, sessionId: string, nowMs?: number): RegroundTake {
  const marks = readHookStamp(vault, sessionId, LEDGER_KEY_REGROUND, nowMs)?.data?.["marks"];
  return takeRegroundPart(vault, sessionId, (marks as RegroundMarks) ?? NO_PROJECT, nowMs);
}
