/**
 * The calls of a shared process that wait for their turn: behind the one
 * write gate, or for a read slot. When one has waited too long the sessions
 * must not go on waiting for a call that may never end, so every waiting call
 * is told that it was not carried out, and none of them runs later, whatever
 * the stuck call does.
 *
 * A timer exists only while a call waits, so an idle process has none.
 */

import type { CallTurn, CallTurns } from "../stdio.ts";

type SetTimer = (fn: () => void, ms: number) => { cancel(): void };

export class WaitingCalls implements CallTurns {
  readonly #limitMs: number;
  readonly #setTimer: SetTimer;
  readonly #expired: () => void;
  readonly #waiting = new Set<{
    readonly dismissed: () => void;
    readonly timer: { cancel(): void };
  }>();

  /** `expired` runs when a call has waited `limitMs` for its turn. */
  constructor(limitMs: number, setTimer: SetTimer, expired: () => void) {
    this.#limitMs = limitMs;
    this.#setTimer = setTimer;
    this.#expired = expired;
  }

  wait(dismissed: () => void): CallTurn {
    const entry = { dismissed, timer: this.#setTimer(this.#expired, this.#limitMs) };
    this.#waiting.add(entry);
    return {
      came: () => {
        entry.timer.cancel();
        return this.#waiting.delete(entry);
      },
    };
  }

  /** Tell every waiting call that its turn does not come; how many there were. */
  dismissAll(): number {
    const all = [...this.#waiting];
    this.#waiting.clear();
    for (const entry of all) {
      entry.timer.cancel();
      entry.dismissed();
    }
    return all.length;
  }
}
