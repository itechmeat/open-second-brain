/**
 * The law of the stale window: the pass retires a confirmed rule as unused
 * only when a whole window lies behind both its last use and its
 * confirmation. Generated rules, each with its uses and its confirmation or
 * trial, stand in one brain, and one dry pass decides about all of them.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";

import { defaultConfigPath } from "../../../src/core/config.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { dream } from "../../helpers/dream.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const { appendApplyEvidence, writePreference } = await openRules().groups(
  "evidence",
  "preferences",
);
const { bootstrapBrain } = await openInstall().brain();
const mkTemp = tempDirs();

const DAY = 24 * 3600 * 1000;
/** The window a new brain is given, in days. */
const WINDOW = 90;
const TRIAL_DAYS = 14;
const NOW = Date.parse("2026-12-01T00:00:00Z");
const RULES = 320;

/** Days before the pass. */
const HISTORY = fc.record({
  uses: fc.array(
    fc.record({
      ago: fc.integer({ min: 0, max: 300 }),
      result: fc.constantFrom("applied" as const, "applied" as const, "violated" as const),
    }),
    { maxLength: 3 },
  ),
  /** When the rule was confirmed, or its trial began. */
  begun: fc.integer({ min: 0, max: 300 }),
  trial: fc.boolean(),
});
type History = typeof HISTORY extends fc.Arbitrary<infer T> ? T : never;

const iso = (ago: number): string => new Date(NOW - ago * DAY).toISOString();

/** What one dry pass decides about each rule: the reason of its retirement, or `null`. */
function decided(histories: ReadonlyArray<History>, confirmed: boolean): (string | null)[] {
  const vault = mkTemp("o2b-stale-window-");
  const configPath = defaultConfigPath();
  bootstrapBrain(vault, { configPath });
  const lane = { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath };
  for (const [index, { uses, begun, trial }] of histories.entries()) {
    writePreference(
      vault,
      {
        slug: `rule-${index}`,
        topic: `topic-${index}`,
        principle: `Rule ${index}`,
        created_at: iso(400),
        unconfirmed_until: iso(begun - TRIAL_DAYS),
        status: trial ? "unconfirmed" : "confirmed",
        confirmed_at: trial || (!confirmed && uses.length > 0) ? null : iso(begun),
        evidenced_by: [],
      },
      lane,
    );
    for (const use of uses) {
      appendApplyEvidence(
        vault,
        {
          pref_id: `pref-rule-${index}`,
          artifact: "[[note]]",
          result: use.result,
          agent: "claude",
        },
        { platformDirsEnv: processDirsEnv(), now: new Date(NOW - use.ago * DAY) },
      );
    }
  }
  const summary = dream(vault, { now: new Date(NOW), configPath, dryRun: true });
  const reasons = new Map(summary.retired.map((r) => [r.id.replace(/^(ret|pref)-/, ""), r.reason]));
  return histories.map((_, index) => reasons.get(`rule-${index}`) ?? null);
}

/** The sentence of the law for one rule, and which situation it is. */
function expected({ uses, begun, trial }: History): { reason: string | null; situation: string } {
  const applied = uses.filter((use) => use.result === "applied").map((use) => use.ago);
  const deadline = begun - TRIAL_DAYS;
  // The first use that applied the rule confirms a trial, when it is in time.
  const confirmed = trial ? Math.max(-1, ...applied) : begun;
  if (trial && confirmed < Math.max(0, deadline)) {
    return deadline > 0
      ? { reason: "expired-unconfirmed", situation: "a trial that ran out" }
      : { reason: null, situation: "a trial under way" };
  }
  const lastUse = Math.min(...uses.map((use) => use.ago));
  if (Math.min(confirmed, lastUse) > WINDOW) {
    return { reason: "stale-no-evidence", situation: "nothing within the window" };
  }
  if (trial) return { reason: null, situation: "a trial used in time" };
  return {
    reason: null,
    situation:
      Number.isFinite(lastUse) && lastUse > WINDOW
        ? "an old use and a new confirmation"
        : "a use within the window",
  };
}

const HISTORIES = await fc.sample(HISTORY, { numRuns: RULES, seed: 20261225 });

test("the pass retires a rule as unused only a whole window after its last use and its confirmation", () => {
  const laws = HISTORIES.map(expected);
  expect(decided(HISTORIES, true)).toEqual(laws.map((law) => law.reason));
  const reached = new Map<string, number>();
  for (const { situation } of laws) reached.set(situation, (reached.get(situation) ?? 0) + 1);
  expect([...reached.keys()].toSorted()).toEqual([
    "a trial that ran out",
    "a trial under way",
    "a trial used in time",
    "a use within the window",
    "an old use and a new confirmation",
    "nothing within the window",
  ]);
  for (const [situation, times] of reached) {
    expect([situation, times >= 10]).toEqual([situation, true]);
  }
});

test("the law is broken by a clock that counts from an old use", () => {
  // Without its confirmation a used rule is judged by its last use alone.
  const wrong = decided(HISTORIES, false).filter(
    (reason, index) => reason !== expected(HISTORIES[index]!).reason,
  );
  expect(wrong.length).toBeGreaterThanOrEqual(10);
  expect(new Set(wrong)).toEqual(new Set(["stale-no-evidence"]));
});
