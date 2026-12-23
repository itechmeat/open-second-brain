/**
 * One configuration decides every read and write of the dream module, by the
 * value a caller passes. The environment names another brain, the decoy: it
 * keeps every byte, and each answer equals the one the same call gives when
 * the environment names the brain itself, so a read of the decoy shows too.
 */
import { readStoreEntities } from "../../../src/core/store/read/store-entities.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { MCPServer } from "../../../src/mcp/index.ts";
import { RUNNING_PROCESS } from "../../../src/core/runtime/process-alive.ts";
import { runTopicPlanning } from "../../helpers/topic-operations.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { DoctorFindings } from "../../../src/core/brain/doctor/check.ts";
import { dreamQueueCheck } from "../../../src/core/brain/doctor/dream-queue-check.ts";
import { discoverConfig } from "../../../src/core/config.ts";
import { queueStatus } from "../../../src/core/dream/queue/status-view.ts";
import { assertDreamOwner, lookAtDreamOwner } from "../../../src/core/dream/owner/gate.ts";
import { takeDreamOwner } from "../../../src/core/dream/owner/owner.ts";
import { dreamOwnerStatus } from "../../../src/core/dream/owner/status.ts";
import { replayStatus } from "../../../src/core/dream/replay/status-view.ts";
import { holdDreamRunClaim, recordDreamOutcome } from "../../../src/core/dream/trigger/outcome.ts";
import { dreamDayStatus } from "../../../src/core/dream/trigger/status.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { LANE_TASK } from "../../../src/core/upkeep/maintenance/lane.ts";
import { answerClosedQuestions, approveTopics } from "../../helpers/closed-answers.ts";
import { buildLaneTasks, dreamDayCheck, runDreamStep } from "../../helpers/dream-assembly.ts";
import { dream } from "../../helpers/dream.ts";
import {
  applyDreamBundle,
  discardDreamBundle,
  listDreamBundles,
  retriageDreamBundle,
  stageDream,
  validateDreamBundle,
} from "../../helpers/dream-stage.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import {
  anyFileHolding,
  brainEntries,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../../helpers/two-brains.ts";
import { testDreamStatus } from "../../helpers/dream-operations.ts";
import { partitionRecords } from "./store-only/fixtures.ts";

const { resolveSearchConfig } = await openSearch().config();

setDefaultTimeout(30_000);

const NOW = new Date("2026-05-14T20:00:00Z");
const LATER = new Date("2026-05-15T20:00:00Z");

let brains: TwoBrains | null = null;

afterEach(() => {
  brains?.cleanup();
  brains = null;
});

/** What a pass or a stage of `brain` takes beside its vault. */
function passOptions(brain: Brain, now = NOW) {
  return {
    now,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: brain.configPath,
  };
}

/** `value` as data, without the folders and the ids of one run. */
function words(value: unknown, brain: Brain): string {
  let text = JSON.stringify(value) ?? "undefined";
  const paths: ReadonlyArray<readonly [string, string]> = [
    [brain.store, "<store>"],
    [brain.vault, "<vault>"],
    [brain.configPath, "<config>"],
    [dirname(dirname(brain.configPath)), "<machine>"],
  ];
  for (const [path, label] of paths) {
    // Inside JSON a Windows path doubles each backslash, so mask both forms.
    const escaped = JSON.stringify(path).slice(1, -1);
    text = text.replaceAll(escaped, label).replaceAll(path, label);
  }
  return text
    .replace(/\b\d{13}\.\d+\b/g, "<revision>")
    .replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g, "<id>")
    .replace(/\b[0-9a-f]{16,64}\b/g, "<hash>")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<instant>")
    .replace(/"(duration|elapsed|oldest_age)_ms":\d+/g, '"$1_ms":0');
}

/** Run `act` on a fresh pair, the environment naming the brain `named`. */
async function answer(
  named: "given" | "other",
  act: (brain: Brain) => unknown,
): Promise<{ readonly said: string; readonly pair: TwoBrains }> {
  const pair = (brains = makeTwoBrains());
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = pair[named].configPath;
  return { said: words(await act(pair.given), pair.given), pair };
}

