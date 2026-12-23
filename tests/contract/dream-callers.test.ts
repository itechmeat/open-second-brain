/**
 * The callers of the dream module that take a claim, retire a rule or
 * absorb failures for their reader: an operation their assembly left out
 * is refused by its name before the claim, the handlers and the first
 * write, and no line of a failed pass stands in its place. What fails for
 * another reason keeps the answer it had.
 */
import { TRANSITION_IMPORT } from "../helpers/store-migration-operations.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { cmdBrainDream } from "../../src/cli/brain/verbs/dream.ts";
import { cmdBrainReject } from "../../src/cli/brain/verbs/reject.ts";
import { cmdBrainSettings } from "../../src/cli/brain/verbs/settings.ts";
import { cmdBrainSummary } from "../../src/cli/brain/verbs/summary.ts";
import { cmdRun } from "../../src/cli/dream/run.ts";
import * as dreamModule from "../../src/core/dream/dream.ts";
import * as scan from "../../src/core/dream/dream-scan.ts";
import * as operations from "../../src/core/dream/pass-operations.ts";
import { claimDreamOwner } from "../../src/core/dream/owner/owner.ts";
import { assertDreamOwner } from "../../src/core/dream/owner/gate.ts";
import * as forget from "../../src/core/dream/trigger/forget.ts";
import {
  dreamTriggerClaimPath,
  dreamTriggerRecordPath,
} from "../../src/core/dream/trigger/record.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { createSafeguard } from "../../src/core/brain/policy/index.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { openUpkeep, type LaneTaskBuildOptions } from "../../src/core/upkeep/index.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { makeTriggerFixture, type TriggerFixture } from "../core/brain/dream-trigger/fixture.ts";
import { buildLaneTasks } from "../helpers/dream-assembly.ts";
import { testDreamOperations, testDreamStatus } from "../helpers/dream-operations.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  answerTopicOperations,
  testTopicOperations,
  watchClosedQuestions,
} from "../helpers/topic-operations.ts";
import { searchMembers } from "../helpers/search-members.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { laneRunPlaces } from "../helpers/upkeep-ports.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";
import { brainEntries, makeTwoBrains, type TwoBrains } from "../helpers/two-brains.ts";
import { BOARD_FOLD } from "../helpers/board-topics.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../helpers/pulse-operations.ts";

const { BOARD_HOST } = await openInstall().boardHost();

type DreamHostAtStart = LaneTaskBuildOptions["dreamHost"];
const { currentLease, dreamPassHostAtStart, runMaintenance } = await openUpkeep().groups(
  "dreamSteps",
  "lane",
  "laneState",
);

const MISSING_READ = "decisionModelModeFor";
const SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP", "exit"] as const;
const listeners = () => SIGNALS.map((name) => process.listenerCount(name));

let restore: Array<() => void> = [];

afterEach(() => {
  for (const back of restore.splice(0)) back();
});

function without<T extends object>(value: T, member: string): T {
  const copy = { ...value } as Record<string, unknown>;
  delete copy[member];
  return copy as T;
}

/** The composer of the reads an outcome takes, one of them left out. */
function leaveOutDecisionRead(): void {
  const spy = spyOn(operations, "loadDreamStatusOperations").mockResolvedValue({
    ...testDreamStatus,
    decisions: without(testDreamStatus.decisions, MISSING_READ),
  });
  restore.push(() => spy.mockRestore());
}

function silence(): { readonly out: () => string } {
  const lines: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const spy = spyOn(stream, "write").mockImplementation(((chunk: string) => {
      lines.push(String(chunk));
      return true;
    }) as typeof stream.write);
    restore.push(() => spy.mockRestore());
  }
  return { out: () => lines.join("") };
}

describe("a claim is taken only by a run that can record its outcome", () => {
  let f: TriggerFixture;

  beforeEach(() => {
    f = makeTriggerFixture();
    restore.push(f.cleanup);
  });

  const claimPath = () => dreamTriggerClaimPath(f.recordPath);

  test("the worker leaves the claim it was given and installs no handler", async () => {
    const claim = JSON.stringify({ token: "tok1", at: Date.now(), pid: 1 });
    mkdirSync(dirname(claimPath()), { recursive: true });
    writeFileSync(claimPath(), claim);
    const before = listeners();
    leaveOutDecisionRead();
    await expect(cmdRun(["--claim", "tok1", "--config", f.configPath])).rejects.toThrow(
      MISSING_READ,
    );
    expect(readFileSync(claimPath(), "utf8")).toBe(claim);
    expect(listeners()).toEqual(before);
    expect(existsSync(f.recordPath)).toBe(false);
  });

  test("the same pass run by hand, by either command, takes none", async () => {
    leaveOutDecisionRead();
    await expect(cmdRun(["--config", f.configPath])).rejects.toBeInstanceOf(MissingOperationError);
    await expect(cmdBrainDream([])).rejects.toThrow(MISSING_READ);
    expect(existsSync(claimPath())).toBe(false);
    expect(existsSync(f.recordPath)).toBe(false);
  });
});

