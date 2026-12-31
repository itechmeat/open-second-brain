/**
 * The daily limit of the decision model read from the memory of verified
 * prefixes and what was appended since (`readContinuityCosts`): the sum equals
 * the one over the whole ledger, a ledger that cannot be read counts as
 * over the limit, and the 60 second cache and an unswitched machine are as
 * they were.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../../src/core/runtime/index.ts";
import {
  appendContinuityRecord,
  listContinuityRecords,
} from "../../../src/core/audit/continuity/store.ts";
import { openDecisionModel } from "../../../src/core/decision-model/index.ts";
import {
  BLOB_REF_KEY,
  partitionDir,
  type StorePartition,
} from "../../../src/core/store-engine/index.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { retireDevice } from "../../../src/core/store/device-roster.ts";
import * as reader from "../../../src/core/store/reader.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { blobPath } from "../../../src/core/store/store-paths.ts";
import {
  activeDecisionConfig,
  FakeDecisionProvider,
} from "../../helpers/fake-decision-provider.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// Generated ledgers are written and read whole after every step.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DECISION_MODEL_CALL_KIND = "decision_model_call";
/** How long a process trusts the total it loaded (docs/decision-models.md). */
const TRUSTED_MS = 60_000;
const { runDecision, buildDecisionModelCheck } = await openDecisionModel().groups(
  "run",
  "diagnostics",
);

