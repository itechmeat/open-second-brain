/**
 * What one capture leaves in the log and what it answers, in both layouts:
 * the records of a capture are written together, and the outcome is the one
 * of a write per line. Each record has its own partition, order and reason
 * for a refusal, and captures that run at the same time neither lose nor
 * double a record.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  appendContinuityRecord,
  appendContinuityRecords,
  continuityLogPath,
  listContinuityRecords,
} from "../../../../src/core/audit/continuity/store.ts";
import { openPolicy } from "../../../../src/core/brain/policy/index.ts";
import { acquireLockSync } from "../../../../src/core/brain/sync-lockfile.ts";
import { resetVaultIdentityPins } from "../../../../src/core/brain/vault-identity.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { extractPreCompactRecords } from "../../../../src/core/delivery/pre-compact-extract.ts";
import { forgetMachineStateCache } from "../../../../src/core/state/machine-state.ts";
import { STORE_LOCKS_DIR } from "../../../../src/core/store-engine/index.ts";
import { resetFreezeMarkerCache } from "../../../../src/core/store/freeze-gate.ts";
import { withLocalLock } from "../../../../src/core/store/local-lock.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { storesStateDir } from "../../../../src/core/store/store-paths.ts";
import {
  makeStoreEnv,
  type StoreEnv,
  type StoreEnvOptions,
} from "../../store/fixtures/store-env.ts";
import { ledgerRows, switchDevice } from "../store-only/fixtures.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

type Layout = "vault" | "store" | "both";
const LAYOUTS: ReadonlyArray<Layout> = ["vault", "store", "both"];

function machine(layout: Layout, options: StoreEnvOptions = {}): StoreEnv {
  env = makeStoreEnv("o2b-capture-", { dualWrite: layout === "both", ...options });
  if (layout === "store") switchDevice(env.storeRoot);
  return env;
}

const CREATED_AT = "2026-05-20T17:00:00.000Z";
const capture = (vault: string, text: string, extra: { dryRun?: boolean } = {}) =>
  extractPreCompactRecords(vault, {
    createdAt: CREATED_AT,
    sessionId: "session-a",
    turnStart: "turn-1",
    turnEnd: "turn-2",
    text,
    ...extra,
  });

/** A line per kind of record: open, private by its region, by the page it links, and a repeat. */
const MIXED = [
  "User: first open line",
  "Assistant: a <private>hidden word</private> here",
  "prose without a label",
  "User: see [[Notes/Closed Note]]",
  "Decision: second open line",
  "User: first open line",
  "Rule: password=hunter2hunter2",
].join("\n");
const closedNote = (vault: string): void => {
  mkdirSync(join(vault, "Notes"));
  writeFileSync(join(vault, "Notes", "Closed Note.md"), "---\nvisibility: private\n---\n\ntext\n");
};

const lineOf = (row: unknown): number => (row as { payload: { line: number } }).payload.line;

