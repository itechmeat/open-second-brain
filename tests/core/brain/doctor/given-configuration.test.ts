/**
 * The doctor pass, the repair and the semantic health report work on the
 * brain of the configuration they are given, whatever brain the process
 * environment names.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { openDoctor } from "../../../../src/core/brain/doctor/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { withConfigFile } from "../../../../src/core/paths/index.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";
import {
  type Brain,
  brainEntries,
  makeTwoBrains,
  type TwoBrains,
} from "../../../helpers/two-brains.ts";

const { writeSignal } = await openRules().signals();
const { loadPreference, writePreference } = await openRules().groups("preferences");
const { applyRepair, computeSemanticHealth, runDoctor } = await openDoctor().groups(
  "pass",
  "repair",
  "semantic",
);

let brains: TwoBrains;

beforeEach(() => {
  brains = makeTwoBrains();
});

afterEach(() => brains.cleanup());

test("the semantic report reads the rules of the given brain", () => {
  const { given, other } = brains;
  // One signal more than the other brain has.
  withConfigFile(given.configPath, () =>
    writeSignal(
      given.vault,
      {
        topic: "topic-given",
        signal: "negative",
        agent: "tester",
        principle: given.text,
        created_at: "2026-05-14T10:00:00Z",
        date: "2026-05-14",
        slug: "given-d",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    ),
  );
  const frequency = (brain: Brain) =>
    computeSemanticHealth(brain.vault, brain.configPath, {
      policy: testRulePolicy,
    })?.conceptGaps.find((gap) => gap.term === "rule")?.frequency;
  expect(defaultConfigPath()).toBe(other.configPath);
  expect([frequency(given), frequency(other)]).toEqual([4, 3]);
});

/** The pass options, with a reader that notes the configuration it runs under. */
function watched(seen: string[]) {
  return {
    configPath: brains.given.configPath,
    policy: {
      ...testRulePolicy,
      collectAllBasenames: (
        ...args: Parameters<typeof testRulePolicy.collectAllBasenames>
      ): ReturnType<typeof testRulePolicy.collectAllBasenames> => {
        seen.push(defaultConfigPath());
        return testRulePolicy.collectAllBasenames(...args);
      },
    },
    env: process.env,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    searchOperations,
  };
}

test("a reader below the doctor pass is under the given configuration", () => {
  const { given, other } = brains;
  mkdirSync(join(given.vault, "Brain"));
  const seen: string[] = [];
  runDoctor(
    given.vault,
    { ...watched(seen), readMarkdownNeutralizeMode: () => "off" },
    given.configPath,
  );
  expect(new Set(seen)).toEqual(new Set([given.configPath]));
  expect(defaultConfigPath()).toBe(other.configPath);
});

test("the checks of the migration ask about the machine of the given configuration", () => {
  const { given } = brains;
  mkdirSync(join(given.vault, "Brain"));
  const asked: Array<string | undefined> = [];
  const host = {
    ...diagnosticHost,
    migrationSite: (configPath?: string) => {
      asked.push(configPath);
      return diagnosticHost.migrationSite(configPath);
    },
  };
  runDoctor(
    given.vault,
    { ...watched([]), host, readMarkdownNeutralizeMode: () => "off" },
    given.configPath,
  );
  expect(asked.length).toBeGreaterThan(2);
  expect(new Set(asked)).toEqual(new Set([given.configPath]));
});

test("the checks of the dream ask about the machine of the given configuration", () => {
  const { given } = brains;
  mkdirSync(join(given.vault, "Brain"));
  const places: Array<string | undefined> = [];
  const replays: Array<string | undefined> = [];
  const host = {
    ...diagnosticHost,
    machinePlace: (configPath?: string) => {
      places.push(configPath);
      return diagnosticHost.machinePlace(configPath);
    },
  };
  const options = watched([]);
  const policy = {
    ...options.policy,
    readConfiguredReplay: (
      ...args: Parameters<typeof testRulePolicy.readConfiguredReplay>
    ): ReturnType<typeof testRulePolicy.readConfiguredReplay> => {
      replays.push(args[1]);
      return testRulePolicy.readConfiguredReplay(...args);
    },
  };
  runDoctor(
    given.vault,
    { ...options, policy, host, readMarkdownNeutralizeMode: () => "off" },
    given.configPath,
  );
  // The owner, the queue and the day each ask for it.
  expect(places.length).toBeGreaterThan(2);
  expect(new Set(places)).toEqual(new Set([given.configPath]));
  expect(replays.length).toBeGreaterThan(0);
  expect(new Set(replays)).toEqual(new Set([given.configPath]));
});

test("a repair plans and writes under the given configuration, and the other brain keeps its own", () => {
  const { given, other } = brains;
  mkdirSync(join(given.vault, "Brain"));
  // A finding to repair, so that the repair writes its fix and its event.
  withConfigFile(given.configPath, () =>
    writePreference(
      given.vault,
      {
        slug: "gamma",
        topic: "gamma",
        principle: given.text,
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-28T10:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-never-existed]]"],
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: given.configPath },
    ),
  );
  const evidence = () =>
    withConfigFile(given.configPath, () => loadPreference(given.vault, "gamma")?.evidenced_by);
  const before = brainEntries(other);
  for (const dryRun of [true, false]) {
    const seen: string[] = [];
    expect(evidence()).toEqual(["[[sig-never-existed]]"]);
    const outcome = applyRepair(given.vault, { ...watched(seen), dryRun });
    expect(outcome.applied.map((fix) => fix.target)).toEqual([
      "Brain/preferences/pref-gamma.md::_evidenced_by::sig-never-existed",
    ]);
    expect(new Set(seen)).toEqual(new Set([given.configPath]));
  }
  expect(evidence()).toEqual([]);
  expect(brainEntries(other)).toEqual(before);
});
