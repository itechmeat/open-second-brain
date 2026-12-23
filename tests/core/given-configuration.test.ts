/**
 * The configuration an operation is given decides its brain (change
 * `given-config-path`): two brains on one machine, the operation given the
 * one, the process environment naming the other. Every file of both is
 * compared, so a write into the wrong one is seen even when the right one is
 * written as well.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  lineageGapSessionIds,
  readLineageLedger,
  recordLineageObservation,
  sessionLineageGapsPath,
} from "../../src/core/audit/lineage/ledger.ts";
import { openDoctor } from "../../src/core/brain/doctor/index.ts";
import { computeContentHash } from "../../src/core/integrity/index.ts";
import { lookupKey, rememberKey } from "../../src/core/brain/idempotency-ledger.ts";
import { saveSessionCheckpoint } from "../../src/core/brain/session-checkpoint.ts";
import {
  appendSessionSummary,
  listSessionSummaries,
} from "../../src/core/brain/session-summary.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { operationConfigPath, withConfigFile } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { repairLaneEntryIds } from "../../src/core/store-migration/lane-id-repair.ts";
import { logNoteOperation } from "../../src/mcp/rule-claims-operations.ts";
import { applyDreamPlan } from "../../src/core/dream/dream-apply.ts";
import { emptyPlan } from "../../src/core/dream/dream-plan.ts";
import { makeTestDreamWindow } from "../helpers/dream-window.ts";
import { dream } from "../helpers/dream.ts";
import { loadBrainConfig } from "../helpers/policy-capabilities.ts";
import { doctorRulePolicy as testRulePolicy } from "../helpers/doctor-policy.ts";
import {
  anyFileHolding,
  brainEntries,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../helpers/two-brains.ts";

const rules = await openRules().groups("digests", "evidence", "preferences");
const checkpointPolicy = { ...testRulePolicy, ...(await logNoteOperation()) };
const { applyRemediation, collectDriftedSlugs, planRemediation } = await openDoctor().remediation();

const NOW = new Date("2026-05-15T10:00:00Z");
const AT = "2026-05-15T10:00:00Z";
const HASH = "a".repeat(64);

let b: TwoBrains;
beforeEach(() => {
  b = makeTwoBrains();
});
afterEach(() => b.cleanup());

/** Run `act` on the given brain: the other one keeps every byte, the given one changes. */
function writesGivenOnly<T>(act: () => T): T {
  const other = brainEntries(b.other);
  const given = brainEntries(b.given);
  const result = act();
  expect(brainEntries(b.other)).toEqual(other);
  expect(brainEntries(b.given)).not.toEqual(given);
  return result;
}

/** A confirmed rule in `brain`, written under its own configuration. */
function confirmRule(brain: Brain, slug: string, hash?: string): void {
  withConfigFile(brain.configPath, () =>
    rules.writePreference(
      brain.vault,
      {
        slug,
        topic: slug,
        principle: brain.text,
        created_at: AT,
        unconfirmed_until: AT,
        status: BRAIN_PREFERENCE_STATUS.confirmed,
        confirmed_at: AT,
        evidenced_by: [],
        applied_count: 0,
        violated_count: 0,
        last_evidence_at: null,
        confidence: "low",
        content_hash: hash ?? computeContentHash(brain.text, undefined),
      } as never,
      {
        configPath: brain.configPath,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
      },
    ),
  );
}

