/**
 * One configuration decides every read and write of the dream module, by the
 * value a caller passes. The environment names another brain, the decoy: it
 * keeps every byte, and each answer equals the one the same call gives when
 * the environment names the brain itself, so a read of the decoy shows too.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname } from "node:path";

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
import { openStore } from "../../../src/core/store/store-open.ts";
import { LANE_TASK } from "../../../src/core/upkeep/maintenance/lane.ts";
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
  return (JSON.stringify(value) ?? "undefined")
    .replaceAll(brain.store, "<store>")
    .replaceAll(brain.vault, "<vault>")
    .replaceAll(brain.configPath, "<config>")
    .replaceAll(dirname(dirname(brain.configPath)), "<machine>")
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

/** Each entry with a brain's own configuration as its only hint of the brain. */
const ENTRIES: Readonly<Record<string, (brain: Brain) => unknown>> = {
  "a live pass": (b) => dream(b.vault, passOptions(b)),
  "a second live pass": (b) => {
    dream(b.vault, passOptions(b));
    return dream(b.vault, passOptions(b, LATER));
  },
  "a dry pass": (b) => dream(b.vault, { ...passOptions(b), dryRun: true }),
  "the scan step": (b) => {
    // The other brain keeps its three signals in the inbox, so the counts differ.
    dream(b.vault, passOptions(b));
    return runDreamStep(b.vault, "scan", { configPath: b.configPath });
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
    return replayStatus(b.vault, { configPath: b.configPath, now: LATER });
  },
  "the state of the queue": (b) =>
    queueStatus(
      b.vault,
      {
        configPath: b.configPath,
        now: NOW.getTime(),
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
      },
      b.configPath,
    ),
  "the owner role taken, looked at and reported": (b) => {
    const store = openStore({ root: b.store, device: "dev-a" });
    const taken = takeDreamOwner(store, "tester", {
      writer: "tester",
      authority: "human",
      force: false,
    });
    const look = lookAtDreamOwner(store, { configPath: b.configPath });
    return [
      taken.status,
      look.settled,
      dreamOwnerStatus(b.vault, { look: true }, b.configPath),
      assertDreamOwner(b.vault, { live: true, configPath: b.configPath }).status,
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
    const release = holdDreamRunClaim(b.configPath, process.env, () => NOW.getTime());
    release();
    const recorded = recordDreamOutcome(b.vault, {
      configPath: b.configPath,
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
      dreamDayStatus(b.vault, b.configPath, { now: NOW.getTime() }),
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
