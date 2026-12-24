/**
 * The privacy verdicts of one capture: the state of the store they are
 * taken from is read once for all of them, and a verdict that cannot be
 * taken stops the copy into the store alone, counted once.
 */
import { afterEach, expect, mock, test } from "bun:test";

import { disk, resetDisk } from "./fs-mock.ts";

const privacy = { ...(await import("../../../../src/core/store/reference-privacy.ts")) };
let broken = false;
mock.module("../../../../src/core/store/reference-privacy.ts", () => ({
  ...privacy,
  rowPrivacyJudge: (...args: Parameters<typeof privacy.rowPrivacyJudge>) => {
    if (broken) throw new Error("the verdict cannot be taken");
    return privacy.rowPrivacyJudge(...args);
  },
}));

const { extractPreCompactRecords } =
  await import("../../../../src/core/delivery/pre-compact-extract.ts");
const { listContinuityRecords } = await import("../../../../src/core/audit/continuity/store.ts");
const { readDualWriteStatus } = await import("../../../../src/core/store/dual-write.ts");
const { makeStoreEnv } = await import("../../store/fixtures/store-env.ts");
const { ledgerRows, switchDevice } = await import("../store-only/fixtures.ts");

let env: ReturnType<typeof makeStoreEnv> | undefined;
afterEach(() => {
  broken = false;
  resetDisk();
  env?.cleanup();
  env = undefined;
});

const capture = (vault: string, turn: string, lines: ReadonlyArray<string>) =>
  extractPreCompactRecords(vault, {
    createdAt: "2026-05-20T17:00:00.000Z",
    sessionId: "session-a",
    turnStart: turn,
    turnEnd: turn,
    text: lines.map((line) => `User: ${line}`).join("\n"),
  });

test("a verdict that cannot be taken is one failed copy, and the log stands", () => {
  env = makeStoreEnv("o2b-capture-judge-", { dualWrite: true });
  broken = true;
  const result = capture(env.vault, "1", ["one", "two", "three"]);
  expect(result.errors).toEqual([]);
  expect(listContinuityRecords(env.vault)).toHaveLength(3);
  expect(ledgerRows(env.storeRoot, "shared", "continuity")).toEqual([]);
  const status = readDualWriteStatus();
  expect(status.failures).toBe(1);
  expect(status.last_error).toContain("the verdict cannot be taken");
});

test("a verdict that cannot be taken refuses every line on a machine with only a store", () => {
  env = makeStoreEnv("o2b-capture-judge-", { dualWrite: false });
  switchDevice(env.storeRoot);
  broken = true;
  const result = capture(env.vault, "1", ["one", "two"]);
  expect(result.records).toEqual([]);
  expect(result.errors).toHaveLength(2);
  expect(result.errors.every((e) => e.includes("the verdict cannot be taken"))).toBe(true);
  expect(ledgerRows(env.storeRoot, "shared", "continuity")).toEqual([]);
});

test("copies refused for a missing private partition count as one failure", () => {
  env = makeStoreEnv("o2b-capture-judge-", { dualWrite: true, partitions: ["shared"] });
  const hidden = (n: number): string => `a <private>word</private> ${n}`;
  capture(env.vault, "1", ["open", hidden(1), hidden(2), hidden(3)]);
  expect(listContinuityRecords(env.vault)).toHaveLength(4);
  expect(ledgerRows(env.storeRoot, "shared", "continuity")).toHaveLength(1);
  expect(readDualWriteStatus().failures).toBe(1);
});

test("the state of the store is read once for all the lines of a capture", () => {
  env = makeStoreEnv("o2b-capture-judge-", { dualWrite: false });
  switchDevice(env.storeRoot);
  const { vault } = env;
  capture(vault, "warm", ["one"]);
  const read = (turn: string, lines: number): string => {
    disk.calls = new Map();
    const texts = Array.from({ length: lines }, (_, i) => `${turn} line ${i}`);
    expect(capture(vault, turn, texts).errors).toEqual([]);
    const { calls } = disk;
    disk.calls = null;
    return ["readdirSync", "realpathSync"]
      .map((name) => `${name} ${calls?.get(name) ?? 0}`)
      .join(", ");
  };
  expect(read("many", 60)).toBe(read("few", 3));
});
