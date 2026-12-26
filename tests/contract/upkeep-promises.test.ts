/**
 * The seven promises of the contract page `docs/modules/core/upkeep.md`,
 * one part each, through the door of `core/upkeep` and the ports its
 * callers fill. The independence of two vaults in one process has a file of
 * its own, `upkeep-two-vaults.test.ts`, the refusals by name a table,
 * `tests/core/brain/upkeep-missing-operation.test.ts`, and the single
 * recovery of a failed delivery `tests/core/brain/dead-letter-recovery.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { resetFreezeMarkerCache, VaultFrozenError } from "../../src/core/store/freeze-gate.ts";
import { appendContinuityRecord } from "../../src/core/audit/continuity/store.ts";
import { PAYLOAD_GC_GRACE_MS, PayloadRegistry } from "../../src/core/brain/payload-registry.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import {
  holdMigrationGate,
  MigrationInProgressError,
  releaseMigrationGate,
} from "../../src/core/migration-gate.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { readLaneText, writeLanePage } from "../../src/core/store/lane-pages.ts";
import { payloadPath } from "../../src/core/state/machine-state-paths.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { buildLaneTasks } from "../helpers/dream-assembly.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  hygieneGate,
  recompileOperations,
  hygieneScanPort,
  laneRunPlaces,
  laneTaskPorts,
  payloadPort,
  settingsPort,
} from "../helpers/upkeep-ports.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

const upkeep = await openUpkeep().groups(
  "admission",
  "hygieneApply",
  "hygieneScan",
  "lane",
  "laneState",
  "payloadReach",
  "payloads",
);
const { appendClaimEvent } = await openClaims().groups("ledger");
const NOW = new Date("2026-06-10T12:00:00Z");
/** How long the lane holds its lease without a renewal; written out, so a change of the time shows here. */
const LEASE_TTL_MS = 30 * 60_000;
const platformDirsEnv = processDirsEnv();
const resolveDeviceId = () => "dev-a";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-upkeep-promises-", { partitions: [], dualWrite: false });
  resetFreezeMarkerCache();
});
afterEach(() => {
  env.cleanup();
  resetFreezeMarkerCache();
});

function duplicatePair(): void {
  for (const [slug, tail] of [
    ["dup-a", ""],
    ["dup-b", " base"],
  ]) {
    writeFileSync(
      join(env.vault, "Brain", "preferences", `pref-${slug}.md`),
      [
        "---",
        "kind: brain-preference",
        `id: pref-${slug}`,
        "tags: [brain, brain/preference]",
        "topic: same-topic",
        "_status: confirmed",
        `principle: collect metrics before optimizing the code${tail}`,
        "created_at: 2026-01-01T00:00:00Z",
        "unconfirmed_until: 2026-01-15T00:00:00Z",
        "---",
        "",
      ].join("\n"),
    );
  }
}

function contestedClaims(): void {
  for (const [agent, value, day] of [
    ["agent-a", "Berlin", "01"],
    ["agent-b", "Lisbon", "05"],
  ] as const) {
    appendClaimEvent(
      env.vault,
      {
        ts: `2026-06-${day}T10:00:00Z`,
        agent,
        entity: "Acme Corp",
        aspect: "headquarters",
        value,
        source: `[[note-${agent}]]`,
      },
      { resolveDeviceId },
    );
  }
}

const scan = () =>
  upkeep.runHygieneScan(env.vault, {
    operations: hygieneScanPort,
    now: NOW,
    configPath: env.configPath,
  });

const apply = (
  plan: ReturnType<typeof upkeep.buildHygienePlan>,
  over: { dryRun?: boolean; snapshotGate?: ReturnType<typeof hygieneGate> } = {},
) =>
  upkeep.applyHygienePlan(env.vault, plan, {
    snapshotGate: hygieneGate(env.configPath),
    ...recompileOperations,
    policy: testRulePolicy,
    platformDirsEnv,
    resolveDeviceId,
    agent: "tester",
    now: NOW,
    configPath: env.configPath,
    ...over,
  });

