/**
 * What the dream module is told of the machine it runs on: every entry
 * refuses an absent record or an absent member of it by name before its
 * first read or write, and a claim's holder is judged by the process
 * record the caller hands over (a live, a stopped and a reused number).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { checkDreamAgent } from "../../src/core/dream/queue/agent-check.ts";
import { agentOperations, runAgentExecutor } from "../../src/core/dream/queue/agent-executor.ts";
import { runDecisionExecutor } from "../../src/core/dream/queue/decision-executor.ts";
import { dreamQueueOn } from "../../src/core/dream/queue/queue.ts";
import {
  dreamAgentReady,
  dreamAgentStatus,
  executorFor,
  queueStatus,
  waitingByOperation,
} from "../../src/core/dream/queue/status-view.ts";
import { claimDreamOwnerOnCreate } from "../../src/core/dream/owner/create.ts";
import {
  assertDreamOwner,
  maintainDreamOwner,
  openDreamOwnerStore,
} from "../../src/core/dream/owner/gate.ts";
import { configuredAgentName, dreamOwnerStatus } from "../../src/core/dream/owner/status.ts";
import type {
  DreamAgentHost,
  DreamDecisionReads,
  DreamPlace,
  DreamProcess,
} from "../../src/core/dream/place.ts";
import { replayStatus } from "../../src/core/dream/replay/status-view.ts";
import { dreamDayLook } from "../../src/core/dream/trigger/check.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import { runDueDreamDay } from "../../src/core/dream/trigger/due.ts";
import { DREAM_TRIGGER_CLAIM_GRACE_MS } from "../../src/core/dream/trigger/constants.ts";
import { forgetDreamOwnerCheck } from "../../src/core/dream/trigger/forget.ts";
import {
  DreamRunClaimHeldError,
  holdDreamRunClaim,
  recordDreamOutcome,
} from "../../src/core/dream/trigger/outcome.ts";
import { dreamDayStatus } from "../../src/core/dream/trigger/status.ts";
import {
  configuredTriggerStoreRoot,
  dreamTriggerClaimPath,
  dreamTriggerLocation,
  dreamTriggerRecordPath,
} from "../../src/core/dream/trigger/record.ts";
import { discoverConfig } from "../../src/core/config.ts";
import { hostDetachedLauncher } from "../../src/core/maintenance/detached-launcher.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { openDreamExecutor } from "../../src/mcp/dream-executor.ts";
import { testTopicOperations } from "../helpers/topic-operations.ts";
import { prepareClosedQuestions } from "../../src/core/topics/decide-auto.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { RUNNING_PROCESS } from "../../src/core/runtime/process-alive.ts";
import { AGENT_PROGRAMS } from "../../src/core/runtime/run-program.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { brainEntries, makeTwoBrains, type TwoBrains } from "../helpers/two-brains.ts";
import { testDreamStatus, testDreamOperations } from "../helpers/dream-operations.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let brains: TwoBrains;

beforeEach(() => {
  brains = makeTwoBrains();
});

afterEach(() => {
  brains.cleanup();
});

const own = () => ({ protectToOwner: restrictToOwner, platformDirsEnv: processDirsEnv() });
const store = () => openStore({ root: brains.given.store, device: "dev-a" });
const queue = () =>
  dreamQueueOn(store(), {
    place: testPlace(brains.given.configPath),
    vault: brains.given.vault,
    writer: "tester",
    preferencePageProse: testDreamOperations.preferencePageProse,
  });
const OWNER = { device: "dev-a", agent: "tester" } as Parameters<typeof runAgentExecutor>[1];
const COMMAND = { program: "none", args: [], label: "none" } as unknown as Parameters<
  typeof checkDreamAgent
>[0];

/** What one entry is handed: complete, or with one member left out. */
interface Handed {
  readonly place: DreamPlace;
  readonly process: DreamProcess;
  readonly agentHost: DreamAgentHost;
}

const complete = (): Handed => ({
  place: testPlace(brains.given.configPath),
  process: RUNNING_PROCESS,
  agentHost: AGENT_PROGRAMS,
});

type Entry = (handed: Handed) => unknown;

