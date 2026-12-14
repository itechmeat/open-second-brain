/**
 * The liveness rule the migration gate, the automatic migration's worker
 * lock and the process locks share (`store/holder-liveness.ts`),
 * for a start identity that is incomplete: some containers hide the boot
 * id, and a process there records `linux::<ticks>` where a process outside
 * reads `linux:<boot>:<ticks>` of the very same process. The two strings
 * differ, so a difference is another process only where the two identities
 * can be compared at all; where they cannot, the holder is unknown, never
 * dead. The current identity is injected: on Windows and macOS reading one
 * costs an external query, and the rule does not depend on how it is read.
 */
import { describe, expect, test } from "bun:test";

import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import {
  gateHolderLiveness,
  holderLiveness,
  type HolderProbes,
} from "../../../src/core/store/holder-liveness.ts";

const BOOT = "6f1c2e8a-0000-4000-8000-000000000001";

/**
 * The probes of a reader of the current identity that always answers
 * `current`, beside the real signal probe.
 */
const reads = (current: string | null): HolderProbes => ({
  alive: processAlive,
  identity: () => current,
});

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
    const counting: HolderProbes = {
      alive: processAlive,
      identity: () => {
        asked += 1;
        return `linux:${BOOT}:4711`;
      },
    };
    expect(holderLiveness(gone.pid, "linux::4711", counting)).toBe("dead");
    expect(asked).toBe(0);
  });

  test("the identity is read within the fifteen-second bound of one query", () => {
    const bounds: number[] = [];
    const probes: HolderProbes = {
      alive: () => true,
      identity: (_pid, timeoutMs) => {
        bounds.push(timeoutMs);
        return `linux:${BOOT}:4711`;
      },
    };
    expect(holderLiveness(4711, `linux:${BOOT}:4711`, probes)).toBe("alive");
    expect(bounds).toEqual([15_000]);
  });

  test("a pid reused by another process is dead, judged only through the supplied probes", () => {
    const seen: string[] = [];
    const probes: HolderProbes = {
      alive: (pid) => {
        seen.push(`alive:${pid}`);
        return true;
      },
      identity: (pid) => {
        seen.push(`identity:${pid}`);
        return `linux:${BOOT}:9999`;
      },
    };
    expect(holderLiveness(4711, `linux:${BOOT}:4711`, probes)).toBe("dead");
    expect(seen).toEqual(["alive:4711", "identity:4711"]);
  });
});

describe("gateHolderLiveness", () => {
  const BOTH = (alive: boolean, current: string | null) => {
    const asked: string[] = [];
    const probes: HolderProbes = {
      alive: () => {
        asked.push("alive");
        return alive;
      },
      identity: () => {
        asked.push("identity");
        return current;
      },
    };
    return { asked, probes };
  };

  test("the cheap judgement probes the pid alone and never reads an identity", () => {
    const live = BOTH(true, `linux:${BOOT}:4711`);
    expect(
      gateHolderLiveness({ pid: 4711, started: `linux:${BOOT}:4711` }, "cheap", live.probes),
    ).toBe("unknown");
    expect(live.asked).toEqual(["alive"]);
    const gone = BOTH(false, `linux:${BOOT}:4711`);
    expect(
      gateHolderLiveness({ pid: 4711, started: `linux:${BOOT}:4711` }, "cheap", gone.probes),
    ).toBe("dead");
    expect(gone.asked).toEqual(["alive"]);
  });

  test("the exact judgement reads the identity of a live pid with a recorded start", () => {
    const same = BOTH(true, `linux:${BOOT}:4711`);
    expect(
      gateHolderLiveness({ pid: 4711, started: `linux:${BOOT}:4711` }, "exact", same.probes),
    ).toBe("alive");
    expect(same.asked).toEqual(["alive", "identity"]);
    const reused = BOTH(true, `linux:${BOOT}:4712`);
    expect(
      gateHolderLiveness({ pid: 4711, started: `linux:${BOOT}:4711` }, "exact", reused.probes),
    ).toBe("dead");
    const unrecorded = BOTH(true, `linux:${BOOT}:4711`);
    expect(gateHolderLiveness({ pid: 4711 }, "exact", unrecorded.probes)).toBe("unknown");
    expect(unrecorded.asked).toEqual(["alive"]);
    const unreadable = BOTH(true, null);
    expect(
      gateHolderLiveness({ pid: 4711, started: `linux:${BOOT}:4711` }, "exact", unreadable.probes),
    ).toBe("unknown");
  });

  test("the exact judgement of a dead pid asks no identity", () => {
    const gone = BOTH(false, `linux:${BOOT}:4711`);
    expect(
      gateHolderLiveness({ pid: 4711, started: `linux:${BOOT}:4711` }, "exact", gone.probes),
    ).toBe("dead");
    expect(gone.asked).toEqual(["alive"]);
  });
});
