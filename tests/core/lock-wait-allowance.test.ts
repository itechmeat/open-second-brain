/**
 * One wait budget for every lock wait of a process (`lock-wait-allowance.ts`),
 * on an injected clock: the waits of several locks add up to the allowance
 * and no more, a free lock is still taken once it is spent, the record of a
 * refused write waits within its own reserve, a shorter cap still wins, and
 * a process that never arms it keeps each lock's own budget. On Windows
 * (modelled: the platform and a rename refused with `EPERM`, as a sharing
 * violation answers) the retries of the holder record's rename and of the
 * skipped-write counter's rename stay inside the allowance and the reserve,
 * and the settle retries of a create Windows refuses while it still deletes
 * the name sleep no longer than what is left of the wait's share.
 */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  armLockWaitAllowance,
  armSynchronousStretch,
  eventLoopTurn,
  LOCK_WAIT_RESERVE_MS,
  lockWaitAllowanceLeft,
  spendingArchiveCommand,
  spendingSynchronousCommand,
  spendLockWait,
  synchronousWaitLimitMs,
  withLockWaitReserve,
} from "../../src/core/lock-wait-allowance.ts";
import {
  acquireDirLock,
  isLockBusy,
  LOCK_HOLDER_SUFFIX,
  STORE_LOCK_STALE_MS,
  withLockWaitCap,
} from "../../src/core/store/local-lock.ts";
import { recordSkippedWrite } from "../../src/core/store/store-write.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { refuseLockMkdir, windowsRefusal } from "../helpers/windows-lock-refusal.ts";

const mkTemp = tempDirs();

let disarm: (() => void) | null = null;
afterEach(() => {
  disarm?.();
  disarm = null;
  mock.restore();
});

/** A clock that moves only when a wait sleeps. */
function fakeClock() {
  let t = 1_000_000;
  return {
    elapsed: (from: number) => t - from,
    now: () => t,
    sleep: (ms: number) => {
      t += ms;
    },
  };
}