const TAKES_PLACE: Readonly<Record<string, Entry>> = {
  openDreamOwnerStore: (h) => openDreamOwnerStore(brains.given.vault, h.place),
  assertDreamOwner: (h) => assertDreamOwner(brains.given.vault, { live: true, place: h.place }),
  maintainDreamOwner: (h) => maintainDreamOwner(brains.given.vault, h.place),
  claimDreamOwnerOnCreate: (h) => claimDreamOwnerOnCreate(brains.given.store, h.place),
  dreamOwnerStatus: (h) =>
    dreamOwnerStatus(
      brains.given.vault,
      { look: true, settings: testDreamStatus.settings },
      h.place,
    ),
  configuredAgentName: (h) => configuredAgentName(h.place),
  replayStatus: (h) => replayStatus(brains.given.vault, { place: h.place }),
  queueStatus: (h) =>
    queueStatus(brains.given.vault, {
      decisions: testDreamStatus.decisions,
      place: h.place,
      ...own(),
    }),
  dreamQueueOn: (h) =>
    dreamQueueOn(store(), { place: h.place, vault: brains.given.vault, writer: "tester" }),
  dreamDayStatus: (h) =>
    dreamDayStatus(brains.given.vault, h.place, { settings: testDreamStatus.settings }),
  dreamAgentReady: (h) => dreamAgentReady(h.place, process.env),
  executorFor: (h) =>
    executorFor("topic-route", { decisions: testDreamStatus.decisions, place: h.place, ...own() }),
  dreamAgentStatus: (h) => dreamAgentStatus(h.place),
  runDecisionExecutor: (h) =>
    runDecisionExecutor(queue(), { place: h.place, until: Number.POSITIVE_INFINITY, ...own() }),
  runAgentExecutor: (h) =>
    runAgentExecutor(queue(), OWNER, {
      place: h.place,
      agentHost: h.agentHost,
      o2bCommand: () => ["o2b"],
      ...own(),
    }),
  checkDreamAgent: (h) =>
    checkDreamAgent(COMMAND, {
      place: h.place,
      agentHost: h.agentHost,
      o2bCommand: () => ["o2b"],
      protectToOwner: restrictToOwner,
    }),
  holdDreamRunClaim: (h) => holdDreamRunClaim(h.place, h.process, process.env),
  recordDreamOutcome: (h) =>
    recordDreamOutcome(brains.given.vault, {
      decisions: testDreamStatus.decisions,
      place: h.place,
      by: "cli",
      startedAt: new Date("2026-05-14T20:00:00Z"),
      result: { returned: true },
      ...own(),
    }),
};

/** Entries that resolve the trigger's record only, so they ask for less of the record. */
const TAKES_TRIGGER_PLACE: Readonly<Record<string, Entry>> = {
  configuredTriggerStoreRoot: (h) =>
    configuredTriggerStoreRoot(discoverConfig(brains.given.configPath), h.place),
  dreamTriggerLocation: (h) =>
    dreamTriggerLocation(discoverConfig(brains.given.configPath), h.place),
  forgetDreamOwnerCheck: (h) => forgetDreamOwnerCheck(h.place),
  dreamDayLook: (h) =>
    dreamDayLook(discoverConfig(brains.given.configPath), {
      place: h.place,
      process: h.process,
      launcher: hostDetachedLauncher(),
    }),
};

async function refusal(entry: Entry, handed: Handed): Promise<unknown> {
  try {
    await entry(handed);
  } catch (error) {
    return error;
  }
  return null;
}

async function expectRefused(entry: Entry, handed: Handed, member: string): Promise<void> {
  const before = brainEntries(brains.given);
  const error = await refusal(entry, handed);
  expect(error).toBeInstanceOf(MissingOperationError);
  expect((error as Error).message).toContain(member);
  expect(brainEntries(brains.given)).toEqual(before);
}

const without = <T extends object>(value: T, member: keyof T): T => {
  const { [member]: _left, ...rest } = value;
  return rest as T;
};

const PLACE_MEMBERS = Object.keys(testPlace("/none")) as Array<keyof DreamPlace>;

