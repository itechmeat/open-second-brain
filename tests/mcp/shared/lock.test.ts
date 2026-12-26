/**
 * What the single-instance lock of the shared process says
 * (`src/core/serving/shared/lock.ts`): held only when a process holds it,
 * and the cause of every other failure. A folder whose files cannot be
 * locked, or a file that was removed while it was being locked, must not
 * look like a process that runs.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  fstatSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { loadSharedLock } from "../../../src/core/serving/index.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { heldByAnother } from "./fixtures/forwarder-windows.ts";

const { takeExistingSharedLock, takePlace, takeSharedLock } = await loadSharedLock();
type LockAnswer = Awaited<ReturnType<typeof takeExistingSharedLock>>;
type SharedLock = Extract<LockAnswer, { kind: "taken" }>;
type FlockCall = NonNullable<Parameters<typeof takeSharedLock>[1]>;

const mkTemp = tempDirs();
const taken: SharedLock[] = [];
afterEach(() => {
  for (const lock of taken.splice(0)) lock.release();
});

/** The lock, which the test expects to get. */
function mustHave(answer: LockAnswer): SharedLock {
  if (answer.kind !== "taken") throw new Error(`the lock is ${JSON.stringify(answer)}`);
  taken.push(answer);
  return answer;
}

/** `flock` on a file system that has no locks: it fails for every file. */
const noLocks: FlockCall = () => -1;

describe("the lock of the shared process", () => {
  test("it is held while another descriptor holds it, and free once that one is gone", async () => {
    const path = join(mkTemp("o2b-lock-"), "s.lock");
    const first = mustHave(await takeSharedLock(path));
    expect(await takeSharedLock(path)).toEqual({ kind: "held" });
    expect(await takeExistingSharedLock(path)).toEqual({ kind: "held" });
    // Whether files can be locked there at all was asked with one that is gone again.
    expect(readdirSync(dirname(path))).toEqual(["s.lock"]);
    first.release();
    mustHave(await takeSharedLock(path));
  });

  test("a file that is not there is absent and is not created by a look", async () => {
    const path = join(mkTemp("o2b-lock-absent-"), "s.lock");
    expect(await takeExistingSharedLock(path)).toEqual({ kind: "absent" });
    expect(existsSync(path)).toBe(false);
  });

  test("a folder that is not there names its error, and is not held", async () => {
    const path = join(mkTemp("o2b-lock-folder-"), "none", "s.lock");
    const answer = await takeSharedLock(path);
    expect(answer).toEqual({ kind: "unavailable", cause: expect.stringContaining(path) });
  });

  test.skipIf(!IS_WINDOWS)("a folder whose path is long has locks like any other", async () => {
    const dir = join(mkTemp("o2b-lock-long-"), "a".repeat(120), "b".repeat(120));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "s.lock");
    const lock = mustHave(await takeSharedLock(path));
    expect((await takeSharedLock(path)).kind).toBe("held");
    lock.release();
  });

  test.skipIf(!IS_WINDOWS)(
    "a locked file stays: nobody can remove it under its holder",
    async () => {
      const path = join(mkTemp("o2b-lock-stays-"), "s.lock");
      const lock = mustHave(await takeSharedLock(path));
      expect(() => unlinkSync(path)).toThrow();
      lock.release();
      unlinkSync(path);
      expect(existsSync(path)).toBe(false);
    },
  );

  test.skipIf(!IS_WINDOWS)(
    "a lock file another program has open for a moment is asked for again",
    async () => {
      const path = join(mkTemp("o2b-lock-scanned-"), "s.lock");
      writeFileSync(path, "");
      await heldByAnother(path, 100);
      mustHave(await takeExistingSharedLock(path));
    },
  );
});

test("a hand-over is waited for no longer than the time the status left", async () => {
  let now = 0;
  const asked: Array<readonly [unknown, number]> = [];
  const place = await takePlace({
    lockPath: join(mkTemp("o2b-place-"), "s.lock"),
    ask: async (request, timeoutMs) => {
      const what = (request as Record<string, unknown>)["o2b_control"];
      asked.push([what, timeoutMs]);
      now += what === "status" ? 4000 : timeoutMs;
      return what === "status" ? { pid: 1 } : null;
    },
    watchService: "yes",
    log: () => {},
    now: () => now,
    sleep: async (ms) => void (now += ms),
  });
  expect(asked.slice(0, 2)).toEqual([
    ["status", 5000],
    ["handover", 1000],
  ]);
  expect(place.kind).toBe("late");
});

describe.skipIf(IS_WINDOWS)("the lock of the shared process, where the system has flock", () => {
  test("where no file of the folder can be locked the cause is named, and it is not held", async () => {
    const dir = mkTemp("o2b-lock-none-");
    const answer = await takeSharedLock(join(dir, "s.lock"), noLocks);
    expect(answer.kind).toBe("unavailable");
    expect(answer.kind === "unavailable" ? answer.cause : "").toContain(dir);
    expect((await takeExistingSharedLock(join(dir, "s.lock"), noLocks)).kind).toBe("unavailable");
    // The question leaves no file of its own behind.
    expect(readdirSync(dir)).toEqual(["s.lock"]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a folder that cannot be written names its error", async () => {
    const dir = mkTemp("o2b-lock-ro-");
    chmodSync(dir, 0o500);
    try {
      const answer = await takeSharedLock(join(dir, "s.lock"));
      expect(answer).toEqual({ kind: "unavailable", cause: expect.stringContaining("EACCES") });
    } finally {
      chmodSync(dir, 0o700);
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a lock file that cannot be opened is no absent one", async () => {
    const path = join(mkTemp("o2b-lock-mode-"), "s.lock");
    writeFileSync(path, "");
    chmodSync(path, 0o000);
    const answer = await takeExistingSharedLock(path);
    expect(answer).toEqual({ kind: "unavailable", cause: expect.stringContaining("EACCES") });
  });

  test("a file removed between its opening and its lock is not the lock: the new one is", async () => {
    const path = join(mkTemp("o2b-lock-gone-"), "s.lock");
    const locked: number[] = [];
    const lock = mustHave(
      await takeSharedLock(path, (fd) => {
        locked.push(fstatSync(fd).ino);
        if (locked.length === 1) unlinkSync(path);
        return 0;
      }),
    );
    expect(locked).toHaveLength(2);
    expect(locked[1]).toBe(statSync(path).ino);
    lock.release();
  });
});