/** Two locks this process holds, so every other take of them waits. */
function heldLocks(): { a: string; b: string; free: string; release: () => void } {
  const dir = join(mkTemp("o2b-lock-allowance-"), "locks");
  mkdirSync(dir, { recursive: true });
  const take = (name: string) =>
    acquireDirLock(join(dir, name), {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
  const releases = [take("a"), take("b")];
  return {
    a: join(dir, "a"),
    b: join(dir, "b"),
    free: join(dir, "free"),
    release: () => {
      for (const release of releases) release();
    },
  };
}

/** How long one take of `target` waited on `clock` before it got it or was refused. */
function waitOf(target: string, clock: ReturnType<typeof fakeClock>, budgetMs = 5_000): number {
  const from = clock.now();
  try {
    acquireDirLock(target, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs,
      label: "store lock",
      remedy: "-",
      now: clock.now,
      sleep: clock.sleep,
    })();
  } catch (err) {
    if (!isLockBusy(err)) throw err;
  }
  return clock.elapsed(from);
}

describe("a process's one lock wait budget", () => {
  test("the waits of several locks share it, and a free lock is still taken once it is spent", () => {
    const locks = heldLocks();
    try {
      const clock = fakeClock();
      disarm = armLockWaitAllowance(300);
      const first = waitOf(locks.a, clock);
      expect(first).toBeGreaterThanOrEqual(300);
      expect(first).toBeLessThan(330);
      expect(lockWaitAllowanceLeft()).toBe(0);
      // Spent: a busy lock is refused at once, with what ended its wait.
      let refusal: unknown;
      try {
        acquireDirLock(locks.b, {
          staleMs: STORE_LOCK_STALE_MS,
          budgetMs: 5_000,
          label: "store lock",
          remedy: "-",
          now: clock.now,
          sleep: clock.sleep,
        });
      } catch (err) {
        refusal = err;
      }
      expect(isLockBusy(refusal)).toBe(true);
      expect((refusal as Error).message).toContain("still held after waiting 0 ms");
      expect((refusal as Error).message).toContain("share 300 ms in all, and that budget is spent");
      // A free lock needs no wait: it is taken.
      expect(waitOf(locks.free, clock)).toBe(0);
    } finally {
      locks.release();
    }
  });

  test("the record of a refused write waits within its own reserve, once", () => {
    const locks = heldLocks();
    try {
      const clock = fakeClock();
      disarm = armLockWaitAllowance(0);
      const reserved = withLockWaitReserve(() => waitOf(locks.a, clock));
      expect(reserved).toBeGreaterThanOrEqual(LOCK_WAIT_RESERVE_MS);
      expect(reserved).toBeLessThan(LOCK_WAIT_RESERVE_MS + 30);
      expect(withLockWaitReserve(() => waitOf(locks.a, clock))).toBe(0);
      // The reserve is not the allowance: that one stays spent.
      expect(lockWaitAllowanceLeft()).toBe(0);
    } finally {
      locks.release();
    }
  });

  test("armed again it only shrinks; a shorter cap still wins; the first disarm ends it", () => {
    const locks = heldLocks();
    try {
      const clock = fakeClock();
      disarm = armLockWaitAllowance(1_000);
      armLockWaitAllowance(400)();
      expect(lockWaitAllowanceLeft()).toBe(400);
      armLockWaitAllowance(2_000);
      expect(lockWaitAllowanceLeft()).toBe(400);
      // The pulse hooks' cap per lock holds inside the allowance.
      const capped = withLockWaitCap(() => {
        const from = clock.now();
        try {
          acquireDirLock(locks.a, {
            staleMs: STORE_LOCK_STALE_MS,
            budgetMs: 250,
            label: "store lock",
            remedy: "-",
            now: clock.now,
            sleep: clock.sleep,
          });
        } catch (err) {
          if (!isLockBusy(err)) throw err;
        }
        return clock.elapsed(from);
      }, 250);
      expect(capped).toBeGreaterThanOrEqual(250);
      expect(capped).toBeLessThan(280);
      expect(lockWaitAllowanceLeft()).toBeLessThanOrEqual(150);
      disarm();
      disarm = null;
      expect(lockWaitAllowanceLeft()).toBeNull();
      // Unarmed, each lock keeps its own budget.
      const own = waitOf(locks.b, clock, 700);
      expect(own).toBeGreaterThanOrEqual(700);
    } finally {
      locks.release();
    }
  });
});

describe("the wait budget of one stretch, in a process that serves several callers", () => {
  test("is shared by everything between two turns of the event loop, and whole after the next", async () => {
    const locks = heldLocks();
    try {
      const clock = fakeClock();
      disarm = armSynchronousStretch(300);
      expect(waitOf(locks.a, clock)).toBeGreaterThanOrEqual(300);
      expect(waitOf(locks.b, clock)).toBe(0);
      // A step of the same turn is no turn.
      await Promise.resolve();
      expect(lockWaitAllowanceLeft()).toBe(0);
      await eventLoopTurn();
      expect(lockWaitAllowanceLeft()).toBe(300);
      expect(waitOf(locks.b, clock)).toBeGreaterThanOrEqual(300);
    } finally {
      locks.release();
    }
  });

  test("a synchronous command gets what is left of it and a third of it at least, until one more is spent; never a limit of none", async () => {
    disarm = armSynchronousStretch(300);
    expect(spendingSynchronousCommand(60_000, (ms) => ms)).toBeLessThanOrEqual(300);
    expect(spendingSynchronousCommand(20, (ms) => ms)).toBe(20);
    spendingSynchronousCommand(60_000, () => Bun.sleepSync(40));
    expect(lockWaitAllowanceLeft()).toBeLessThanOrEqual(260);
    spendLockWait(300);
    // A lock took it all: a healthy program still gets its time.
    expect(spendingSynchronousCommand(60_000, (ms) => ms)).toBeGreaterThan(90);
    spendingSynchronousCommand(60_000, () => Bun.sleepSync(320));
    expect(spendingSynchronousCommand(60_000, (ms) => ms)).toBe(1);
    expect(synchronousWaitLimitMs(5_000)).toBe(300);
    expect(synchronousWaitLimitMs(100)).toBe(100);
    await eventLoopTurn();
    expect(lockWaitAllowanceLeft()).toBe(300);
  });

  test("the programs of a recovery point share five allowances of their own, whole after the next turn", async () => {
    disarm = armSynchronousStretch(100);
    const first = spendingArchiveCommand(60_000, (ms) => (Bun.sleepSync(200), ms));
    const second = spendingArchiveCommand(60_000, (ms) => ms);
    expect([first, second <= 300, second > 0]).toEqual([500, true, true]);
    expect(lockWaitAllowanceLeft()).toBe(100);
    expect(spendingArchiveCommand(50, (ms) => ms)).toBe(50);
    await eventLoopTurn();
    expect(spendingArchiveCommand(60_000, (ms) => ms)).toBe(500);
  });

  test("a process without it, a hook with its one sum included, keeps a command's own limit", () => {
    expect(spendingSynchronousCommand(60_000, (ms) => ms)).toBe(60_000);
    disarm = armLockWaitAllowance(200);
    expect(spendingSynchronousCommand(60_000, (ms) => ms)).toBe(60_000);
    expect(synchronousWaitLimitMs(5_000)).toBe(5_000);
    expect(lockWaitAllowanceLeft()).toBe(200);
  });

  test("an allowance armed before it stays, and a disarm before the turn leaves none", async () => {
    disarm = armLockWaitAllowance(200);
    armSynchronousStretch(3_000)();
    expect(lockWaitAllowanceLeft()).toBe(200);
    disarm();
    disarm = armSynchronousStretch(300);
    spendLockWait(100);
    disarm();
    disarm = null;
    await eventLoopTurn();
    expect(lockWaitAllowanceLeft()).toBeNull();
  });
});

/**
 * Run `fn` as on Windows, with every rename onto a path ending in `refused`
 * refused with `EPERM` (another process holds the file open), so the
 * product's Windows retry runs for real on its own clock.
 */
function asWindowsRefusing<T>(refused: string, fn: () => T): T {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const realRename = fs.renameSync;
  const rename = spyOn(fs, "renameSync").mockImplementation(((
    from: fs.PathLike,
    to: fs.PathLike,
  ) => {
    if (String(to).endsWith(refused)) {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${String(to)}'`), {
        code: "EPERM",
      });
    }
    realRename(from, to);
  }) as typeof fs.renameSync);
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, "platform", platform);
    rename.mockRestore();
  }
}