describe("a pass that lacks an operation writes no question before it is refused", () => {
  let f: ClosedFixture;

  beforeEach(() => {
    const store = process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
    const config = process.env["OPEN_SECOND_BRAIN_CONFIG"];
    const vault = process.env["VAULT_DIR"];
    const device = process.env["O2B_DEVICE_ID"];
    f = closedFixture();
    process.env["O2B_DEVICE_ID"] = "dev-a";
    // The brain lives in the store: its vault holds no tree.
    rmSync(join(f.vault, "Brain"), { recursive: true });
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = f.configPath;
    restore.push(() => {
      f.cleanup();
      for (const [name, value] of Object.entries({
        OPEN_SECOND_BRAIN_STORE_ROOT: store,
        OPEN_SECOND_BRAIN_CONFIG: config,
        VAULT_DIR: vault,
        O2B_DEVICE_ID: device,
      })) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    try {
      assertDreamOwner(f.vault, { live: true, place: testPlace(f.configPath) });
    } catch {
      // The first look notes the claim.
    }
    // Questions wait: a topic and a note that may belong to it.
    f.seedTopic("Shard compaction keeps monthly shard files small");
    f.held("Shard compaction thresholds were tuned today");
  });

  /** The store of the fixture and the claim of a run, by path and content. */
  const state = () => [
    [...treeSnapshot(f.a.root)],
    existsSync(dreamTriggerClaimPath(dreamTriggerRecordPath(f.a.root, processDirsEnv()))),
  ];
  const hostAtStart = () =>
    dreamPassHostAtStart(
      BOARD_HOST,
      boardStoreWith(f.configPath, BOARD_FOLD),
      VIEW_PULSE,
      VIEW_BOARD,
      VIEW_PASS_HOST,
      f.configPath,
      collectBetweenSteps,
      async () => TRANSITION_IMPORT,
    );
  const lane = (dreamHost: DreamHostAtStart = hostAtStart()) =>
    buildLaneTasks({
      dreamHost,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      env: process.env,
      vault: f.vault,
      configPath: f.configPath,
      searchConfig: searchMembers.resolveSearchConfig({
        searchOperations,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault: f.vault,
        configPath: f.configPath,
      }),
      now: new Date(),
      forceCost: false,
      safeguardFor: (operation) => createSafeguard({ operation, timeoutMs: null }),
    })
      .tasks.find((task) => task.name === "dream")!
      .run();
  const tool = async () => {
    const server = new MCPServer(
      { vault: f.vault, configPath: f.configPath },
      { reach: TRANSPORT_REACH.local },
    );
    const request = (id: number, method: string, params: Record<string, unknown>) =>
      server.handleRequest({ jsonrpc: JSONRPC_VERSION, id, method, params });
    await request(1, "initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    const answer = JSON.stringify(
      await request(2, "tools/call", { name: "brain_dream", arguments: {} }),
    );
    // The server answers an error as its response, not as an exception.
    if (answer.includes("requires")) throw new Error(answer);
    return answer;
  };
  const CALLERS: ReadonlyArray<readonly [name: string, run: () => Promise<unknown>]> = [
    ["dream run", () => cmdRun(["--vault", f.vault, "--config", f.configPath])],
    ["brain dream", () => cmdBrainDream(["--vault", f.vault])],
    ["the dream task of the lane", () => lane()],
    ["brain_dream", tool],
  ];

  /** A member the pass takes and one its topic step takes, each left out of what is loaded. */
  const LEFT_OUT: ReadonlyArray<
    readonly [member: string, leaveOut: () => { mockRestore(): void }]
  > = [
    [
      "moveToRetired",
      () =>
        spyOn(operations, "loadDreamOperations").mockResolvedValue(
          without(testDreamOperations, "moveToRetired"),
        ),
    ],
    [
      // Asked by the plan alone, never by the questions.
      "markAppliedByPlanning",
      () => answerTopicOperations(without(testTopicOperations, "markAppliedByPlanning")),
    ],
  ];

  for (const [name, run] of CALLERS) {
    for (const [member, leaveOut] of LEFT_OUT) {
      test(`${name} without ${member}: the store, the queue and the claim are as they were`, async () => {
        silence();
        const front = watchClosedQuestions();
        restore.push(() => front.mockRestore());
        const spy = leaveOut();
        restore.push(() => spy.mockRestore());
        const before = state();
        await expect(run()).rejects.toThrow(member);
        expect(state()).toEqual(before);
        expect(f.items()).toEqual([]);
        // The model and the launched agent are asked only from there.
        expect(front).not.toHaveBeenCalled();
        // With every operation the same run writes the questions that wait.
        spy.mockRestore();
        await run();
        expect(f.items().length).toBeGreaterThan(0);
      });
    }
  }

  test("the lane checks the host of its caller there too", async () => {
    const host = hostAtStart();
    const checked: DreamHostAtStart["checked"] = async (topics) =>
      without(await host.checked(topics), "openReceiptBatch");
    const before = state();
    await expect(lane({ ...host, checked })).rejects.toThrow("openReceiptBatch");
    expect(state()).toEqual(before);
  });
});

describe("on a brain with a vault", () => {
  let brains: TwoBrains;

  beforeEach(() => {
    brains = makeTwoBrains();
    restore.push(brains.cleanup);
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = brains.given.configPath;
  });

  test("the lane gives its lease back and names the operation, not a failed task", async () => {
    const { vault, configPath, store } = brains.given;
    claimDreamOwner(openStore({ root: store, device: "dev-a" }), "tester", {
      writer: "o2b",
      authority: "human",
    });
    try {
      assertDreamOwner(vault, { live: true, place: testPlace(configPath) });
    } catch {
      // The first look notes the claim.
    }
    const now = new Date();
    const lane = () =>
      runMaintenance(
        vault,
        {
          ...laneRunPlaces(),
          holder: "tester",
          now,
          force: true,
          tasks: buildLaneTasks({
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            protectToOwner: restrictToOwner,
            env: process.env,
            vault,
            configPath,
            searchConfig: searchMembers.resolveSearchConfig({
              searchOperations,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              vault,
              configPath,
            }),
            now,
            forceCost: false,
            safeguardFor: (operation) => createSafeguard({ operation, timeoutMs: null }),
          }).tasks.filter((task) => task.name === "dream"),
        },
        configPath,
      );
    leaveOutDecisionRead();
    await expect(lane()).rejects.toThrow(MISSING_READ);
    for (const back of restore.splice(1)) back();
    // Asked of the lease itself: the same holder may take one that was never given back.
    expect(currentLease(vault, { now })).toBeNull();
    // An ordinary failure is still a row of the lane.
    const spy = spyOn(dreamModule, "dream").mockImplementation(() => {
      throw new Error("the pass broke");
    });
    restore.push(() => spy.mockRestore());
    const row = (await lane()).tasks[0]!;
    expect(row).toMatchObject({ name: "dream", ok: false });
    expect(row.error).toContain("the pass broke");
  });

  test("the summary shows no line of a failed pass, and keeps it for another failure", async () => {
    const member = Object.keys(testDreamOperations)[0]!;
    const spy = spyOn(operations, "loadDreamOperations").mockResolvedValue(
      without(testDreamOperations, member),
    );
    restore.push(() => spy.mockRestore());
    const { out } = silence();
    await expect(cmdBrainSummary(["--json"])).rejects.toThrow(member);
    expect(out()).toBe("");
    spy.mockRestore();
    const broken = spyOn(dreamModule, "dream").mockImplementation(() => {
      throw new Error("the pass broke");
    });
    restore.push(() => broken.mockRestore());
    expect(await cmdBrainSummary(["--json"])).toBe(0);
    expect(out()).toContain('"dream_error": "the pass broke"');
  });

  test("a rejection asks for the operations of its scan before it retires the rule", async () => {
    const { vault, configPath } = brains.given;
    const rules = await openRules().preferences();
    rules.writePreference(
      vault,
      {
        slug: "kept",
        topic: "kept",
        principle: "Keep this rule",
        created_at: "2026-06-01T00:00:00Z",
        confirmed_at: "2026-06-02T00:00:00Z",
        unconfirmed_until: "2026-06-15T00:00:00Z",
        status: "confirmed",
        evidenced_by: [],
        applied_count: 0,
        violated_count: 0,
        last_evidence_at: null,
        confidence: "low",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath },
    );
    writeFileSync(
      configPath,
      `${readFileSync(configPath, "utf8")}near_duplicate_retire_siblings_enabled: "true"\n`,
    );
    const spy = spyOn(scan, "requireDreamScanOperations").mockImplementation(() => {
      throw new MissingOperationError("brain reject requires storeMemoryPages");
    });
    restore.push(() => spy.mockRestore());
    silence();
    const before = brainEntries(brains.given);
    await expect(cmdBrainReject(["--id", "pref-kept", "--reason", "x"])).rejects.toThrow(
      "storeMemoryPages",
    );
    expect(brainEntries(brains.given)).toEqual(before);
  });

  test("a write of dream.auto clears the owner check under every form of its name, no other does", async () => {
    const cleared: string[] = [];
    const spy = spyOn(forget, "forgetDreamOwnerCheck").mockImplementation((place) => {
      cleared.push(place.configPath);
    });
    restore.push(() => spy.mockRestore());
    silence();
    const forms = ["dream.auto", "brain.dream.auto", "  dream.auto  ", " brain.dream.auto "];
    for (const name of forms) {
      expect(await cmdBrainSettings(["set", name, "false"])).toBe(0);
      expect(await cmdBrainSettings(["unset", name])).toBe(0);
    }
    expect(cleared).toEqual(Array(forms.length * 2).fill(brains.given.configPath));
    expect(await cmdBrainSettings(["set", "primary_agent", '"tester"'])).toBe(0);
    expect(cleared).toHaveLength(forms.length * 2);
  });
});