describe("an absent part of the machine record is refused by name before the first read or write", () => {
  test.each(Object.entries(TAKES_PLACE))(
    "%s, each member and the whole record",
    async (_, entry) => {
      for (const member of PLACE_MEMBERS) {
        const handed = complete();
        await expectRefused(entry, { ...handed, place: without(handed.place, member) }, member);
      }
      const handed = { ...complete(), place: undefined as unknown as DreamPlace };
      expect(await refusal(entry, handed)).toBeInstanceOf(MissingOperationError);
    },
  );

  test.each(Object.entries(TAKES_TRIGGER_PLACE))(
    "%s, what the record's place needs",
    async (_, entry) => {
      for (const member of ["dirs", "vault", "machineVault"] as const) {
        const handed = complete();
        await expectRefused(entry, { ...handed, place: without(handed.place, member) }, member);
      }
    },
  );

  test.each(["holdDreamRunClaim", "dreamDayLook"])("%s, the process record", async (name) => {
    const entry = (TAKES_PLACE[name] ?? TAKES_TRIGGER_PLACE[name])!;
    for (const member of ["pid", "processAlive"] as const) {
      const handed = complete();
      await expectRefused(entry, { ...handed, process: without(handed.process, member) }, member);
    }
  });

  test("both steps of the day check, the launcher and the line writer", async () => {
    const config = discoverConfig(brains.given.configPath);
    const input = (h: Handed) => ({
      place: h.place,
      process: h.process,
      launcher: hostDetachedLauncher(),
    });
    const workerLog = await openStoreMigration().workerLog();
    const due = (h: Handed, over: object = {}, log = workerLog) =>
      runDueDreamDay(
        {
          ...input(h),
          config,
          storeRoot: brains.given.store,
          recordPath: `${brains.given.store}/none.json`,
          now: Date.now,
          env: process.env,
          notes: false,
          ...over,
        },
        log,
      );
    for (const member of ["command", "spawn"] as const) {
      const launcher = without(hostDetachedLauncher(), member);
      await expectRefused((h) => dreamDayLook(null, { ...input(h), launcher }), complete(), member);
      await expectRefused((h) => due(h, { launcher }), complete(), member);
    }
    for (const member of ["beginWorkerLogAttempt", "workerLogAttemptHeader"] as const) {
      await expectRefused((h) => due(h, {}, without(workerLog, member)), complete(), member);
    }
    for (const member of ["writeWarning", "dirs", "vault", "machineVault"] as const) {
      const handed = complete();
      const lacking = { ...handed, place: without(handed.place, member) };
      await expectRefused((h) => dreamDayLook(null, input(h)), lacking, member);
      await expectRefused((h) => due(h), lacking, member);
    }
    const handed = complete();
    const lacking = { ...handed, process: without(handed.process, "processAlive") };
    await expectRefused((h) => due(h), lacking, "processAlive");
  });

  test("the forgotten owner check, the configuration it is keyed by", async () => {
    const handed = complete();
    await expectRefused(
      (h) => forgetDreamOwnerCheck(h.place),
      { ...handed, place: without(handed.place, "config") },
      "config",
    );
  });

  test.each(["runAgentExecutor", "checkDreamAgent"])("%s, the agent's host", async (name) => {
    for (const member of ["findProgram", "programVersion", "runProgram"] as const) {
      const handed = complete();
      const lacking = { ...handed, agentHost: without(handed.agentHost, member) };
      await expectRefused(TAKES_PLACE[name]!, lacking, member);
    }
  });
});

type Reads = DreamDecisionReads;

const DECISION_READS: ReadonlyArray<keyof Reads> = [
  "decisionModelModeFor",
  "decisionThresholdsPathFor",
  "mayShareRecord",
  "resolveDecisionModelConfig",
];

/** What reports the queue or decides who may answer takes the reads of the decision model. */
const TAKES_DECISIONS: Readonly<Record<string, (decisions: Reads) => unknown>> = {
  queueStatus: (decisions) =>
    queueStatus(brains.given.vault, { decisions, place: complete().place, ...own() }),
  waitingByOperation: (decisions) =>
    waitingByOperation(
      queueStatus(brains.given.vault, {
        decisions: testDreamStatus.decisions,
        place: complete().place,
        ...own(),
      }),
      { decisions, place: complete().place, ...own() },
    ),
  executorFor: (decisions) =>
    executorFor("topic-route", { decisions, place: complete().place, ...own() }),
  recordDreamOutcome: (decisions) =>
    recordDreamOutcome(brains.given.vault, {
      decisions,
      place: complete().place,
      by: "cli",
      startedAt: new Date("2026-05-14T20:00:00Z"),
      result: { returned: true },
      ...own(),
    }),
};

describe("an absent read of the decision model or the settings is refused by name", () => {
  test.each(Object.entries(TAKES_DECISIONS))("%s", async (_, entry) => {
    for (const member of DECISION_READS) {
      const lacking = without(testDreamStatus.decisions, member);
      await expectRefused(() => entry(lacking), complete(), member);
    }
  });

  test("the state of the owner and of the day, the settings", async () => {
    const settings = without(testDreamStatus.settings, "loadBrainConfig");
    const { vault } = brains.given;
    for (const entry of [
      (h: Handed) => dreamOwnerStatus(vault, { look: true, settings }, h.place),
      (h: Handed) => dreamDayStatus(vault, h.place, { settings }),
    ]) {
      await expectRefused(entry, complete(), "loadBrainConfig");
    }
  });
});