describe("on Windows, a rename refused while another process holds the file", () => {
  test("the holder record's rename retries spend the allowance: four free locks cost it, not two seconds each", () => {
    const dir = join(mkTemp("o2b-lock-allowance-win-"), "locks");
    mkdirSync(dir, { recursive: true });
    disarm = armLockWaitAllowance(300);
    const started = performance.now();
    asWindowsRefusing(LOCK_HOLDER_SUFFIX, () => {
      for (const name of ["a", "b", "c", "d"]) {
        const target = join(dir, name);
        const release = acquireDirLock(target, {
          staleMs: STORE_LOCK_STALE_MS,
          budgetMs: 5_000,
          label: "store lock",
          remedy: "-",
        });
        // The lock is held all the same; only its record is missing.
        expect(existsSync(`${target}.lock`)).toBe(true);
        expect(existsSync(`${target}${LOCK_HOLDER_SUFFIX}`)).toBe(false);
        release();
      }
    });
    const took = performance.now() - started;
    expect(took).toBeLessThan(300 + 700);
    // Spent by the retries, short of what a retry's next back-off would need.
    expect(lockWaitAllowanceLeft()).toBeLessThan(50);
  });

  test("the skipped-write counter's own rename retries stay inside the reserve", () => {
    disarm = armLockWaitAllowance(0);
    const started = performance.now();
    asWindowsRefusing("store-write.json", () => recordSkippedWrite(new Error("a refused write")));
    expect(performance.now() - started).toBeLessThan(LOCK_WAIT_RESERVE_MS + 500);
  });
});

