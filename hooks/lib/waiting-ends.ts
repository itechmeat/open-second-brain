/**
 * The session ends this machine took and has not captured yet, for the hook
 * that starts the next session (change capture-own-words, design 2.8).
 * Loaded only when one waits.
 */
import { inspectCaptureOutbox } from "../../src/core/delivery/anticipatory-queue.ts";

/** How long a start waits for the handoff note of the session that just ended. */
export const HANDOFF_WAIT_MS = 500;
/** An end that waits longer than this is kept back by something half a second does not mend. */
const JUST_ENDED_MS = 60_000;
const LOOK_EVERY_MS = 20;

/** The ends that wait in the outbox `dir`, as the project block takes them. */
export function waitingEnds(
  dir: string,
): ReadonlyArray<{ readonly session: string; readonly at: string }> {
  return inspectCaptureOutbox(dir).ends.flatMap(({ session, at }) =>
    session === null ? [] : [{ session, at: new Date(at).toISOString() }],
  );
}

/**
 * Wait while an end of the last minute is in the outbox `dir`, at most
 * {@link HANDOFF_WAIT_MS}. One from the future (the clock was moved back) did not just end.
 */
export async function handoffWritten(
  dir: string,
  clock: {
    readonly now: () => number;
    readonly sleep: (ms: number) => Promise<unknown>;
  } = { now: Date.now, sleep: Bun.sleep },
): Promise<void> {
  const began = clock.now();
  for (;;) {
    if (!inspectCaptureOutbox(dir).ends.some(({ at }) => Math.abs(began - at) < JUST_ENDED_MS))
      return;
    const left = began + HANDOFF_WAIT_MS - clock.now();
    if (left <= 0) return;
    await clock.sleep(Math.min(LOOK_EVERY_MS, left));
  }
}