describe.each(LAYOUTS)("one capture, layout %s", (layout) => {
  test("a mixed text gives its records in line order, each once", () => {
    const { vault } = machine(layout);
    closedNote(vault);
    const result = capture(vault, MIXED);

    expect(result.errors).toEqual([]);
    expect(result.skipped).toBe(0);
    // The repeated line answers with the record of its first occurrence.
    expect(result.records.map(lineOf)).toEqual([1, 2, 4, 5, 1, 7]);
    expect(result.records[4]!.id).toBe(result.records[0]!.id);
    expect(result.records.map((record) => record.private)).toEqual([
      false,
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(JSON.stringify(result.records)).not.toContain("hidden word");
    expect(JSON.stringify(result.records)).not.toContain("hunter2");
    expect(result.records[5]!.redacted).toBe(true);
    const log = listContinuityRecords(vault);
    expect(log.map(lineOf)).toEqual([1, 2, 4, 5, 7]);
    expect(log.map((record) => record.id)).toEqual(
      [0, 1, 2, 3, 5].map((i) => result.records[i]!.id),
    );
  });

  test("a second capture writes only the lines the log does not hold", () => {
    const { vault } = machine(layout);
    const first = capture(vault, "User: one\nUser: two");
    const again = capture(vault, "User: two\nUser: three\nUser: one");
    expect(again.errors).toEqual([]);
    expect(again.records[0]!.id).toBe(first.records[1]!.id);
    expect(again.records[2]!.id).toBe(first.records[0]!.id);
    expect(listContinuityRecords(vault).map((record) => record.payload["text"])).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  test("a preview writes nothing and answers a repeated line twice", () => {
    const { vault } = machine(layout);
    const preview = capture(vault, "User: one\nUser: one", { dryRun: true });
    expect(preview.records.map(lineOf)).toEqual([1, 2]);
    expect(listContinuityRecords(vault)).toEqual([]);
  });

  test("a frozen brain takes no record, and every line says why", async () => {
    const { vault } = machine(layout);
    forgetMachineStateCache();
    resetFreezeMarkerCache();
    const { freezeVault } = await openPolicy({
      vault,
      configPath: defaultConfigPath(),
      deviceProvider: () => "dev-a",
    }).freeze();
    freezeVault({ agent: "@operator", reason: "hold" });
    const result = capture(vault, "User: one\nUser: two");
    expect(result.records).toEqual([]);
    expect(result.skipped).toBe(2);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.every((error) => error.includes("frozen"))).toBe(true);
    expect(listContinuityRecords(vault)).toEqual([]);
  });

  test("captures of several processes at once neither lose nor double a record", async () => {
    const { vault, parent } = machine(layout);
    const readyDir = join(parent, "ready");
    const goFile = join(parent, "go");
    mkdirSync(readyDir);
    const names = ["a", "b", "c"];
    const turns = 8;
    const children = names.map((name) =>
      Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "capture-worker.ts"),
          vault,
          name,
          String(turns),
          readyDir,
          goFile,
        ],
        { stdout: "pipe", stderr: "pipe", env: { ...process.env } },
      ),
    );
    const readyBy = Date.now() + 30_000;
    while (readdirSync(readyDir).length < names.length && Date.now() < readyBy) await Bun.sleep(5);
    writeFileSync(goFile, "go\n");
    const [codes, answers] = await Promise.all([
      Promise.all(children.map((child) => child.exited)),
      Promise.all(children.map((child) => new Response(child.stdout).text())),
    ]);
    expect(codes).toEqual(names.map(() => 0));
    expect(answers).toEqual(names.map(() => "[]"));

    const texts = listContinuityRecords(vault, { kind: "pre_compact_extract" }).map((record) =>
      String(record.payload["text"]),
    );
    const expected = Array.from({ length: turns }, (_, turn) => [
      ...Array.from({ length: 5 }, (_line, i) => `turn ${turn} line ${i}`),
      ...names.map((name) => `turn ${turn} of ${name}`),
    ]).flat();
    expect(texts.toSorted()).toEqual(expected.toSorted());
  }, 60_000);
});

describe("the partition of each record", () => {
  test.each(["store", "both"] as const)(
    "layout %s: private lines alone go to private",
    (layout) => {
      const { vault, storeRoot } = machine(layout);
      closedNote(vault);
      capture(vault, MIXED);
      expect(ledgerRows(storeRoot, "shared", "continuity").map(lineOf)).toEqual([1, 5, 7]);
      expect(ledgerRows(storeRoot, "private", "continuity").map(lineOf)).toEqual([2, 4]);
    },
  );

  test("a machine without private refuses the private lines alone", () => {
    const { vault, storeRoot } = machine("store", { partitions: ["shared"] });
    closedNote(vault);
    const result = capture(vault, MIXED);
    expect(result.records.map(lineOf)).toEqual([1, 5, 1, 7]);
    expect(result.skipped).toBe(2);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.every((error) => error.includes("does not hold the private"))).toBe(true);
    expect(ledgerRows(storeRoot, "shared", "continuity").map(lineOf)).toEqual([1, 5, 7]);
  });

  test("a dual write without private keeps the whole log and copies the shared lines", () => {
    const { vault, storeRoot } = machine("both", { partitions: ["shared"] });
    closedNote(vault);
    const result = capture(vault, MIXED);
    expect(result.errors).toEqual([]);
    expect(listContinuityRecords(vault).map(lineOf)).toEqual([1, 2, 4, 5, 7]);
    expect(ledgerRows(storeRoot, "shared", "continuity").map(lineOf)).toEqual([1, 5, 7]);
  });
});