/** What a tool of a server started for `brain` answers. */
async function tool(brain: Brain, name: string, args: Record<string, unknown>): Promise<unknown> {
  const server = new MCPServer(
    { vault: brain.vault, configPath: brain.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  return server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
}

/**
 * The brain's store on its owner's device, two topics and a note in it, and
 * the closed questions about them: `answered` answers where the note goes.
 */
function askedStore(brain: Brain, answered: boolean): StoreHandle {
  const store = openStore({ root: brain.store, device: "dev-a" });
  for (const title of ["Garden watering schedule", "Garden fence repairs"]) {
    appendRecord(store, {
      partition: "shared",
      stream: "topics",
      kind: "topic-create",
      agent: "tester",
      topic: newUlid(),
      body: { authority: "agent", title, scope: "project:garden" },
    });
  }
  appendRecord(store, {
    partition: "shared",
    stream: "log",
    kind: "log-event",
    agent: "tester",
    body: {
      timestamp: NOW.toISOString(),
      event_type: "note",
      body: { text: "Garden watering schedule tuned", project: "garden", session: "s1" },
    },
  });
  const routes = answerClosedQuestions(store, (item) =>
    answered && item.operation === "topic-route" ? approveTopics(item) : null,
  );
  expect(routes > 0).toBe(answered);
  return store;
}

/** Each entry with a brain's own configuration as its only hint of the brain. */
const ENTRIES: Readonly<Record<string, (brain: Brain) => unknown>> = {
  "a live pass": (b) => dream(b.vault, passOptions(b)),
  "a second live pass": (b) => {
    dream(b.vault, passOptions(b));
    return dream(b.vault, passOptions(b, LATER));
  },
  "the command that runs a pass": async (b) => {
    const ran = await runCli(["dream", "run", "--config", b.configPath, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: process.env["OPEN_SECOND_BRAIN_CONFIG"]! },
    });
    // The run names its day by the wall clock, so only what it learned is compared.
    expect(JSON.parse(ran.stdout)).toMatchObject({ ok: true, changed: true });
    const learned = readStoreEntities(b.configPath)!;
    expect([...learned.preferences.keys()]).toEqual(["pref-topic-given"]);
    return [...learned.signals].map(([id, signal]) => [id, signal.state]);
  },
  "the tools of a pass and of the owner role": async (b) => [
    await tool(b, "brain_dream", { action: "run", dry_run: true, now: NOW.toISOString() }),
    await tool(b, "brain_dream", { action: "stage", now: NOW.toISOString() }),
    await tool(b, "brain_dream", { action: "list" }),
    await tool(b, "brain_dream_owner", { operation: "status" }),
  ],
  "a dry pass": (b) => dream(b.vault, { ...passOptions(b), dryRun: true }),
  "the scan step": (b) => {
    // The other brain keeps its three signals in the inbox, so the counts differ.
    dream(b.vault, passOptions(b));
    return runDreamStep(b.vault, "scan", { place: testPlace(b.configPath) });
  },
  "a bundle staged, listed, checked and applied": (b) => {
    const staged = stageDream(b.vault, passOptions(b));
    return [
      staged,
      listDreamBundles(b.vault, b.configPath),
      validateDreamBundle(b.vault, staged.runId, passOptions(b)),
      applyDreamBundle(b.vault, staged.runId, passOptions(b)),
    ];
  },
  "a bundle staged, looked at again and discarded": (b) => {
    const staged = stageDream(b.vault, passOptions(b));
    return [
      retriageDreamBundle(b.vault, staged.runId, passOptions(b)),
      discardDreamBundle(b.vault, b.configPath, staged.runId),
    ];
  },
  "the dream task of the maintenance lane": async (b) => {
    const base = {
      vault: b.vault,
      configPath: b.configPath,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
    };
    const lane = buildLaneTasks({
      ...base,
      policy: testRulePolicy,
      env: process.env,
      searchConfig: resolveSearchConfig({ ...base, searchOperations }),
      now: NOW,
      forceCost: false,
      safeguardFor: () => ({ operation: "dream", timeoutMs: 60_000, checkpoint: () => {} }),
    });
    const task = lane.tasks.find((candidate) => candidate.name === LANE_TASK.dream)!;
    return task.run();
  },
  "the state of the replay": (b) => {
    dream(b.vault, passOptions(b));
    return replayStatus(b.vault, { place: testPlace(b.configPath), now: LATER });
  },
  "the state of the queue": (b) =>
    queueStatus(b.vault, {
      decisions: testDreamStatus.decisions,
      place: testPlace(b.configPath),
      now: NOW.getTime(),
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
    }),
  "a topic plan, called by itself, that hands the owner role over": (b) => {
    // An agent of its own: the release names the agent the configuration names.
    writeFileSync(b.configPath, `vault: ${b.vault}\nstore_root: ${b.store}\nagent_name: planner\n`);
    const store = askedStore(b, true);
    takeDreamOwner(openStore({ root: b.store, device: "dev-b" }), "tester", {
      writer: "tester",
      authority: "human",
      force: false,
    });
    const report = runTopicPlanning(store, {
      agent: "dream",
      configPath: b.configPath,
      place: testPlace(b.configPath),
    });
    const releases = partitionRecords(b.store, "shared").filter(
      (record) => record.kind === "dream-owner-released",
    );
    expect(releases.map((record) => record.agent)).toEqual(["planner"]);
    return report;
  },
  "the doctor's look at the queue, called by itself": (b) => {
    askedStore(b, false);
    const out: DoctorFindings = { issues: [], uncertain: [] };
    dreamQueueCheck.run(
      {
        policy: testRulePolicy,
        vault: b.vault,
        configPath: b.configPath,
        now: new Date(),
        dbPath: undefined,
        withholdsPrivate: false,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: () => null,
      },
      out,
    );
    expect(out.uncertain.map(({ code }) => code)).toContain("dream-queue-no-executor");
    return out;
  },
  "the owner role taken, looked at and reported": (b) => {
    const store = openStore({ root: b.store, device: "dev-a" });
    const taken = takeDreamOwner(store, "tester", {
      writer: "tester",
      authority: "human",
      force: false,
    });
    const look = lookAtDreamOwner(store, { vault: b.vault, place: testPlace(b.configPath) });
    return [
      taken.status,
      look.settled,
      dreamOwnerStatus(
        b.vault,
        { look: true, settings: testDreamStatus.settings },
        testPlace(b.configPath),
      ),
      assertDreamOwner(b.vault, { live: true, place: testPlace(b.configPath) }).status,
    ];
  },
  "the day check, a claim, an outcome and the state of the day": (b) => {
    const config = discoverConfig(b.configPath);
    const started: unknown[] = [];
    const check = dreamDayCheck(config, {
      vault: b.vault,
      now: () => NOW.getTime(),
      env: { ...process.env, OPEN_SECOND_BRAIN_DREAM_AUTO: undefined },
      launcher: {
        command: () => ["o2b"],
        spawn: (argv) => void started.push(argv[0]),
      },
    });
    const release = holdDreamRunClaim(testPlace(b.configPath), RUNNING_PROCESS, process.env, () =>
      NOW.getTime(),
    );
    release();
    const recorded = recordDreamOutcome(b.vault, {
      decisions: testDreamStatus.decisions,
      place: testPlace(b.configPath),
      by: "cli",
      startedAt: NOW,
      result: { threw: new Error("stopped by the test") },
      now: () => NOW.getTime(),
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
    });
    return [
      check.started,
      started,
      recorded,
      dreamDayStatus(b.vault, testPlace(b.configPath), {
        settings: testDreamStatus.settings,
        now: NOW.getTime(),
      }),
    ];
  },
};

describe("the configuration a dream entry is given decides, not the environment", () => {
  for (const [name, act] of Object.entries(ENTRIES)) {
    test(name, async () => {
      const own = await answer("given", act);
      own.pair.cleanup();
      const before: Record<string, string>[] = [];
      const decoyed = await answer("other", (given) => {
        before.push(brainEntries(brains!.other));
        return act(given);
      });
      const { given, other } = decoyed.pair;
      expect(decoyed.said).toBe(own.said);
      expect(brainEntries(other)).toEqual(before[0]!);
      expect(anyFileHolding(given, other.text)).toEqual([]);
      expect(existsSync(given.store)).toBe(true);
    });
  }
});
