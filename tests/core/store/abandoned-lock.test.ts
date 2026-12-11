/**
 * What a killed holder leaves behind a device-local store lock
 * (`local-lock.ts`). The lock itself is taken over only by the age rule,
 * the one removal every release and the lock library agree on: an earlier
 * removal of a lock whose holder looked gone could not be made exclusive
 * against the library's own age takeover, and two live holders are worse
 * than a minute of writes refused (a hook's writes are bounded by its
 * shared wait budget meanwhile). The temporary files of the guarded file's
 * atomic writes a killed writer left are swept by the next holder, by age
 * alone: a pid proves nothing about a writer of another machine that
 * shares the folder, and a young file is never touched.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  isLockBusy,
  LOCK_HOLDER_SUFFIX,
  STORE_LOCK_STALE_MS,
  withLocalLock,
} from "../../../src/core/store/local-lock.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const CHILD = join(import.meta.dir, "fixtures", "lock-holder-child.ts");
const mkTemp = tempDirs();

function lockTarget(name = "clock"): string {
  const target = join(mkTemp("o2b-abandoned-lock-"), "locks", name);
  mkdirSync(dirname(target), { recursive: true });
  return target;
}

/** Whether `take` ends with the lock's busy refusal. */
function refused(take: () => unknown): boolean {
  try {
    take();
  } catch (err) {
    if (isLockBusy(err)) return true;
    throw err;
  }
  return false;
}

describe("a lock its holder left when it was killed", () => {
  test("is not taken over while it is younger than the age rule, and is once it is older", () => {
    const target = lockTarget();
    const child = Bun.spawnSync([process.execPath, CHILD, "die", target], {
      stdout: "pipe",
      stderr: "inherit",
    });
    expect(child.stdout.toString()).toBe("held\n");
    expect(child.exitCode).not.toBe(0);
    // The holder is gone and its record says so; the lock stays its own.
    expect(existsSync(`${target}${LOCK_HOLDER_SUFFIX}`)).toBe(true);
    expect(refused(() => withLocalLock(target, () => "taken", 100))).toBe(true);
    expect(existsSync(`${target}.lock`)).toBe(true);
    const old = new Date(Date.now() - STORE_LOCK_STALE_MS - 5_000);
    utimesSync(`${target}.lock`, old, old);
    expect(withLocalLock(target, () => "taken", 0)).toBe("taken");
  });
});

describe("the temporary files a killed writer left beside the guarded file", () => {
  test("the next holder removes the abandoned ones by age alone and keeps every young one", () => {
    const target = lockTarget("dev-a.json");
    const dir = dirname(target);
    const dead = Bun.spawnSync([process.execPath, "-e", ""]).pid;
    const at = Date.now();
    // A young file of a writer that no longer runs here: it may be a writer
    // of another machine that shares this folder, about to rename it.
    const deadYoung = join(dir, `.dev-a.json.${dead}.${at}.ab12.tmp`);
    const liveYoung = join(dir, `.dev-a.json.${process.pid}.${at}.cd34.tmp`);
    // Files far older than any write takes, whoever wrote them.
    const deadOld = join(dir, `.dev-a.json.${dead}.${at}.ef56.tmp`);
    const liveOld = join(dir, `.dev-a.json.${process.pid}.${at}.0789.tmp`);
    // Another file's temporary file is not this lock's to sweep.
    const otherOld = join(dir, `.other.json.${dead}.${at}.ab12.tmp`);
    for (const path of [deadYoung, liveYoung, deadOld, liveOld, otherOld]) {
      writeFileSync(path, '{"hlc":"1.0"}\n');
    }
    const long = new Date(Date.now() - 60 * 60_000);
    for (const path of [deadOld, liveOld, otherOld]) utimesSync(path, long, long);
    const taker = Bun.spawnSync([process.execPath, CHILD, "take", target], {
      stdout: "pipe",
      stderr: "inherit",
    });
    expect(taker.stdout.toString()).toBe("taken\n");
    expect(existsSync(deadOld)).toBe(false);
    expect(existsSync(liveOld)).toBe(false);
    expect(existsSync(deadYoung)).toBe(true);
    expect(existsSync(liveYoung)).toBe(true);
    expect(existsSync(otherOld)).toBe(true);
  });
});