interface LaneRun {
  readonly tasks?: Parameters<typeof upkeep.runMaintenance>[1]["tasks"];
  readonly holder?: string;
  readonly force?: boolean;
  readonly now?: Date;
}

const runLane = ({ tasks = [], holder = "lane-a", force = true, now = NOW }: LaneRun) =>
  upkeep.runMaintenance(
    env.vault,
    { ...laneRunPlaces(), now, holder, tasks, force },
    env.configPath,
  );

describe("promise 1: a scan is read-only and repeatable, and a plan routes nothing only a person may decide", () => {
  test("two scans give the same findings and change nothing; a review finding is excluded by name", () => {
    duplicatePair();
    contestedClaims();
    const before = treeSnapshot(env.vault);
    const first = scan();
    expect(scan()).toEqual(first);
    expect(treeSnapshot(env.vault)).toEqual(before);
    const review = first.findings.filter((f) => f.detector === "conflicts").map((f) => f.id);
    expect(review).toHaveLength(1);
    const plan = upkeep.buildHygienePlan(first, { ids: [...review, "nope:000000000000"] });
    expect([plan.selected, plan.excluded_review, plan.unknown_ids]).toEqual([
      [],
      review,
      ["nope:000000000000"],
    ]);
  });
});

describe("promise 2: an apply runs exactly the planned actions", () => {
  test("a dry run writes nothing, and the apply does what was planned and no more", async () => {
    duplicatePair();
    contestedClaims();
    const report = scan();
    const merges = report.findings.filter((f) => f.detector === "dedup").map((f) => f.id);
    const plan = upkeep.buildHygienePlan(report, { ids: merges });
    const before = treeSnapshot(env.vault);

    const preview = await apply(plan, { dryRun: true });
    expect(preview.planned.map((p) => p.action)).toEqual(["merge"]);
    expect(treeSnapshot(env.vault)).toEqual(before);

    const retired = join(env.vault, "Brain", "preferences", "pref-dup-b.md");
    const result = await apply(plan);
    expect(result.errors).toEqual([]);
    expect(result.applied.map((a) => a.finding_id)).toEqual(merges);
    expect(existsSync(retired)).toBe(false);
    // The finding that was not named stays as it was.
    expect(scan().findings.map((f) => f.detector)).toContain("conflicts");
  });

  test("a page an action takes away is kept whole in the archive, on a machine of the store too", async () => {
    env.cleanup();
    env = makeStoreEnv("o2b-upkeep-promises-store-", { legacyTree: false });
    const page = join(env.vault, "Brain", "handoffs", "2026-01-01-s1.md");
    writeLanePage(env.vault, page, { session_id: "s1" }, "Handoff.\n", { overwrite: true });
    const text = readLaneText(env.vault, page);
    expect(text).toContain("Handoff.");
    const finding = {
      id: "freshness:000000000001",
      detector: "freshness",
      severity: "warning",
      title: "a page a person chose to archive",
      targets: [page],
      proposed_action: "archive",
      evidence: {},
    } as const;
    const plan = { selected: [finding], excluded_review: [], unknown_ids: [] };
    const [archived] = (await apply(plan)).applied;
    expect(archived!.finding_id).toBe(finding.id);
    expect(readLaneText(env.vault, page)).toBeNull();
    expect(readFileSync(archived!.detail.replace("archived to ", ""), "utf8")).toBe(text!);
  });
});