describe("an absent reader of a rule's prose is refused by name", () => {
  const bare = () =>
    dreamQueueOn(store(), {
      place: testPlace(brains.given.configPath),
      vault: brains.given.vault,
      writer: "tester",
    });

  test("the agent executor, before it looks at its command", async () => {
    await expectRefused(
      (h) =>
        runAgentExecutor(bare(), OWNER, {
          place: h.place,
          agentHost: h.agentHost,
          o2bCommand: () => ["o2b"],
          ...own(),
        }),
      complete(),
      "preferencePageProse",
    );
  });

  test("the server of an agent's session, before it reads its run", async () => {
    await expectRefused(
      () =>
        openDreamExecutor({
          env: {},
          configPath: brains.given.configPath,
          vault: null,
        } as unknown as Parameters<typeof openDreamExecutor>[0]),
      complete(),
      "preferencePageProse",
    );
  });

  test("the front door of a pass, whose own errors stay absorbed", async () => {
    const front = (
      h: Handed,
      operations: Parameters<typeof prepareClosedQuestions>[1]["operations"],
    ) =>
      prepareClosedQuestions(brains.given.vault, {
        place: h.place,
        agentHost: h.agentHost,
        boardHost: BOARD_HOST,
        o2bCommand: () => ["o2b"],
        topicOperations: testTopicOperations,
        operations,
        ...own(),
      });
    const lacking = without(testDreamOperations, "preferencePageProse");
    await expectRefused((h) => front(h, lacking), complete(), "preferencePageProse");
    // A member of the machine record goes missing inside its block of best effort.
    await expectRefused(
      (h) => front({ ...h, place: without(h.place, "readDeviceId") }, testDreamOperations),
      complete(),
      "readDeviceId",
    );
  });
});

test("the decision thresholds are the given configuration's, whatever the environment names", async () => {
  const { given, other } = brains;
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = other.configPath;
  const asked: string[] = [];
  const decisions: Reads = {
    ...testDreamStatus.decisions,
    resolveDecisionModelConfig: (input, configPath) => {
      asked.push(String(input.thresholdsPath));
      return testDreamStatus.decisions.resolveDecisionModelConfig(input, configPath);
    },
  };
  const place = testPlace(given.configPath);
  waitingByOperation(queueStatus(given.vault, { place, decisions, ...own() }), {
    place,
    decisions,
    ...own(),
  });
  executorFor("topic-route", { place, decisions, ...own() });
  agentOperations(place, process.env, restrictToOwner, processDirsEnv(), decisions);
  expect(asked.length).toBeGreaterThanOrEqual(2);
  expect(asked.map((path) => dirname(path))).toEqual(asked.map(() => dirname(given.configPath)));
});

describe("the holder of a run claim, judged by the process record", () => {
  const NOW = Date.parse("2026-05-14T20:00:00Z");
  const WORKER = 4_194_000;
  const claimPath = () =>
    dreamTriggerClaimPath(dreamTriggerRecordPath(brains.given.store, processDirsEnv()));
  const hold = (alive: (pid: number) => boolean) =>
    holdDreamRunClaim(
      testPlace(brains.given.configPath),
      { pid: process.pid, processAlive: alive },
      process.env,
      () => NOW,
    );
  /** A claim another run holds, made `age` ms ago. */
  const seed = (age: number, worker: number | null) => {
    mkdirSync(dirname(claimPath()), { recursive: true });
    writeFileSync(
      claimPath(),
      JSON.stringify({ token: "other", at: NOW - age, pid: WORKER, worker_pid: worker }),
    );
  };

  test("a live worker holds the claim however old it is, and is the one asked about", () => {
    seed(30 * 86_400_000, WORKER);
    const asked: number[] = [];
    expect(() =>
      hold((pid) => {
        asked.push(pid);
        return true;
      }),
    ).toThrow(DreamRunClaimHeldError);
    expect(asked).toEqual([WORKER]);
  });

  test("a stopped worker's claim is removed and taken at once", () => {
    seed(1000, WORKER);
    const release = hold(() => false);
    const taken = JSON.parse(readFileSync(claimPath(), "utf8"));
    expect(taken).toMatchObject({ pid: process.pid, worker_pid: process.pid });
    release();
  });

  test("a number reused by another program holds a claim no worker proved only until the deadline", () => {
    // The number of the maker answers as alive, as a reused one does.
    seed(DREAM_TRIGGER_CLAIM_GRACE_MS + 1000, null);
    expect(() => hold(() => true)).toThrow(DreamRunClaimHeldError);
    seed(30 * 86_400_000, null);
    hold(() => true)();
  });
});
