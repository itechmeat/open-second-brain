#!/usr/bin/env -S bun
/**
 * Runtime lifecycle hook: what a session does becomes memory. It prints
 * nothing and exits 0 whatever happened, so it never blocks the agent.
 *
 * A host waits for a hook and may end it at any moment, and a capture can
 * take seconds. So the hook puts the event into the capture outbox of this
 * device (`src/core/delivery/anticipatory-queue.ts`), starts a worker and
 * returns; the worker captures it, whatever becomes of the hook. An event
 * the store refuses waits there for the next run.
 *
 *   (no argument)              the hook: one payload on standard input
 *   --worker                   the worker, which nobody waits for
 *   --entry <outbox> <name> <until>
 *                              a child of it, for an entry of other settings
 *
 * The hook captures the event itself in three cases: the hand-over is
 * switched off (`OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0`), the outbox
 * cannot take the event, or no worker can be started.
 *
 * What a capture needs is in `lib/capture-worker.ts` and loaded on demand:
 * the short route loads no part of it.
 */

import { homedir } from "node:os";

import {
  captureOutboxDir,
  captureWorkerWanted,
  handOverEvent,
} from "../src/core/delivery/anticipatory-queue.ts";
import { selfCommand, spawnSelfDetached } from "../src/core/maintenance/o2b-command.ts";
import { armHookLockWait, hookLockClassOf } from "./lib/lock-wait.ts";
import { armProcessCeiling, resolveHookCeilingMs } from "./lib/process-ceiling.ts";
import { normalizeHookPayload, readHookInput } from "./lib/stdin.ts";

const WORKER_FLAG = "--worker";
const ENTRY_FLAG = "--entry";

/** How long the start of a worker may take: less than the shortest limit of a host, three seconds. */
const WORKER_START_LIMIT_MS = 2_000;

const capture = (): Promise<typeof import("./lib/capture-worker.ts")> =>
  import("./lib/capture-worker.ts");

async function audit(action: string, error?: unknown): Promise<void> {
  try {
    const { auditCapture, errorName } = await import("./lib/capture-audit.ts");
    auditCapture(action, error === undefined ? {} : { error: errorName(error) });
  } catch {
    // Its files can be gone too, when the checkout is being replaced.
  }
}

function handOverEnabled(): boolean {
  return process.env["OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER"]?.trim() !== "0";
}

/** The folder the event belongs to; a deleted one cannot be named any more. */
function workingFolder(): string {
  try {
    return process.cwd();
  } catch {
    return homedir();
  }
}

/** Start a worker unless one runs. False when it was needed and could not be started. */
async function ensureWorker(outbox: string): Promise<boolean> {
  if (!captureWorkerWanted(outbox)) return true;
  try {
    // Detached under the runtime of this process, outside its tree.
    spawnSelfDetached([...selfCommand(import.meta.path), WORKER_FLAG], {
      startLimitMs: WORKER_START_LIMIT_MS,
    });
    return true;
  } catch (error) {
    await audit("capture_worker_not_started", error);
    return false;
  }
}

/** Hand the event over, or capture it here when that fails. */
async function captureOrHandOver(payload: unknown, ceilingAt: number): Promise<void> {
  if (!handOverEnabled()) return (await capture()).captureNow(payload, ceilingAt);
  const outbox = captureOutboxDir();
  const entry = await handOverEvent(outbox, payload, {
    cwd: workingFolder(),
    env: process.env,
    now: new Date(),
    suppressed: async (received) =>
      (await import("./lib/capture-suppressed.ts")).suppressedAsReceived(received),
  });
  // A dream session records nothing.
  if (entry === null) return;
  // The entry is written before this look at the worker: one that is about
  // to leave finds it in its last look.
  const worker = await ensureWorker(outbox);
  if (!entry.written) {
    await audit(`capture_outbox_${entry.reason}`, entry.error);
    return (await capture()).captureNow(payload, ceilingAt);
  }
  if (!worker) await (await capture()).captureOwnEntry(outbox, entry.name, ceilingAt);
}

async function runHook(): Promise<void> {
  const ceilingMs = resolveHookCeilingMs();
  const ceilingAt = Date.now() + ceilingMs;
  const disarm = armProcessCeiling({ ceilingMs, onExpire: () => audit("hook_ceiling_exceeded") });
  // Every lock this run waits for shares one small budget; the worker arms none.
  armHookLockWait();
  try {
    // An input that is no JSON is handed over as no payload, and set aside.
    const received = await readHookInput().catch(() => null);
    const payload = normalizeHookPayload(received) as { hook_event_name?: unknown } | null;
    // At the end of a turn or a session the host may end this hook any moment.
    armHookLockWait(hookLockClassOf(payload?.hook_event_name));
    await captureOrHandOver(payload, ceilingAt);
  } finally {
    disarm();
  }
}

async function main(): Promise<void> {
  const [mode, outbox, name, until] = process.argv.slice(2);
  if (mode === WORKER_FLAG) return (await capture()).runWorker(captureOutboxDir(), workingFolder());
  if (mode === ENTRY_FLAG && outbox !== undefined && name !== undefined) {
    return (await capture()).runClaimedEntry(outbox, name, Number(until));
  }
  return runHook();
}

main().catch(async (error: unknown) => {
  // Never blocks the host, and never without a trace.
  await audit("capture_failed", error);
});
