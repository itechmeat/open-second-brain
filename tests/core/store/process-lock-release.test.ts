/**
 * The release of a process lock in a process that bounds its waits: its
 * holder's record names a process that lives on, so a release refused because
 * the work before it spent the allowance would keep the lock for as long as
 * that process runs.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spendLockWait, withLockWaitReserve } from "../../../src/core/lock-wait-allowance.ts";
import { acquireProcessLock, readProcessLockHolder } from "../../../src/core/store/process-lock.ts";
import { boundThread } from "../../helpers/shared-thread.ts";

describe("the release of a process lock after the allowance was spent", () => {
  test.each([
    ["all of it", 3_000, 0],
    ["most of it, and the reserve", 2_800, 1_000],
  ])(
    "(%s) waits for another process that looks at the lock for a moment",
    async (_, main, reserve) => {
      const dir = mkdtempSync(join(tmpdir(), "o2b-lock-release-"));
      const target = join(dir, "worker");
      const mutex = `${target}.lock`;
      // Another process holds the short lock around the record, then lets go.
      const script =
        "const fs = require('node:fs'); fs.writeSync(1, 'up'); fs.readSync(0, Buffer.alloc(1));" +
        "setTimeout(() => fs.rmdirSync(process.argv[1]), 60);";
      const other = Bun.spawn([process.execPath, "-e", script, mutex], {
        stdin: "pipe",
        stdout: "pipe",
      });
      await other.stdout.getReader().read();
      // What a process learns once about itself is no part of the time measured.
      acquireProcessLock(join(dir, "before"))();
      const disarm = boundThread(3_000);
      try {
        const release = acquireProcessLock(target);
        withLockWaitReserve(() => spendLockWait(reserve));
        spendLockWait(main);
        mkdirSync(mutex);
        void other.stdin.write("x");
        void other.stdin.flush();
        release();
        expect(readProcessLockHolder(target).kind).toBe("absent");
      } finally {
        disarm();
        other.kill();
        await other.exited;
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