describe("a lock that stays held", () => {
  const WAIT_ENV = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";
  const waited = process.env[WAIT_ENV];
  beforeEach(() => {
    process.env[WAIT_ENV] = "50";
  });
  afterEach(() => {
    if (waited === undefined) delete process.env[WAIT_ENV];
    else process.env[WAIT_ENV] = waited;
  });

  test.each(["shared", "private"] as const)(
    "on %s refuses the lines of that partition alone",
    (held) => {
      const { vault, storeRoot } = machine("store");
      closedNote(vault);
      const store = openStore({ root: storeRoot, device: "dev-a" });
      const month = new Date().toISOString().slice(0, 7);
      const shard = join("ledgers", "continuity", "dev-a", `${month}.jsonl`);
      const result = withLocalLock(join(store.deviceStateDir, STORE_LOCKS_DIR, held, shard), () =>
        capture(vault, MIXED),
      );
      const refused = held === "private" ? [2, 4] : [1, 5, 1, 7];
      expect(result.records.map(lineOf)).toEqual(
        [1, 2, 4, 5, 1, 7].filter((line) => !refused.includes(line)),
      );
      expect(result.errors).toHaveLength(refused.length);
      expect(result.errors.every((error) => error.includes("store lock busy"))).toBe(true);
    },
  );

  test("by a capture that died costs the next one no record", () => {
    const { vault } = machine("store");
    const result = withLocalLock(join(storesStateDir(), "pre-compact-extract"), () =>
      capture(vault, "User: one\nUser: two"),
    );
    expect(result.errors).toEqual([]);
    expect(listContinuityRecords(vault)).toHaveLength(2);
  });
});

describe("a month file another writer left or holds", () => {
  test("a held file refuses every line in the words of the lock", () => {
    const { vault } = machine("vault");
    const path = continuityLogPath(vault, "2026-05");
    const held = acquireLockSync(path);
    try {
      const result = capture(vault, "User: one\nUser: two");
      expect(result.records).toEqual([]);
      expect(result.errors).toEqual([`lock busy: ${held.path}`, `lock busy: ${held.path}`]);
      expect(listContinuityRecords(vault)).toEqual([]);
    } finally {
      held.release();
    }
    expect(capture(vault, "User: one\nUser: two").records).toHaveLength(2);
  });

  const telemetry = (n: number) => ({
    kind: "recall_telemetry" as const,
    createdAt: CREATED_AT,
    payload: { n },
  });
  test.each([
    ["a capture", 2, (vault: string): void => void capture(vault, "User: two\nUser: three")],
    [
      "a batch",
      2,
      (vault: string): void => void appendContinuityRecords(vault, [telemetry(1), telemetry(2)]),
    ],
    ["one record", 1, (vault: string): void => void appendContinuityRecord(vault, telemetry(1))],
  ] as const)(
    "a line a stopped writer left open takes no record of %s with it",
    (_n, more, write) => {
      const { vault } = machine("vault");
      capture(vault, "User: one");
      const path = continuityLogPath(vault, "2026-05");
      appendFileSync(path, '{"schema":"cut in the mid');
      write(vault);
      expect(listContinuityRecords(vault)).toHaveLength(1 + more);
      // Closed once: the next append finds a whole line and adds no empty one.
      write(vault);
      expect(readFileSync(path, "utf8")).not.toContain("\n\n");
    },
  );
});
