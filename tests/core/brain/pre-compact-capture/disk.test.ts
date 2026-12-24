/**
 * What one capture asks of the disk, and what stays when the disk is full.
 *
 * The cost tests count calls, never the time: a capture reads the log once
 * and writes its records together, so neither its reads of the log, each as
 * long as the log is, nor its writes follow the number of its lines. The
 * disk-full tests let a write of the continuity file land a part of its
 * bytes, cut inside a line, and then fail.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { disk, real, resetDisk } from "./fs-mock.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";

const { extractPreCompactRecords } =
  await import("../../../../src/core/delivery/pre-compact-extract.ts");
const {
  appendContinuityRecord,
  appendContinuityRecords,
  continuityLogPath,
  listContinuityRecords,
} = await import("../../../../src/core/audit/continuity/store.ts");
const { makeStoreEnv } = await import("../../store/fixtures/store-env.ts");
const { switchDevice } = await import("../store-only/fixtures.ts");

let env: ReturnType<typeof makeStoreEnv> | undefined;
afterEach(() => {
  resetDisk();
  env?.cleanup();
  env = undefined;
});

const LAYOUTS = ["vault", "store", "both"] as const;

function machine(layout: (typeof LAYOUTS)[number]): string {
  env?.cleanup();
  env = makeStoreEnv("o2b-capture-disk-", { dualWrite: layout === "both" });
  if (layout === "store") switchDevice(env.storeRoot);
  return env.vault;
}

function capture(vault: string, turn: string, lines: number) {
  return extractPreCompactRecords(vault, {
    createdAt: "2026-05-20T17:00:00.000Z",
    sessionId: "session-a",
    turnStart: turn,
    turnEnd: turn,
    text: Array.from({ length: lines }, (_, i) => `User: line ${100 + i}`).join("\n"),
  });
}

/** The calls a capture of `lines` lines makes on a log that holds `stored` records. */
function callsOf(layout: (typeof LAYOUTS)[number], stored: number, lines: number) {
  const vault = machine(layout);
  appendContinuityRecords(
    vault,
    Array.from({ length: stored }, (_, n) => ({
      kind: "pre_compact_extract" as const,
      createdAt: "2026-05-19T17:00:00.000Z",
      payload: { n, dedupe_key: `stored ${n}` },
    })),
  );
  // The first capture opens the store and settles what a process reads once.
  capture(vault, "warm", 1);
  disk.calls = new Map();
  disk.logReads = 0;
  const result = capture(vault, "counted", lines);
  const made = { calls: disk.calls, logReads: disk.logReads };
  disk.calls = null;
  expect(result.errors).toEqual([]);
  expect(result.records).toHaveLength(lines);
  return made;
}

describe.each(LAYOUTS)("the cost of a capture, layout %s", (layout) => {
  test("reads the log as often for many lines as for a few", () => {
    const few = callsOf(layout, 500, 5);
    const many = callsOf(layout, 500, 80);
    expect(few.logReads).toBeGreaterThan(0);
    expect(many.logReads).toBe(few.logReads);
  });

  test("writes its records together, however many they are", () => {
    const short = callsOf(layout, 5, 5).calls;
    const long = callsOf(layout, 5, 80).calls;
    for (const name of ["writeFileSync", "writeSync", "fsyncSync", "renameSync"]) {
      expect(`${name} ${long.get(name) ?? 0}`).toBe(`${name} ${short.get(name) ?? 0}`);
    }
  });
});

describe.each(LAYOUTS)("a disk that fills up during a capture, layout %s", (layout) => {
  test("whole lines stay and are answered, the others say why, and a later capture adds them", () => {
    const vault = machine(layout);
    capture(vault, "before", 1);
    disk.full = () => {};
    const cut = capture(vault, "full", 10);
    expect(disk.full).toBeNull();

    expect(cut.records.length).toBeGreaterThan(0);
    expect(cut.errors.length).toBeGreaterThan(0);
    expect(cut.records.length + cut.errors.length).toBe(10);
    expect(cut.skipped).toBe(cut.errors.length);
    expect(cut.errors.every((error) => error.includes("ENOSPC"))).toBe(true);
    // What it answers is what the log holds, from the first line on.
    const held = listContinuityRecords(vault).filter((r) => r.payload["turn_start"] === "full");
    expect(held.map((r) => r.id)).toEqual(cut.records.map((r) => r.id));
    expect(held.map((r) => r.payload["line"])).toEqual(held.map((_, i) => i + 1));

    const again = capture(vault, "full", 10);
    expect(again.errors).toEqual([]);
    const all = listContinuityRecords(vault).filter((r) => r.payload["turn_start"] === "full");
    expect(all.map((r) => r.payload["line"])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe("a month file whose append stops half way", () => {
  const record = (n: number) => ({
    kind: "recall_telemetry" as const,
    createdAt: "2026-05-20T17:00:00.000Z",
    payload: { n },
  });
  const contents = (path: string): string => real.readFileSync(path, "utf8");

  test.each([
    ["a capture", (vault: string): void => void capture(vault, "full", 10)],
    [
      "a batch",
      (vault: string): void => void appendContinuityRecords(vault, [record(1), record(2)]),
    ],
    ["one record", (vault: string): void => void appendContinuityRecord(vault, record(1))],
  ] as const)("keeps whole lines only: %s", (_name, write) => {
    const vault = machine("vault");
    capture(vault, "before", 1);
    const path = continuityLogPath(vault, "2026-05");
    const before = contents(path);
    disk.full = () => {};
    try {
      write(vault);
    } catch (error) {
      expect(String(error)).toContain("ENOSPC");
    }
    expect(disk.full).toBeNull();
    const after = contents(path);
    expect(after.startsWith(before)).toBe(true);
    expect(after.endsWith("\n")).toBe(true);
    for (const line of after.trimEnd().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
  });

  test("a file put in its place meanwhile is not cut", () => {
    const vault = machine("vault");
    capture(vault, "before", 1);
    const path = continuityLogPath(vault, "2026-05");
    // Longer than the old file, with a line that spans every place a cut could fall.
    const other = `${JSON.stringify({ other: "x".repeat(50_000) })}\n{"open":`;
    let refused: unknown = null;
    disk.full = () => {
      real.writeFileSync(`${path}.new`, other);
      try {
        real.renameSync(`${path}.new`, path);
      } catch (error) {
        refused = error;
      }
    };
    const result = capture(vault, "full", 10);
    expect(disk.full).toBeNull();
    if (refused !== null) {
      // Windows may refuse to replace a file that is open. Then the file is
      // still the one appended to, and it keeps whole lines only.
      expect(IS_WINDOWS).toBe(true);
      expect(contents(path).endsWith("\n")).toBe(true);
      return;
    }
    expect(result.errors).toHaveLength(10);
    expect(contents(path)).toBe(other);
  });

  test("a file that became shorter meanwhile is not made longer", () => {
    const vault = machine("vault");
    capture(vault, "before", 1);
    const path = continuityLogPath(vault, "2026-05");
    disk.full = () => real.truncateSync(path, 3);
    capture(vault, "full", 10);
    expect(disk.full).toBeNull();
    expect(real.statSync(path).size).toBe(3);
  });
});
