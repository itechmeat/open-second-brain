/**
 * The Windows sharing-violation retry behind `renameWithRetry` and
 * `unlinkWithRetry`, driven through their test seams (platform, operation,
 * sleep, clock) so the policy is pinned on any host, not only on Windows.
 */

import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  atomicWriteFileSync,
  FileDriftError,
  renameWithRetry,
  unlinkWithRetry,
} from "../../src/core/fs-atomic.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

function errno(code: string): NodeJS.ErrnoException {
  const e: NodeJS.ErrnoException = new Error(code);
  e.code = code;
  return e;
}

afterEach(() => {
  setSystemTime();
});

/** A fake clock that advances only when the retry loop sleeps. */
function fakeTime() {
  let t = 1_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => t,
    sleep: (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

describe("renameWithRetry on win32", () => {
  test("rides out transient EPERM / EACCES / EBUSY and then succeeds", () => {
    const clock = fakeTime();
    const failures = ["EPERM", "EACCES", "EBUSY"];
    const calls: Array<[string, string]> = [];
    renameWithRetry("a", "b", {
      platform: "win32",
      ...clock,
      rename: (from, to) => {
        calls.push([from, to]);
        const next = failures.shift();
        if (next !== undefined) throw errno(next);
      },
    });
    expect(calls.length).toBe(4);
    expect(calls.every(([f, t]) => f === "a" && t === "b")).toBe(true);
    // Exponential backoff from 10 ms.
    expect(clock.sleeps).toEqual([10, 20, 40]);
  });

  test("a non-transient error is thrown at once, without a sleep", () => {
    const clock = fakeTime();
    let calls = 0;
    expect(() =>
      renameWithRetry("a", "b", {
        platform: "win32",
        ...clock,
        rename: () => {
          calls += 1;
          throw errno("ENOENT");
        },
      }),
    ).toThrow("ENOENT");
    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  test("a lock that never clears is rethrown once the 2 s budget is spent", () => {
    const clock = fakeTime();
    let calls = 0;
    let thrown: unknown;
    try {
      renameWithRetry("a", "b", {
        platform: "win32",
        ...clock,
        rename: () => {
          calls += 1;
          throw errno("EBUSY");
        },
      });
    } catch (err) {
      thrown = err;
    }
    expect((thrown as NodeJS.ErrnoException).code).toBe("EBUSY");
    const slept = clock.sleeps.reduce((a, b) => a + b, 0);
    expect(slept).toBeLessThanOrEqual(2_000);
    expect(slept).toBeGreaterThan(1_500);
    // The backoff is capped at 250 ms.
    expect(Math.max(...clock.sleeps)).toBe(250);
    expect(calls).toBe(clock.sleeps.length + 1);
  });

  test("a wall clock that stands still does not stretch the budget: under a frozen Date.now (a test's setSystemTime, a clock stepped back) a lock that never clears is rethrown once the budget is spent", () => {
    setSystemTime(new Date("2026-11-01T12:00:00Z"));
    // Above the 250 ms backoff cap, as the default 2 s is: a budget timed on
    // the frozen wall clock is never spent, and the loop would never end.
    const budgetMs = 300;
    // A bound of this test's own, so a retry timed on the wall clock fails
    // here, naming the cause, instead of blocking the test process for ever.
    const maxCalls = 12;
    let calls = 0;
    let thrown: unknown;
    const started = performance.now();
    try {
      renameWithRetry("a", "b", {
        platform: "win32",
        budgetMs,
        rename: () => {
          calls += 1;
          if (calls > maxCalls) {
            throw errno(`ESTILLRETRYING: ${maxCalls} attempts and the budget is not spent`);
          }
          throw errno("EPERM");
        },
      });
    } catch (err) {
      thrown = err;
    }
    expect((thrown as NodeJS.ErrnoException).code).toBe("EPERM");
    expect(calls).toBeLessThanOrEqual(maxCalls);
    expect(performance.now() - started).toBeLessThan(budgetMs * 4);
  });

  test("off Windows it is a single rename: a POSIX EPERM is a real error", () => {
    const clock = fakeTime();
    let calls = 0;
    expect(() =>
      renameWithRetry("a", "b", {
        platform: "linux",
        ...clock,
        rename: () => {
          calls += 1;
          throw errno("EPERM");
        },
      }),
    ).toThrow("EPERM");
    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });
});

describe("unlinkWithRetry", () => {
  test("retries a held file on win32 with the same policy", () => {
    const clock = fakeTime();
    const failures = ["EBUSY", "EPERM"];
    const seen: string[] = [];
    unlinkWithRetry("x.bak", {
      platform: "win32",
      ...clock,
      unlink: (p) => {
        seen.push(p);
        const next = failures.shift();
        if (next !== undefined) throw errno(next);
      },
    });
    expect(seen).toEqual(["x.bak", "x.bak", "x.bak"]);
    expect(clock.sleeps).toEqual([10, 20]);
  });

  test("ENOENT passes straight through for the caller to judge", () => {
    expect(() =>
      unlinkWithRetry("x", {
        platform: "win32",
        ...fakeTime(),
        unlink: () => {
          throw errno("ENOENT");
        },
      }),
    ).toThrow("ENOENT");
  });
});

describe("atomicWriteFileSync on win32: the check before the rename", () => {
  test.each([
    ["a new file where no hard link can be made", null],
    ["a file it read before", "old\n"],
  ])("a file another writer changes during the backoff stays: %s", (_, expectBefore) => {
    const target = join(mkTemp("o2b-atomic-retry-"), "note.md");
    if (expectBefore !== null) writeFileSync(target, expectBefore);
    const clock = fakeTime();
    const link = spyOn(fs, "linkSync").mockImplementation(() => {
      throw errno("EPERM");
    });
    let attempts = 0;
    try {
      expect(() =>
        atomicWriteFileSync(target, "new\n", {
          expectBefore,
          retry: {
            platform: "win32",
            now: clock.now,
            sleep: clock.sleep,
            rename: (from, to) => {
              attempts += 1;
              if (attempts > 1) return renameSync(from, to);
              writeFileSync(to, "another writer's\n");
              throw errno("EBUSY");
            },
          },
        }),
      ).toThrow(FileDriftError);
    } finally {
      link.mockRestore();
    }
    expect(readFileSync(target, "utf8")).toBe("another writer's\n");
    expect(readdirSync(dirname(target))).toEqual(["note.md"]);
  });

  test("a sharing violation of its read is waited out like one of the rename", () => {
    const target = join(mkTemp("o2b-atomic-retry-"), "note.md");
    writeFileSync(target, "old\n");
    const clock = fakeTime();
    const read = fs.readFileSync;
    let held = 0;
    const spy = spyOn(fs, "readFileSync").mockImplementation(((path: string, options: object) => {
      // Another program opened the note for itself after the first refusal.
      if (path === target && held > 0 && held++ < 3) throw errno("EBUSY");
      return read(path, options);
    }) as typeof fs.readFileSync);
    try {
      atomicWriteFileSync(target, "new\n", {
        expectBefore: "old\n",
        retry: {
          platform: "win32",
          now: clock.now,
          sleep: clock.sleep,
          rename: (from, to) => {
            if (held === 0) {
              held = 1;
              throw errno("EBUSY");
            }
            renameSync(from, to);
          },
        },
      });
    } finally {
      spy.mockRestore();
    }
    expect(held).toBeGreaterThan(2);
    expect(readFileSync(target, "utf8")).toBe("new\n");
  });

  test("is asked before every attempt, so a refusal that comes during the backoff publishes nothing", () => {
    const dir = mkTemp("o2b-atomic-retry-");
    const target = join(dir, "entry.cmd");
    writeFileSync(target, "old");
    const clock = fakeTime();
    let held = true;
    let attempts = 0;
    const asked: number[] = [];
    expect(() =>
      atomicWriteFileSync(target, "new", {
        // The step's lock: lost while the write waits out the sharing violation.
        beforeRename: () => {
          asked.push(attempts);
          if (!held) throw new Error("the lock was lost");
        },
        retry: {
          platform: "win32",
          now: clock.now,
          sleep: (ms) => {
            clock.sleep(ms);
            held = false;
          },
          rename: (from, to) => {
            attempts += 1;
            if (attempts === 1) throw errno("EBUSY");
            renameSync(from, to);
          },
        },
      }),
    ).toThrow("the lock was lost");
    expect(asked).toEqual([0, 1]);
    expect(attempts).toBe(1);
    expect(readFileSync(target, "utf8")).toBe("old");
    expect(readdirSync(dir)).toEqual(["entry.cmd"]);
  });
});
