/**
 * The configuration an operation is given decides its brain (change
 * `given-config-path`): two brains on one machine, the operation given the
 * one, the process environment naming the other. Every file of both is
 * compared, so a write into the wrong one is seen even when the right one is
 * written as well.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  lineageGapSessionIds,
  readLineageLedger,
  recordLineageObservation,
  sessionLineageGapsPath,
} from "../../src/core/audit/lineage/ledger.ts";
import {
  applyRemediation,
  collectDriftedSlugs,
  planRemediation,
} from "../../src/core/brain/doctor/health/remediation.ts";
import { computeContentHash } from "../../src/core/integrity/index.ts";
import { lookupKey, rememberKey } from "../../src/core/brain/idempotency-ledger.ts";
import { saveSessionCheckpoint } from "../../src/core/brain/session-checkpoint.ts";
import {
  appendSessionSummary,
  listSessionSummaries,
} from "../../src/core/brain/session-summary.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { operationConfigPath, withConfigFile } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { repairLaneEntryIds } from "../../src/core/store-migration/lane-id-repair.ts";
import { logNoteOperation } from "../../src/mcp/rule-claims-operations.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import {
  anyFileHolding,
  brainEntries,
  makeTwoBrains,
  type Brain,
  type TwoBrains,
} from "../helpers/two-brains.ts";

const rules = await openRules().groups("digests", "preferences");
const checkpointPolicy = { ...testRulePolicy, ...(await logNoteOperation()) };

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
    const lessons = { policy: testRulePolicy, now: NOW };
    const { path } = writesGivenOnly(() =>
      rules.regenerateLessons(b.given.vault, b.given.configPath, lessons),
    );
    const text = readFileSync(path, "utf8");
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
    const plain = join(b.given.vault, "..", "plain");
    mkdirSync(join(plain, "Brain", "preferences"), { recursive: true });
    const config = join(plain, "config.yaml");
    writeFileSync(config, `vault: ${plain}\nstore_root: ${join(plain, "no-store")}\n`);
    const other = brainEntries(b.other);
    const { path } = rules.regenerateActive(plain, { ...options(), configPath: config });
    expect(path).toBe(join(plain, "Brain", "active.md"));
    expect(brainEntries(b.other)).toEqual(other);
  });
});
