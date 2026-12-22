/**
 * The callers of the dream module that take a claim, retire a rule or
 * absorb failures for their reader: an operation their assembly left out
 * is refused by its name before the claim, the handlers and the first
 * write, and no line of a failed pass stands in its place. What fails for
 * another reason keeps the answer it had.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { dreamTriggerClaimPath } from "../../src/core/dream/trigger/record.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { createSafeguard } from "../../src/core/brain/policy/index.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { runMaintenance } from "../../src/core/upkeep/maintenance/lane.ts";
import { makeTriggerFixture, type TriggerFixture } from "../core/brain/dream-trigger/fixture.ts";
import { buildLaneTasks } from "../helpers/dream-assembly.ts";
import { testDreamOperations, testDreamStatus } from "../helpers/dream-operations.ts";
import { testPlace } from "../helpers/dream-place.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { searchMembers } from "../helpers/search-members.ts";
import { searchOperations } from "../helpers/search-ports.ts";
import { brainEntries, makeTwoBrains, type TwoBrains } from "../helpers/two-brains.ts";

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
    // The lease is free, and an ordinary failure is still a row of the lane.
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