describe("the sweep after a holder record", () => {
  test("stops between entries once the publication's deadline has passed", () => {
    const dir = join(mkTemp("o2b-lock-sweep-deadline-"), "locks");
    mkdirSync(dir, { recursive: true });
    const target = join(dir, "dev-a.json");
    const long = new Date(Date.now() - 60 * 60_000);
    const temps = [1, 2, 3].map((n) => join(dir, `.dev-a.json.${n}.1.ab${n}.tmp`));
    for (const path of temps) {
      fs.writeFileSync(path, "{}\n");
      fs.utimesSync(path, long, long);
    }
    let t = 1_000_000;
    const realStat = fs.statSync;
    // Each look at a temporary file is slow: the deadline passes during the first.
    const stat = spyOn(fs, "statSync").mockImplementation(((
      path: fs.PathLike,
      ...rest: unknown[]
    ) => {
      if (String(path).endsWith(".tmp")) t += 200;
      return (realStat as (...a: unknown[]) => unknown)(path, ...rest);
    }) as typeof fs.statSync);
    try {
      acquireDirLock(target, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 0,
        deadline: t + 100,
        label: "store lock",
        remedy: "-",
        now: () => t,
        sweepWriteTemps: true,
      })();
    } finally {
      stat.mockRestore();
    }
    expect(temps.filter((path) => existsSync(path))).toHaveLength(2);
  });
});

/** Every create of `target`'s lock refused as Windows refuses a name it still deletes. */
function deletePending(target: string): { calls: () => number } {
  return refuseLockMkdir(`${target}.lock`, Number.MAX_SAFE_INTEGER, () =>
    windowsRefusal(`${target}.lock`),
  );
}

describe("on Windows, a lock name still being deleted", () => {
  test("once the allowance is spent, the settle retries of a create sleep nothing", () => {
    const target = join(mkTemp("o2b-lock-settle-spent-"), "dev-a.json");
    const refusals = deletePending(target);
    const clock = fakeClock();
    disarm = armLockWaitAllowance(0);
    expect(waitOf(target, clock)).toBe(0);
    // The immediate retry only: the sleeps of 10 and 30 ms are not taken.
    expect(refusals.calls()).toBe(2);
    expect(lockWaitAllowanceLeft()).toBe(0);
  });

  test("a settle sleep is no longer than what is left of the wait's share", () => {
    const target = join(mkTemp("o2b-lock-settle-left-"), "dev-a.json");
    deletePending(target);
    const clock = fakeClock();
    disarm = armLockWaitAllowance(25);
    // 10 ms, then 15 of the 30: the share ends there and the lock reads busy.
    expect(waitOf(target, clock)).toBe(25);
    expect(lockWaitAllowanceLeft()).toBe(0);
  });

  test("a caller's own deadline bounds the settle sleeps with no allowance armed", () => {
    const target = join(mkTemp("o2b-lock-settle-deadline-"), "dev-a.json");
    const refusals = deletePending(target);
    const clock = fakeClock();
    const from = clock.now();
    const real = performance.now();
    try {
      acquireDirLock(target, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 5_000,
        deadline: from + 25,
        label: "store lock",
        remedy: "-",
        now: clock.now,
        sleep: clock.sleep,
      })();
    } catch (err) {
      if (!isLockBusy(err)) throw err;
    }
    // 10 ms, then 15 of the 30, on the caller's clock: the deadline ends
    // the wait there, and no settle sleep runs on another clock.
    expect(clock.elapsed(from)).toBe(25);
    // At once, again at once, after 10 ms and after 15 ms: one attempt.
    expect(refusals.calls()).toBe(4);
    expect(performance.now() - real).toBeLessThan(1_000);
  });

  test("with no allowance armed the settle policy is as before", () => {
    const target = join(mkTemp("o2b-lock-settle-unarmed-"), "dev-a.json");
    const refusals = deletePending(target);
    const clock = fakeClock();
    waitOf(target, clock, 0);
    // At once, after 10 ms and after 30 ms, then held.
    expect(refusals.calls()).toBe(4);
  });
});