/** A vault with no store: its digest is a file of the vault. */
function plainBrain(): { readonly vault: string; readonly configPath: string } {
  const vault = join(b.given.vault, "..", "plain");
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  const configPath = join(vault, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\nstore_root: ${join(vault, "no-store")}\n`);
  return { vault, configPath };
}

describe("the compiled digests", () => {
  beforeEach(() => {
    confirmRule(b.given, "rule-given");
    confirmRule(b.other, "rule-other");
  });

  const options = () => ({ policy: testRulePolicy, configPath: b.given.configPath, now: NOW });

  test("the active digest is regenerated, read and rendered from the given brain", () => {
    const { path } = writesGivenOnly(() => rules.regenerateActive(b.given.vault, options()));
    const text = readFileSync(path, "utf8");
    expect(text).toContain(b.given.text);
    expect(text).not.toContain(b.other.text);

    const reader = { policy: testRulePolicy };
    const other = brainEntries(b.other);
    expect(rules.activeDigestPathForRead(b.given.vault, options())).toBe(path);
    expect(rules.readActiveForReader(b.given.vault, reader, b.given.configPath)).toBe(text);
    const narrowed = rules.renderActiveForReader(
      b.given.vault,
      { ...reader, restricted: true },
      b.given.configPath,
    );
    expect(narrowed.document).toContain(b.given.text);
    expect(narrowed.document).not.toContain(b.other.text);
    expect(brainEntries(b.other)).toEqual(other);
  });

  test("a first read of the active digest renders into the given brain", () => {
    const path = writesGivenOnly(() => rules.activeDigestPathForRead(b.given.vault, options()));
    expect(readFileSync(path, "utf8")).toContain(b.given.text);
  });

  test("the lessons digest is regenerated, read and rendered from the given brain", () => {
    // A rule is a lesson once an outcome is recorded for it.
    for (const [brain, slug] of [
      [b.given, "rule-given"],
      [b.other, "rule-other"],
    ] as const) {
      withConfigFile(brain.configPath, () =>
        rules.appendApplyEvidence(
          brain.vault,
          { pref_id: `pref-${slug}`, artifact: "[[work]]", result: "applied", agent: "tester" },
          { platformDirsEnv: processDirsEnv(), now: NOW },
        ),
      );
    }
    const lessons = { policy: testRulePolicy, now: NOW };
    const { path } = writesGivenOnly(() =>
      rules.regenerateLessons(b.given.vault, b.given.configPath, lessons),
    );
    const text = readFileSync(path, "utf8");
    expect(text).toContain("rule-given");
    expect(text).not.toContain("rule-other");

    const other = brainEntries(b.other);
    expect(rules.lessonsDigestPathForRead(b.given.vault, b.given.configPath, lessons)).toBe(path);
    const render = rules.renderLessonsForReader(
      b.given.vault,
      { policy: testRulePolicy },
      b.given.configPath,
    );
    expect(render.document).toBe(text);
    expect(brainEntries(b.other)).toEqual(other);
  });

  test("whether a digest is rendered on demand is asked of the given brain", () => {
    // The given brain keeps its digest in the vault; the other one renders on demand.
    const { vault: plain, configPath: config } = plainBrain();
    const other = brainEntries(b.other);
    const { path } = rules.regenerateActive(plain, { ...options(), configPath: config });
    expect(path).toBe(join(plain, "Brain", "active.md"));
    expect(brainEntries(b.other)).toEqual(other);
  });

  test("a brain that renders on demand does so beside one that keeps its digest in the vault", () => {
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = plainBrain().configPath;
    const { path } = rules.regenerateActive(b.given.vault, options());
    expect(path.startsWith(b.given.vault)).toBe(false);
    expect(readFileSync(path, "utf8")).toContain(b.given.text);
    expect(existsSync(join(b.given.vault, "Brain", "active.md"))).toBe(false);
  });
});

describe("the protection of the brain", () => {
  test("whether the vault is set up is asked of the given brain", async () => {
    // The given brain is its store and keeps no folder in the vault; a brain
    // of the other kind in the environment would be missing that folder.
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = plainBrain().configPath;
    const { vault, configPath } = b.given;
    expect(existsSync(join(vault, "Brain"))).toBe(false);
    const policy = openPolicy({ vault, configPath, home: vault, warn: () => {} });
    try {
      const { applyProtect, computeProtect } = await policy.protection();
      const approved = computeProtect({ target: "claudecode" });
      expect(() => applyProtect({ target: "claudecode", approved })).not.toThrow();
    } finally {
      policy.close();
    }
  });
});

describe("receipts, summary and lineage", () => {
  test("a receipt is remembered and found in the given brain", () => {
    const at = { configPath: b.given.configPath };
    const input = { key: "k-1", contentHash: HASH, createdAt: AT };
    expect(writesGivenOnly(() => rememberKey(b.given.vault, input, at)).status).toBe("inserted");
    expect(rememberKey(b.given.vault, input, at).status).toBe("duplicate_match");
    expect(lookupKey(b.given.vault, "k-1", undefined, at)?.contentHash).toBe(HASH);
    expect(lookupKey(b.other.vault, "k-1")).toBeNull();
  });

  test("a session summary is written to the given brain", () => {
    const input = { sessionId: "s-1", request: "Summary words", createdAt: AT };
    const at = { configPath: b.given.configPath };
    const first = writesGivenOnly(() => appendSessionSummary(b.given.vault, input, at));
    expect(anyFileHolding(b.given, "Summary words")).not.toEqual([]);
    expect(appendSessionSummary(b.given.vault, input, at).id).toBe(first.id);
    expect(listSessionSummaries(b.other.vault)).toEqual([]);
  });

  test("an observation is recorded and read in the given brain", () => {
    const at = { configPath: b.given.configPath };
    const observation = { sessionId: "s-1", at: AT, event: "Stop" };
    const result = writesGivenOnly(() => recordLineageObservation(b.given.vault, observation, at));
    expect(result.status).toBe("appended");
    expect([...readLineageLedger(b.given.vault, at).keys()]).toEqual(["s-1"]);
    expect([...readLineageLedger(b.other.vault).keys()]).toEqual([]);
  });

  test("the gaps are read from the given brain", () => {
    const at = { configPath: b.given.configPath };
    const path = withConfigFile(b.given.configPath, () => sessionLineageGapsPath(b.given.vault));
    mkdirSync(dirname(path), { recursive: true });
    const gap = { sid: "s-gap", at: AT, rat: new Date().toISOString(), event: "Stop", reason: "x" };
    writeFileSync(path, `${JSON.stringify(gap)}\n`);
    expect([...lineageGapSessionIds(b.given.vault, at)]).toEqual(["s-gap"]);
    expect([...lineageGapSessionIds(b.other.vault)]).toEqual([]);
  });
});

describe("a session checkpoint", () => {
  const input = (configPath?: string) => ({
    policy: checkpointPolicy,
    platformDirsEnv: processDirsEnv(),
    sessionId: "s-1",
    agent: "tester",
    signals: [{ topic: "checkpoint", signal: "positive" as const, principle: "Checkpoint rule" }],
    request: "Checkpoint summary",
    diary: "Checkpoint diary",
    createdAt: AT,
    ...(configPath !== undefined ? { configPath } : {}),
  });

  test("lies in the given brain alone, and its repeat finds the receipt there", () => {
    const saved = writesGivenOnly(() =>
      saveSessionCheckpoint(b.given.vault, input(b.given.configPath)),
    );
    expect(saved.partial).toEqual([]);
    for (const text of ["Checkpoint rule", "Checkpoint summary", "Checkpoint diary"]) {
      expect(anyFileHolding(b.given, text)).not.toEqual([]);
    }
    const written = brainEntries(b.given);
    const again = saveSessionCheckpoint(b.given.vault, input(b.given.configPath));
    expect(again.deduped).toBe(true);
    expect(brainEntries(b.given)).toEqual(written);
  });

  test("the given configuration wins over an open scope, which holds again after a failure", () => {
    withConfigFile(b.other.configPath, () => {
      writesGivenOnly(() => saveSessionCheckpoint(b.given.vault, input(b.given.configPath)));
      expect(() =>
        saveSessionCheckpoint(b.given.vault, {
          ...input(b.given.configPath),
          request: "Another payload",
        }),
      ).toThrow("already used with a different payload");
      expect(operationConfigPath()).toBe(b.other.configPath);
    });
  });

  test("without a configuration the scope of the running operation decides", () => {
    writesGivenOnly(() =>
      withConfigFile(b.given.configPath, () => saveSessionCheckpoint(b.given.vault, input())),
    );
  });

  test("without a configuration and a scope the process decides", () => {
    const given = brainEntries(b.given);
    saveSessionCheckpoint(b.other.vault, input());
    expect(anyFileHolding(b.other, "Checkpoint summary")).not.toEqual([]);
    expect(brainEntries(b.given)).toEqual(given);
  });
});

describe("the repairs", () => {
  /** A page an earlier release filed under the id of the file beside it. */
  function misfile(brain: Brain): void {
    appendRecord(openStore({ root: brain.store, device: "dev-b" }), {
      partition: "shared",
      stream: "events",
      kind: "lane-entry",
      agent: "o2b",
      body: {
        authority: "agent",
        lane: "entities",
        entry: "x.json",
        fields: { kind: "note" },
        text: "The page.\n",
        migrated: { key: "Brain/entities/x.json.md", sum: "sum" },
      },
    });
  }

  test("lane ids are repaired in the given brain, and the other keeps its own and no marker", () => {
    misfile(b.given);
    misfile(b.other);
    const repairs = writesGivenOnly(() => repairLaneEntryIds(b.given.vault, b.given.configPath));
    expect(repairs.map((r) => r.to)).toEqual(["entities/x.json.md"]);
  });

  test("a daily pass given a brain repairs the lane ids there and leaves the other one alone", () => {
    misfile(b.given);
    misfile(b.other);
    writesGivenOnly(() => dream(b.given.vault, { now: NOW, configPath: b.given.configPath }));
    const left = withConfigFile(b.given.configPath, () => repairLaneEntryIds(b.given.vault));
    expect(left).toEqual([]);
    expect(repairLaneEntryIds(b.other.vault).map((r) => r.to)).toEqual(["entities/x.json.md"]);
  });

  test("a plan is applied to the given brain, called with no scope open", () => {
    confirmRule(b.given, "old-rule");
    confirmRule(b.other, "old-rule");
    const plan = emptyPlan();
    plan.retires.push({ slug: "old-rule", reason: "stale-no-evidence" } as never);
    const cfg = withConfigFile(b.given.configPath, () =>
      loadBrainConfig(b.given.vault, b.given.configPath),
    );
    const window = withConfigFile(b.given.configPath, () =>
      makeTestDreamWindow(b.given.vault, NOW),
    );
    const result = writesGivenOnly(() =>
      applyDreamPlan({
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        vault: b.given.vault,
        // Switched off below, so the plan never asks for it.
        healEnrichment: () => {
          throw new Error("heal enrichment is off");
        },
        cfg,
        window,
        plan,
        refresh: {
          confirmed: new Set(),
          updated: new Map(),
          bandDrops: [],
          outcomeRegressions: [],
        },
        agentName: "tester",
        wikilinkToRun: "[[Brain/log/2026-05-15]]",
        healEnrichEnabled: false,
        workrun: null,
        configPath: b.given.configPath,
      }),
    );
    expect(result.failedRetires).toEqual([]);
    const active = (brain: Brain) =>
      withConfigFile(
        brain.configPath,
        () => rules.loadPreference(brain.vault, "old-rule") !== null,
      );
    expect({ given: active(b.given), other: active(b.other) }).toEqual({
      given: false,
      other: true,
    });
  });

  test("a drifted rule is found and stamped again in the given brain", () => {
    confirmRule(b.given, "drift", "0".repeat(64));
    confirmRule(b.other, "drift", "0".repeat(64));
    const at = { configPath: b.given.configPath };
    expect(collectDriftedSlugs(b.given.vault, testRulePolicy, at)).toEqual(["drift"]);
    const plan = planRemediation(
      { driftedSlugs: ["drift"], contradictions: [], staleClaims: [], conceptGaps: [] },
      { stepCap: 5 },
    );
    const outcome = writesGivenOnly(() =>
      applyRemediation(b.given.vault, plan, {
        policy: testRulePolicy,
        dryRun: false,
        platformDirsEnv: processDirsEnv(),
        ...at,
      }),
    );
    expect(outcome.applied.map((s) => s.target)).toEqual(["drift"]);
    expect(collectDriftedSlugs(b.given.vault, testRulePolicy, at)).toEqual([]);
    expect(collectDriftedSlugs(b.other.vault, testRulePolicy)).toEqual(["drift"]);
  });
});