const NOON = new Date("2026-12-10T12:00:00.000Z");
let env: StoreEnv | null = null;
const folders: string[] = [];
afterEach(() => {
  env?.cleanup();
  env = null;
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function store(): StoreEnv {
  env = makeStoreEnv("o2b-spend-", { legacyTree: false });
  return env;
}

interface Call {
  readonly at: string;
  readonly cost?: unknown;
  readonly kind?: string;
  readonly text?: string;
}

/** The ledger row of one recorded call, as the continuity log builds it. */
function row(call: Call, id: string): Record<string, unknown> {
  return {
    schema: 1,
    id,
    kind: call.kind ?? DECISION_MODEL_CALL_KIND,
    createdAt: call.at,
    sourceRefs: [],
    payload: {
      ...(call.cost !== undefined ? { cost_usd: call.cost } : {}),
      ...(call.text !== undefined ? { text: call.text } : {}),
    },
    private: false,
    redacted: false,
  };
}

let serial = 0;

/** Append `calls` as another process of this or of another machine would. */
function write(
  e: StoreEnv,
  calls: ReadonlyArray<Call>,
  how: { partition?: StorePartition; device?: string; clock?: Date } = {},
): string {
  const { clock } = how;
  return appendRecords(
    openStore({ root: e.storeRoot, device: how.device ?? "dev-a" }),
    calls.map((call) => ({
      partition: how.partition ?? "shared",
      stream: "ledgers" as const,
      ledger: "continuity",
      kind: "ledger-row",
      agent: "t",
      body: { row: row(call, `ctn_${(serial += 1)}`) },
    })),
    clock === undefined ? {} : { now: () => clock.getTime() },
  )[0]!.path;
}

/** The sum over the whole ledger, as the limit read it before. */
function wholeSum(e: StoreEnv, now: Date): number {
  let total = 0;
  for (const record of listContinuityRecords(e.vault, {
    kind: DECISION_MODEL_CALL_KIND,
    since: `${now.toISOString().slice(0, 10)}T00:00:00.000Z`,
  })) {
    const cost = record.payload["cost_usd"];
    if (typeof cost === "number" && Number.isFinite(cost) && cost > 0) total += cost;
  }
  return total;
}

/** What `o2b decision-model check` says was spent on the day of `now`; `null` when it cannot be read. */
async function stated(vault: string, now: Date): Promise<number | null> {
  const report = await buildDecisionModelCheck(
    {
      config: { decision_model_enabled: "true" },
      vault,
      env: {},
      now,
      thresholdsPath: null,
      markSource: null,
      resolveSecret: resolveNamedSecret,
      protectToOwner: restrictToOwner,
    },
    process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
  );
  return report.today_spend_usd;
}

let asked = 0;

/** `now`, later the same day than any question before, so the total this process holds has aged out. */
function aged(now: Date): Date {
  asked += 1;
  return new Date(now.getTime() + asked * TRUSTED_MS);
}

/** Ask as a new process does, with the memory on disk; the answer must be the whole sum. */
async function spend(e: StoreEnv, now: Date = NOON): Promise<number | null> {
  const total = await stated(e.vault, aged(now));
  expect(total).toBe(wholeSum(e, now));
  return total;
}

/** The ledger lines the next question parses. */
async function linesParsed(e: StoreEnv, now: Date = NOON): Promise<number> {
  let lines = 0;
  const real = reader.scanShard;
  const spy = spyOn(reader, "scanShard").mockImplementation((path, options, onRecord) =>
    real(path, options, (record) => {
      lines += 1;
      onRecord(record);
    }),
  );
  try {
    await stated(e.vault, aged(now));
  } finally {
    spy.mockRestore();
  }
  return lines;
}

const at = (time: string, day = "2026-12-10"): string => `${day}T${time}.000Z`;

describe("today's spend from the memory and the tail", () => {
  test("an empty ledger, and a store that does not exist yet, hold no spend", async () => {
    const e = store();
    expect(await spend(e)).toBe(0);
    expect(await spend(e)).toBe(0);
    write(e, [{ at: at("09:00:00"), cost: 0.5 }]);
    expect(await spend(e)).toBe(0.5);
  });

  test("a year of calls is parsed once, and ten new lines alone after it", async () => {
    const e = store();
    for (let month = 1; month <= 12; month += 1) {
      const day = `2026-${String(month).padStart(2, "0")}-05`;
      write(
        e,
        Array.from({ length: 20 }, (_, i) => ({ at: at("10:00:00", day), cost: 0.01 * i })),
        { clock: new Date(`${day}T10:00:00.000Z`) },
      );
    }
    expect(await linesParsed(e)).toBe(240);
    expect(await linesParsed(e)).toBe(0);
    write(
      e,
      Array.from({ length: 10 }, () => ({ at: at("11:00:00"), cost: 0.1 })),
    );
    expect(await linesParsed(e)).toBe(10);
    expect(await spend(e)).toBeCloseTo(1, 10);
    expect(await linesParsed(e)).toBe(0);
  });

  test("midnight: the call after it counts alone", async () => {
    const e = store();
    write(e, [{ at: at("23:59:00", "2026-12-09"), cost: 0.25 }]);
    expect(await spend(e, new Date(at("12:00:00", "2026-12-09")))).toBe(0.25);
    write(e, [{ at: at("00:01:00"), cost: 0.5 }]);
    expect(await spend(e, NOON)).toBe(0.5);
    expect(await spend(e, NOON)).toBe(0.5);
  });

  test("today's record before many of yesterday, and a clock set back by a day", async () => {
    const e = store();
    write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    write(
      e,
      Array.from({ length: 30 }, (_, i) => ({
        at: at(`10:00:${String(i).padStart(2, "0")}`, "2026-12-09"),
        cost: 0.125,
      })),
    );
    expect(await spend(e)).toBe(0.5);
    // Asked for the day before: the memory begins later, so the ledger is read whole.
    const back = new Date(at("12:00:00", "2026-12-09"));
    expect(await spend(e, back)).toBe(30 * 0.125 + 0.5);
    write(e, [{ at: at("12:01:00", "2026-12-09"), cost: 1 }]);
    expect(await spend(e, back)).toBe(30 * 0.125 + 1.5);
    expect(await spend(e)).toBe(0.5);
  });

  test("a record in both partitions counts once", async () => {
    const e = store();
    const shared = write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    const line = readFileSync(shared, "utf8");
    const copy = join(
      partitionDir(e.storeRoot, "private"),
      shared.slice(partitionDir(e.storeRoot, "shared").length),
    );
    mkdirSync(join(copy, ".."), { recursive: true });
    expect(await spend(e)).toBe(0.5);
    writeFileSync(copy, line);
    write(e, [{ at: at("08:01:00"), cost: 0.25 }], { partition: "private" });
    expect(await spend(e)).toBe(0.75);
    expect(await spend(e)).toBe(0.75);
  });

  test("only calls with a cost count, whatever else the ledger holds", async () => {
    const e = store();
    write(e, [
      { at: at("08:00:00") },
      { at: at("08:00:00"), cost: 0 },
      { at: at("08:00:00"), cost: -1 },
      { at: at("08:00:00"), cost: "3" },
      { at: at("08:00:00"), cost: null },
      { at: at("08:00:00"), cost: 5, kind: "recall_telemetry" },
      { at: at("08:00:00", "2026-12-11"), cost: 0.5 },
    ]);
    expect(await spend(e)).toBe(0.5);
    expect(await spend(e)).toBe(0.5);
  });

  test("a row whose body lies in a blob counts while the blob is there", async () => {
    const e = store();
    write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    expect(await spend(e)).toBe(0.5);
    const path = write(e, [{ at: at("08:01:00"), cost: 1, text: "x".repeat(20_000) }]);
    write(e, [{ at: at("08:02:00"), cost: 0.25 }]);
    expect(await spend(e)).toBe(1.75);
    const line = readFileSync(path, "utf8")
      .split("\n")
      .find((l) => l.includes(BLOB_REF_KEY))!;
    const sum = (JSON.parse(line) as { body: Record<string, string> }).body[BLOB_REF_KEY]!;
    const blob = blobPath(partitionDir(e.storeRoot, "shared"), sum);
    copyFileSync(blob, join(e.parent, "blob"));
    rmSync(blob);
    expect(await spend(e)).toBe(0.75);
    copyFileSync(join(e.parent, "blob"), blob);
    expect(await spend(e)).toBe(1.75);
  });

  test("a damaged line is passed over each time, and the lines around it count", async () => {
    const e = store();
    const path = write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    appendFileSync(path, "{damaged}\n");
    write(e, [{ at: at("08:01:00"), cost: 0.25 }]);
    expect(await spend(e)).toBe(0.75);
    expect(await spend(e)).toBe(0.75);
  });

  test("generated ledgers: the sum equals the whole one after every step", async () => {
    let seed = 20_261_210;
    const random = (below: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % below;
    };
    const days = ["2026-11-30", "2026-12-09", "2026-12-10", "2026-12-11"];
    const pad = (n: number): string => String(n).padStart(2, "0");
    for (let ledger = 0; ledger < 4; ledger += 1) {
      const e = store();
      for (let step = 0; step < 12; step += 1) {
        const calls = Array.from({ length: 1 + random(6) }, () => ({
          at: at(`${pad(random(24))}:${pad(random(60))}:${pad(random(60))}`, days[random(4)]!),
          cost: random(1000) / 997,
          ...(random(12) === 0 ? { text: "x".repeat(20_000) } : {}),
        }));
        const day = days[random(4)]!;
        write(e, calls, {
          partition: random(3) === 0 ? "private" : "shared",
          device: random(2) === 0 ? "dev-a" : "dev-b",
          clock: new Date(`${day.slice(0, 8)}01T00:00:00.000Z`),
        });
        await spend(e, new Date(`${days[random(4)]!}T12:00:00.000Z`));
      }
      e.cleanup();
      env = null;
    }
  });
});

describe("a ledger that cannot be read counts as over the limit", () => {
  const ask = (vault: string, provider: FakeDecisionProvider) =>
    runDecision(
      "rerank",
      () => ({
        kind: "ok" as const,
        state: { query: "q" },
        candidateCount: 1,
        context: { included: [0] },
      }),
      () => ({ rel_0: { type: "noul" as const, instructions: "relevant?" } }),
      {
        protectToOwner: restrictToOwner,
        config: { ...activeDecisionConfig({ vault }), dailyCostGateUsd: 100 },
        provider,
        now: () => aged(NOON),
        env: process.env,
        resolveSecret: resolveNamedSecret,
      },
    );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a shard that cannot be opened stops the request, remembered or not",
    async () => {
      const e = store();
      const path = write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
      for (const remembered of [false, true]) {
        if (remembered) expect(await spend(e)).toBe(0.5);
        chmodSync(path, 0o000);
        try {
          expect(await stated(e.vault, aged(NOON))).toBeNull();
          const provider = new FakeDecisionProvider();
          const result = await ask(e.vault, provider);
          expect(result).toMatchObject({ status: "degraded", reason: "cost_gate" });
          expect(provider.requests).toHaveLength(0);
        } finally {
          chmodSync(path, 0o600);
        }
      }
      expect(await spend(e)).toBeCloseTo(0.5, 10);
    },
  );

  test("a shard that was read before and is gone stops the request until it is back", async () => {
    const e = store();
    write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    const path = write(e, [{ at: at("08:01:00"), cost: 99.75 }], { device: "dev-b" });
    expect(await spend(e)).toBe(100.25);
    renameSync(path, join(e.parent, "away"));
    // The second question finds no kept entry of the shard any more.
    for (const _ of [1, 2]) {
      expect(await stated(e.vault, aged(NOON))).toBeNull();
      const provider = new FakeDecisionProvider();
      const result = await ask(e.vault, provider);
      expect(result).toMatchObject({ status: "degraded", reason: "cost_gate" });
      expect(provider.requests).toHaveLength(0);
    }
    renameSync(join(e.parent, "away"), path);
    expect(await spend(e)).toBe(100.25);
  });

  test("a shard of a retired device, or one a compaction replaced, is no gap", async () => {
    const e = store();
    write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    const retired = write(e, [{ at: at("08:01:00"), cost: 1 }], { device: "dev-b" });
    const folded = write(e, [{ at: at("08:02:00"), cost: 0.25 }], { device: "dev-c" });
    expect(await spend(e)).toBe(1.75);
    rmSync(retired);
    retireDevice(openStore({ root: e.storeRoot, device: "dev-a" }), {
      device: "dev-b",
      reason: "sold",
      agent: "o2b",
      vault: null,
    });
    expect(await spend(e)).toBe(0.75);

    const rel = (path: string): string =>
      path.slice(partitionDir(e.storeRoot, "shared").length + 1).replaceAll("\\", "/");
    const into = folded.replace(/\.jsonl$/, ".c1.jsonl");
    copyFileSync(folded, into);
    const compacted = { replaces: [rel(folded)], into: [rel(into)] };
    // In a shard that stays: the one of this month goes.
    appendRecords(openStore({ root: e.storeRoot, device: "dev-a" }), [
      {
        partition: "shared",
        stream: "ledgers",
        ledger: "continuity",
        kind: "compacted",
        agent: "t",
        body: compacted,
      },
    ]);
    expect(await spend(e)).toBe(0.75);
    rmSync(folded);
    expect(await spend(e)).toBe(0.75);
    // The ledger of seen shards knows it by now: nothing is read whole again.
    expect(await linesParsed(e)).toBe(0);
  });

  test("so does the store of a switched machine that cannot be found", async () => {
    const e = store();
    switchDevice(e.storeRoot);
    write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    expect(await spend(e)).toBe(0.5);
    rmSync(e.storeRoot, { recursive: true });
    expect(await stated(e.vault, aged(NOON))).toBeNull();
  });
});

describe("what did not change", () => {
  test("the total is trusted for 60 seconds, then read again", async () => {
    const e = store();
    write(e, [{ at: at("08:00:00"), cost: 0.5 }]);
    expect(await stated(e.vault, NOON)).toBe(0.5);
    write(e, [{ at: at("08:01:00"), cost: 0.25 }]);
    const later = (ms: number): Date => new Date(NOON.getTime() + ms);
    expect(await stated(e.vault, later(TRUSTED_MS - 1))).toBe(0.5);
    expect(await stated(e.vault, later(TRUSTED_MS))).toBe(0.75);
  });

  test("a machine not on the store reads its day files and keeps no memory", async () => {
    const vault = mkdtempSync(join(tmpdir(), "o2b-spend-legacy-"));
    folders.push(vault);
    mkdirSync(join(vault, "Brain"));
    const state = join(vault, "state");
    const saved = process.env["XDG_STATE_HOME"];
    process.env["XDG_STATE_HOME"] = state;
    try {
      appendContinuityRecord(vault, {
        kind: DECISION_MODEL_CALL_KIND,
        createdAt: at("08:00:00"),
        sourceRefs: [],
        payload: { cost_usd: 0.5 },
      });
      expect(await stated(vault, NOON)).toBe(0.5);
      const kept = existsSync(state) ? readdirSync(state, { recursive: true }).map(String) : [];
      expect(kept.filter((name) => name.includes("prefix-yield"))).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env["XDG_STATE_HOME"];
      else process.env["XDG_STATE_HOME"] = saved;
    }
  });
});
