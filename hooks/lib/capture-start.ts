/**
 * How a hook hands its work to the worker of the capture outbox
 * (`src/core/delivery/anticipatory-queue.ts`): whether it may, the folder it
 * works in, and the start of the worker. The worker is `session-capture.ts`
 * with `--worker`, whichever hook starts it.
 */

import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { captureWorkerWanted } from "../../src/core/delivery/anticipatory-queue.ts";
import type { MaintenanceProgramsGroup } from "../../src/core/maintenance/index.ts";

const CAPTURE_HOOK = join(dirname(import.meta.dir), "session-capture.ts");
export const WORKER_FLAG = "--worker";

/** How long the start of a worker may take: less than the shortest limit of a host, three seconds. */
const WORKER_START_LIMIT_MS = 2_000;

/** One line about a fault where this machine keeps its hook audit; the files it needs are loaded for it. */
export async function auditHandOver(action: string, error?: unknown): Promise<void> {
  try {
    const { auditCapture, errorName } = await import("./capture-audit.ts");
    auditCapture(action, error === undefined ? {} : { error: errorName(error) });
  } catch {
    // Its files can be gone too, when the checkout is being replaced.
  }
}

/** Whether a hook may leave its work to a worker (`OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0` says no). */
export function handOverEnabled(): boolean {
  return process.env["OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER"]?.trim() !== "0";
}

/** The folder the event belongs to; a deleted one cannot be named any more. */
export function workingFolder(): string {
  try {
    return process.cwd();
  } catch {
    return homedir();
  }
}

/** What starts a program of this checkout. */
type WorkerPrograms = Pick<MaintenanceProgramsGroup, "selfCommand" | "spawnSelfDetached">;

/**
 * Start a worker with `programs` unless one runs. False when it was needed
 * and could not be started.
 */
export async function ensureWorker(
  outbox: string,
  programs: () => WorkerPrograms | Promise<WorkerPrograms>,
): Promise<boolean> {
  if (!captureWorkerWanted(outbox)) return true;
  try {
    const { selfCommand, spawnSelfDetached } = await programs();
    // Detached under the runtime of this process, outside its tree.
    spawnSelfDetached([...selfCommand(CAPTURE_HOOK), WORKER_FLAG], {
      startLimitMs: WORKER_START_LIMIT_MS,
    });
    return true;
  } catch (error) {
    await auditHandOver("capture_worker_not_started", error);
    return false;
  }
}
