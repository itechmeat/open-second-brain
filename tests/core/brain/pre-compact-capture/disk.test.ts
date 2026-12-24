/**
 * What one capture asks of the disk, and what stays when the disk is full.
 *
 * Every `node:fs` call is passed through a forwarding mock, the idiom of
 * `tests/core/brain/log-append-io.test.ts`. The cost tests count the calls,
 * never the time: a capture reads the log once and writes its records
 * together, so neither its reads of the log, each as long as the log is, nor
 * its writes follow the number of its lines. The disk-full tests let a write
 * of the continuity file land a part of its bytes, cut inside a line, and
 * then fail.
 */
import * as fsNamespace from "node:fs";
import { readFileSync } from "node:fs";
import { join, sep } from "node:path";

import { afterEach, describe, expect, mock, test } from "bun:test";

const real = { ...fsNamespace };
/** The calls of one capture by function name, while counting. */
let calls: Map<string, number> | null = null;
/** The reads of continuity files among them. */
let logReads = 0;
/** Whether the next write of a continuity file stops half way. */
let diskFull = false;
/** The open descriptors of continuity files. */
const ledgerFds = new Set<number>();

const isLedger = (path: unknown): boolean =>
  typeof path === "string" && path.includes(`${sep}continuity${sep}`) && path.endsWith(".jsonl");
/** Past the middle by a few bytes: lines of one length end exactly in the middle. */
const cutAt = (length: number): number => Math.floor(length / 2) + 7;
const noSpace = (): Error =>
  Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });

const forwarded = Object.fromEntries(
  Object.entries(real).map(([name, value]) => {
    if (!name.endsWith("Sync") || typeof value !== "function") return [name, value];
    const call = value as (...args: unknown[]) => unknown;
    const forward = (...args: unknown[]): unknown => {
      calls?.set(name, (calls.get(name) ?? 0) + 1);
      if (
        (name === "readFileSync" && isLedger(args[0])) ||
        (name === "readSync" && ledgerFds.has(args[0] as number))
      ) {
        logReads += 1;
      }
      if (diskFull && name === "writeFileSync" && isLedger(args[0])) {
        const text = String(args[1]);
        call(args[0], text.slice(0, cutAt(text.length)), args[2]);
        diskFull = false;
        throw noSpace();
      }
      if (diskFull && name === "writeSync" && ledgerFds.has(args[0] as number)) {
        const bytes = args[1] as Buffer;
        call(args[0], bytes, 0, cutAt(bytes.length));
        diskFull = false;
        throw noSpace();
      }
      const answer = call(...args);
      if (name === "openSync" && isLedger(args[0])) ledgerFds.add(answer as number);
      if (name === "closeSync") ledgerFds.delete(args[0] as number);
      return answer;
    };
    return [name, Object.assign(forward, value)];
  }),
);
mock.module("node:fs", () => ({ ...forwarded, default: forwarded }));

const { extractPreCompactRecords } =
  await import("../../../../src/core/delivery/pre-compact-extract.ts");
const { appendContinuityRecords, continuityLogPath, listContinuityRecords } =
  await import("../../../../src/core/audit/continuity/store.ts");
const { makeStoreEnv } = await import("../../store/fixtures/store-env.ts");
const { switchDevice } = await import("../store-only/fixtures.ts");

let env: ReturnType<typeof makeStoreEnv> | undefined;
afterEach(() => {
  calls = null;
  diskFull = false;
  env?.cleanup();
  env = undefined;
});

const LAYOUTS = ["vault", "store"] as const;

function machine(layout: (typeof LAYOUTS)[number]): string {
  env?.cleanup();
  env = makeStoreEnv("o2b-capture-disk-", { dualWrite: false });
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
  calls = new Map();
  logReads = 0;
  const result = capture(vault, "counted", lines);
  const made = { calls, logReads };
  calls = null;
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
    diskFull = true;
    const cut = capture(vault, "full", 10);
    expect(diskFull).toBe(false);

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

test("a full disk leaves no part of a line in the month file", () => {
  const vault = machine("vault");
  capture(vault, "before", 1);
  diskFull = true;
  capture(vault, "full", 10);
  const text = readFileSync(join(continuityLogPath(vault, "2026-05")), "utf8");
  expect(text.endsWith("\n")).toBe(true);
  for (const line of text.trimEnd().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
});