describe("promise 3: one lane runs per vault", () => {
  test("force never passes the lease, and an expired lease is taken over", async () => {
    let ran = 0;
    const count = {
      name: "bridges",
      run: async () => {
        ran += 1;
      },
    } as const;
    let inner: Awaited<ReturnType<typeof runLane>> | undefined;
    const outer = await runLane({
      tasks: [
        {
          name: "clusters",
          run: async () => {
            inner = await runLane({ holder: "lane-b", tasks: [count] });
          },
        },
      ],
    });
    expect([outer.verdict, inner?.tasks, ran]).toEqual(["run", [], 0]);
    expect(inner?.verdict).toStartWith("skipped");
    // The holder still has the lease when its time runs out.
    let takeover: Awaited<ReturnType<typeof runLane>> | undefined;
    const later = new Date(NOW.getTime() + LEASE_TTL_MS + 60_000);
    await runLane({
      tasks: [
        {
          name: "clusters",
          run: async () => {
            takeover = await runLane({ holder: "lane-b", tasks: [count], now: later });
          },
        },
      ],
    });
    expect([takeover?.verdict, ran]).toEqual(["run", 1]);
    expect(upkeep.currentLease(env.vault, { now: NOW })).toBeNull();
  });

  test("a migration gives no lease, and a frozen vault gets no write of a plan", async () => {
    let ran = 0;
    holdMigrationGate(env.vault, "migrate-now");
    try {
      const refused = await runLane({
        tasks: [
          {
            name: "bridges",
            run: async () => {
              ran += 1;
            },
          },
        ],
      }).then(
        (r) => r.verdict,
        (err: unknown) => err,
      );
      expect(refused).toBeInstanceOf(MigrationInProgressError);
      expect(ran).toBe(0);
    } finally {
      releaseMigrationGate(env.vault, "migrate-now");
    }
    duplicatePair();
    const plan = upkeep.buildHygienePlan(scan());
    const freeze = await openPolicy({
      vault: env.vault,
      configPath: env.configPath,
      deviceProvider: resolveDeviceId,
    }).freeze();
    freeze.freezeVault({ agent: "@operator", reason: "move" });
    await expect(apply(plan)).rejects.toThrow(VaultFrozenError);
  });
});

describe("promise 4: a capacity decision rests on a fresh measurement", () => {
  const admit = () =>
    upkeep.evaluateIngestAdmission(
      env.vault,
      env.configPath,
      { ...settingsPort, platformDirsEnv },
      { now: NOW },
    );

  test("what was written since the last decision counts, and an unreadable block refuses", async () => {
    const yaml = join(env.vault, "Brain", "_brain.yaml");
    const plain = readFileSync(yaml, "utf8");
    appendFileSync(yaml, "\nstorage:\n  cap_bytes: 4000000\n");
    expect(admit().decision?.tier).not.toBe("critical");
    writeFileSync(join(env.vault, "Brain", "large.md"), "x".repeat(4_000_000));
    expect(admit().decision?.tier).toBe("critical");
    const lane = await runLane({
      force: false,
      tasks: [
        {
          name: "bridges",
          run: async () => {
            throw new Error("heavy work was started");
          },
        },
      ],
    });
    expect([lane.verdict, lane.tasks]).toEqual(["skipped:capacity", []]);
    writeFileSync(yaml, `${plain}\nstorage:\n  cap_bytes: large\n`);
    const refused = admit();
    expect(refused.decision).toBeNull();
    expect(refused.configRefusal).toContain("cap_bytes");
  });
});

describe("promise 5: nothing referenced is collected, and what could not be read is not absent", () => {
  function storedPayload(): { ref: string; file: string } {
    const ref = new PayloadRegistry({
      vault: env.vault,
      maxInlineChars: 10,
      declared: undefined,
    }).externalizeOversized(`text ${"QkNE".repeat(300)}`).payloads[0]!.ref;
    const file = payloadPath(env.vault, ref.slice("osb-payload://".length));
    const old = new Date(Date.now() - PAYLOAD_GC_GRACE_MS - 60_000);
    utimesSync(file, old, old);
    return { ref, file };
  }
  const collect = () =>
    upkeep.collectPayloadGarbage(env.vault, {
      operations: payloadPort,
      apply: true,
      configPath: env.configPath,
    });

  test("a page keeps its payload, an unread place keeps all, and only then an orphan goes", () => {
    const { ref, file } = storedPayload();
    const page = join(env.vault, "page.md");
    writeFileSync(page, `# Page\n\n[payload: ${ref} chars=5]\n`);
    expect([collect().removed, existsSync(file)]).toEqual([[], true]);
    rmSync(page);
    // A link that leads nowhere is a place whose references nobody knows.
    symlinkSync(join(env.parent, "gone"), join(env.vault, "Away"));
    const kept = collect();
    expect([kept.removed, kept.unread.map((gap) => gap.path)]).toEqual([[], ["Away"]]);
    expect(existsSync(file)).toBe(true);
    rmSync(join(env.vault, "Away"));
    expect(collect().removed).toHaveLength(1);
    expect(existsSync(file)).toBe(false);
    // Behind a recovery point, the only one: a collection that removes nothing takes none.
    const taken = readdirSync(join(env.vault, "Brain", ".snapshots"));
    expect(taken.filter((name) => !name.endsWith(".json"))).toHaveLength(1);
  });
});

