/**
 * The start identity a process lock records for its taker, in a process
 * that bounds its synchronous waits: a look that was cut short is made again
 * for the next lock. A file of its own: a process keeps its identity once it
 * was read, and here nothing has read it.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { acquireProcessLock, readProcessLockHolder } from "../../../src/core/store/process-lock.ts";
import { heldByUnanswering } from "../../helpers/unanswering-program.ts";

/** Take the lock `target` and return the start identity its record names. */
function recordedStart(target: string): string | null | undefined {
  const release = acquireProcessLock(target);
  const seen = readProcessLockHolder(target);
  release();
  return seen.kind === "record" ? seen.holder.started : undefined;
}

// POSIX only: the program that does not answer is an `sh` script.
describe.skipIf(process.platform === "win32")("the identity a lock records for its taker", () => {
  test("a look that was cut short leaves the next lock its identity", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-lock-identity-"));
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    // A system whose identities come from `ps`, found on PATH.
    Object.defineProperty(process, "platform", { ...platform, value: "freebsd" });
    try {
      const target = join(dir, "worker");
      expect(heldByUnanswering(dir, "ps", () => recordedStart(target)).answer).toBeNull();
      expect(recordedStart(target)).toMatch(/^ps:\S/);
    } finally {
      Object.defineProperty(process, "platform", platform);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
