/**
 * The signal probe of a running process, alone: whether a pid exists. It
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