describe("promise 6: private text stays out below local reach, and a command gets no credential", () => {
  test("a payload is readable remotely only through a turn that is not private", () => {
    const ref = new PayloadRegistry({
      vault: env.vault,
      maxInlineChars: 10,
      declared: undefined,
    }).externalizeOversized(`text ${"QkNE".repeat(300)}`).payloads[0]!.ref;
    const readable = () =>
      upkeep.isPayloadRemotelyReadable(env.vault, ref.slice("osb-payload://".length));
    const turn = (id: string, isPrivate: boolean) =>
      appendContinuityRecord(env.vault, {
        kind: "session_turn",
        createdAt: "2026-06-01T10:00:00.000Z",
        ...(isPrivate ? { private: true } : {}),
        payload: { session_id: "s1", turn_id: id, text: `[payload: ${ref} chars=5]` },
      });
    expect(readable()).toBe(false);
    turn("t1", true);
    expect(readable()).toBe(false);
    turn("t2", false);
    expect(readable()).toBe(true);
  });

  test("a configured command runs without the credentials of the process", async () => {
    const seen = join(env.parent, "seen.json");
    const script = join(env.parent, "command.ts");
    writeFileSync(
      script,
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(seen)}, JSON.stringify([process.env.EXAMPLE_API_KEY ?? null, process.env.O2B_EXAMPLE_PLAIN ?? null]));
`,
    );
    appendFileSync(
      env.configPath,
      `maintenance_custom_tasks: true\nmaintenance_custom_look: '"${process.execPath}" "${script}"'\n`,
    );
    process.env["EXAMPLE_API_KEY"] = fakeCredential("example-", "key");
    process.env["O2B_EXAMPLE_PLAIN"] = "plain";
    try {
      const { specs } = upkeep.resolveCustomTasks(
        env.configPath,
        laneTaskPorts(env.configPath).customTaskSettings,
      );
      expect(specs.map((s) => s.name)).toEqual(["look"]);
      mkdirSync(join(env.parent, "home"), { recursive: true });
      const { tasks } = buildLaneTasks({
        vault: env.vault,
        configPath: env.configPath,
        now: NOW,
        env: process.env,
        forceCost: false,
        platformDirsEnv,
        protectToOwner: restrictToOwner,
        policy: testRulePolicy,
        searchConfig: {} as never,
        safeguardFor: () => {
          throw new Error("a built-in task was started");
        },
      });
      const lane = await runLane({ tasks: tasks.filter((t) => t.name.startsWith("custom:")) });
      expect(lane.tasks.map((t) => [t.name, t.ok])).toEqual([["custom:look", true]]);
      expect(JSON.parse(readFileSync(seen, "utf8"))).toEqual([null, "plain"]);
    } finally {
      delete process.env["EXAMPLE_API_KEY"];
      delete process.env["O2B_EXAMPLE_PLAIN"];
    }
  });
});

describe("promise 7: values and operations come from the caller", () => {
  test("a scan without one reader is refused by name and leaves no trace", () => {
    const { readRuleSubjects: _gone, ...rest } = hygieneScanPort;
    const before = treeSnapshot(env.parent);
    const run = () =>
      upkeep.runHygieneScan(env.vault, {
        operations: rest as never,
        now: NOW,
        configPath: env.configPath,
      });
    expect(run).toThrow(MissingOperationError);
    expect(run).toThrow("runHygieneScan requires the policy operation readRuleSubjects");
    expect(treeSnapshot(env.parent)).toEqual(before);
  });
});
