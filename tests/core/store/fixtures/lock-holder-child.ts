/**
 * Child process for the abandoned store lock tests: takes the device-local
 * store lock of a target the way every store writer does (`withLocalLock`)
 * and then does one of four things, so a test has a real second process as
 * the lock's holder or as a waiter.
 *
 *   bun lock-holder-child.ts die  <target>
 *     takes the lock, writes `held` and kills itself (no exit handler runs,
 *     as when a host kills a hook): the lock and its holder record stay.
 *   bun lock-holder-child.ts hold <target> <until-file>
 *     takes the lock, writes `held` and keeps it until the file exists
 *     (90 s at most), then lets it go.
 *   bun lock-holder-child.ts race <target> <go-file> <budget-ms> <release-file>
 *     writes `ready`, waits for the go file without sleeping (so two racers
 *     start within a moment of each other), then waits up to the budget for
 *     the lock: `won` when it got it, kept until the release file exists,
 *     or `lost` when it did not.
 *   bun lock-holder-child.ts take <target> [<budget-ms>]
 *     takes the lock once and lets it go, writing `taken`, or `busy` when
 *     it stayed held past the budget (the store's own by default).
 */
import { existsSync, writeSync } from "node:fs";

import { sleepSync } from "../../../../src/core/fs-atomic.ts";
import { isLockBusy, withLocalLock } from "../../../../src/core/store/local-lock.ts";

const [mode, target, ...rest] = process.argv.slice(2) as [string, string, ...string[]];

/** A cap on every wait of this child, so a broken test never leaves it running. */
const CHILD_DEADLINE = Date.now() + 90_000;

function say(word: string): void {
  writeSync(1, `${word}\n`);
}

switch (mode) {
  case "die":
    withLocalLock(target, () => {
      say("held");
      process.kill(process.pid, "SIGKILL");
      // The signal ends the process; nothing after it runs.
      sleepSync(60_000);
    });
    break;
  case "hold": {
    const until = rest[0]!;
    withLocalLock(target, () => {
      say("held");
      while (!existsSync(until) && Date.now() < CHILD_DEADLINE) sleepSync(5);
    });
    break;
  }
  case "race": {
    const [go, budget, release] = rest as [string, string, string];
    say("ready");
    while (!existsSync(go) && Date.now() < CHILD_DEADLINE) {
      // Spin: a sleep would let the other racer start first.
    }
    try {
      withLocalLock(
        target,
        () => {
          say("won");
          while (!existsSync(release) && Date.now() < CHILD_DEADLINE) sleepSync(5);
        },
        Number(budget),
      );
    } catch (err) {
      if (!isLockBusy(err)) throw err;
      say("lost");
    }
    break;
  }
  case "take": {
    const budget = rest[0] === undefined ? undefined : Number(rest[0]);
    try {
      withLocalLock(target, () => undefined, budget);
      say("taken");
    } catch (err) {
      if (!isLockBusy(err)) throw err;
      say("busy");
    }
    break;
  }
  default:
    throw new Error(`unknown mode ${mode}`);
}
