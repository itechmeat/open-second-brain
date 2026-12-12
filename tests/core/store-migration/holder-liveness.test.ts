/**
 * The liveness rule the migration gate, the automatic migration's worker
 * lock and the process locks share (`store-migration/holder-liveness.ts`),
 * for a start identity that is incomplete: some containers hide the boot
 * id, and a process there records `linux::<ticks>` where a process outside
 * reads `linux:<boot>:<ticks>` of the very same process. The two strings
 * differ, so a difference is another process only where the two identities
 * can be compared at all; where they cannot, the holder is unknown, never
 * dead. The current identity is injected: on Windows and macOS reading one
 * costs an external query, and the rule does not depend on how it is read.
 */
import { describe, expect, test } from "bun:test";

import { holderLiveness } from "../../../src/core/store-migration/holder-liveness.ts";

const BOOT = "6f1c2e8a-0000-4000-8000-000000000001";

/** A reader of the current identity that always answers `current`. */
const reads = (current: string | null) => (): string | null => current;

/** The rule for a live pid that recorded `started` and reads `current` now. */
const judged = (started: string | null, current: string | null): string =>
  holderLiveness(process.pid, started, reads(current));

describe("holderLiveness", () => {
  test("the identity the holder recorded, read again now, is the holder", () => {
    expect(judged(`linux:${BOOT}:4711`, `linux:${BOOT}:4711`)).toBe("alive");
    expect(judged("win32:133000000000000000", "win32:133000000000000000")).toBe("alive");
  });

  test("no identity recorded, or none readable now, is unknown", () => {
    expect(judged(null, `linux:${BOOT}:4711`)).toBe("unknown");
    expect(judged(`linux:${BOOT}:4711`, null)).toBe("unknown");
    expect(holderLiveness(process.pid, undefined, reads(`linux:${BOOT}:4711`))).toBe("unknown");
  });

  test("two complete identities that differ name two processes", () => {
    expect(judged(`linux:${BOOT}:4711`, `linux:${BOOT}:4712`)).toBe("dead");
    expect(judged(`linux:${BOOT}:4711`, "linux:00000000-0000-0000-0000-000000000002:4711")).toBe(
      "dead",
    );
    expect(judged("win32:133000000000000000", "win32:133000000000000001")).toBe("dead");
  });

  test("a record that is no identity at all names another process", () => {
    expect(judged("another-process-entirely", `linux:${BOOT}:4711`)).toBe("dead");
  });

  test("a live holder whose record lacks the boot id the reader sees now is not dead", () => {
    // Recorded where the boot id was hidden, read where it is not.
    expect(judged("linux::4711", `linux:${BOOT}:4711`)).toBe("unknown");
  });

  test("a live holder whose boot id the reader cannot see now is not dead", () => {
    // Recorded where the boot id can be read, in a process where it is hidden.
    expect(judged(`linux:${BOOT}:4711`, "linux::4711")).toBe("unknown");
  });

  test("the same start ticks without a boot id on either side are still two processes", () => {
    // Another start under the same pid is another process in any boot: the
    // ticks alone tell them apart, boot id or not.
    expect(judged("linux::4711", `linux:${BOOT}:4712`)).toBe("dead");
    expect(judged(`linux:${BOOT}:4711`, "linux::4712")).toBe("dead");
  });

  test("one incomplete identity on both sides is the holder", () => {
    expect(judged("linux::4711", "linux::4711")).toBe("alive");
  });

  test("a pid that is gone is dead, whatever was recorded", () => {
    const gone = Bun.spawnSync([process.execPath, "-e", ""]);
    expect(holderLiveness(gone.pid, `linux:${BOOT}:4711`, reads(`linux:${BOOT}:4711`))).toBe(
      "dead",
    );
    // Never asked: a dead holder costs one signal probe.
    let asked = 0;
    const counting = (): string | null => {
      asked += 1;
      return `linux:${BOOT}:4711`;
    };
    expect(holderLiveness(gone.pid, "linux::4711", counting)).toBe("dead");
    expect(asked).toBe(0);
  });
});
