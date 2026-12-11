/**
 * Child process for the abandoned store lock tests: takes the device-local
 * store lock of a target the way every store writer does (`withLocalLock`),
 * so a test has a real second process as the lock's holder or as its next
 * taker.
 *
 *   bun lock-holder-child.ts die <target>
 *     takes the lock, writes `held` and kills itself (no exit handler runs,
 *     as when a host kills a hook): the lock and its holder record stay.
 *   bun lock-holder-child.ts take <target> [<budget-ms>]
 *     takes the lock once and lets it go, writing `taken`, or `busy` when
 *     it stayed held past the budget (the store's own by default).
 */
import { writeSync } from "node:fs";

import { sleepSync } from "../../../../src/core/fs-atomic.ts";
import { isLockBusy, withLocalLock } from "../../../../src/core/store/local-lock.ts";

const [mode, target, ...rest] = process.argv.slice(2) as [string, string, ...string[]];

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
