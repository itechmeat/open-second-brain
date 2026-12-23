/**
 * What a process asks without starting a program: whether a pid exists,
 * and whether its own memory is worth a collection. The signal probe
 * never reads a start identity, so a path that must stay cheap (a session
 * start, the runtime notices, a claim's grace check) imports this file and
 * cannot acquire the external query of `process-identity.ts` beside it.
 * The rule that judges a recorded holder lies in storage
 * (`core/store/holder-liveness.ts`), which takes this probe as an input.
 */

/**
 * Whether process `pid` exists. A signal-0 probe, which Node answers on
 * every platform (on Windows through `OpenProcess`): `EPERM` means the
 * process exists but belongs to someone else.
 */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** This process and the probe, as a caller hands them to a portable operation that judges a claim. */
export const RUNNING_PROCESS = Object.freeze({ pid: process.pid, processAlive });

/** Resident memory above which a collection between steps is worth its pause. */
export const STEP_COLLECT_MIN_RSS_BYTES = 256 * 1024 * 1024;

/**
 * A full garbage collection between the steps of a long batch pass, when
 * the process holds enough memory for it to matter.
 *
 * Each step of a dream pass over a large store (the consolidation, topic
 * planning, the transition import, the render) reads the store whole and
 * keeps little of it. The collector left the garbage of one step standing
 * while the next one read again, so the peak memory of a pass was the sum
 * of its steps rather than the largest of them: measured on a migrated
 * store of 375 thousand records (300 MB of shards), the peak fell from
 * 5 GB to under 2 GB with a collection between steps.
 *
 * Below {@link STEP_COLLECT_MIN_RSS_BYTES} it does nothing: a small vault
 * (and every test) pays no collection.
 */
export function collectBetweenSteps(): void {
  if (typeof Bun === "undefined") return;
  if (process.memoryUsage.rss() < STEP_COLLECT_MIN_RSS_BYTES) return;
  Bun.gc(true);
}
