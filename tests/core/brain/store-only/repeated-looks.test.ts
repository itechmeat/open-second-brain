/**
 * How often one read-only walk looks at the store: once for the walk, not
 * once for each preference or page it passes. Each walk is counted at two
 * sizes, and the counts are equal. The other half of the rule is tested
 * beside it: a change by another writer is seen by the next read, and a
 * writer looks again at the preference it writes.
 */
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { scanFreshness } from "../../../../src/core/sources/freshness.ts";
import { openPolicy } from "../../../../src/core/brain/policy/index.ts";
import { boardStoreWith } from "../../../../src/core/maintenance/board-store.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { AUTHORITY_FIELD } from "../../../../src/core/store-engine/index.ts";
import { SETTING_SET_KIND } from "../../../../src/core/store/constants.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { BOARD_FOLD } from "../../../helpers/board-topics.ts";
import { dream } from "../../../helpers/dream.ts";
import { testDreamOperations } from "../../../helpers/dream-operations.ts";
import { countOpens, countReads, RACY_WINDOW_PASSED_MS } from "../../../helpers/read-counter.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { renderDigest } from "../../../helpers/topic-review.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { switchDevice } from "./fixtures.ts";

const { storePreferencePages, wouldRewritePreference, writePreference } = await openRules().groups(
  "preferencePages",
  "preferences",
);
type PreferencePlanReads = NonNullable<Parameters<typeof wouldRewritePreference>[6]>;

const NOW = new Date("2026-06-01T12:00:00Z");
const LOOK = "/store.json";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-repeated-looks-", { legacyTree: false });
  switchDevice(env.storeRoot);
});
afterEach(() => {
  setSystemTime();
  env.cleanup();
});

function ruleOf(slug: string) {
  return {
    slug,
    topic: slug,
    principle: `Rule ${slug}`,
    created_at: "2026-05-01T00:00:00Z",
    unconfirmed_until: "2026-05-15T00:00:00Z",
    status: "confirmed" as const,
    confirmed_at: "2026-05-02T00:00:00Z",
    evidenced_by: [],
  };
}

function seedRules(from: number, to: number): void {
  for (let i = from; i < to; i += 1) {
    writePreference(env.vault, ruleOf(`rule-${String(i).padStart(2, "0")}`), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: env.configPath,
    });
  }
}

/** A change of one rule between two reads, by the writer that looks at the store itself. */
function setPrinciple(slug: string, principle: string): void {
  writePreference(
    env.vault,
    { ...ruleOf(slug), principle },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: env.configPath,
      overwrite: true,
      authority: "human",
    },
  );
}

function setSetting(key: string, value: number): void {
  appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "settings",
    kind: SETTING_SET_KIND,
    agent: "@operator",
    body: { [AUTHORITY_FIELD]: "human", key, value },
  });
}

const setThreshold = (value: number): void => setSetting("brain.dream.candidate_threshold", value);

test("the pages of the preference fold are read with one look, whatever their number", () => {
  seedRules(0, 2);
  const few = countOpens(LOOK, () => expect(storePreferencePages(env.vault)).toHaveLength(2));
  seedRules(2, 9);
  const many = countOpens(LOOK, () => expect(storePreferencePages(env.vault)).toHaveLength(9));
  expect(few).toBeGreaterThan(0);
  expect(many).toBe(few);
  expect(storePreferencePages(env.vault).map((page) => page.slug)).toEqual(
    Array.from({ length: 9 }, (_, i) => `rule-0${i}`),
  );
  // The next walk looks again.
  setPrinciple("rule-03", "Changed elsewhere");
  expect(storePreferencePages(env.vault)[3]?.meta["principle"]).toBe("Changed elsewhere");
});

test("the pre-flight of a planning walk looks at the store and the settings once", () => {
  seedRules(0, 9);
  const judge = (reads?: PreferencePlanReads) => (slug: string) =>
    wouldRewritePreference(
      env.vault,
      ruleOf(slug),
      processDirsEnv(),
      env.configPath,
      testRulePolicy,
      undefined,
      reads,
    );
  const slugs = Array.from({ length: 9 }, (_, i) => `rule-0${i}`);
  const alone = slugs.map(judge());
  const reads: PreferencePlanReads = {};
  const first = countOpens(LOOK, () => expect(judge(reads)(slugs[0]!)).toBe(alone[0]!));
  expect(first).toBeGreaterThan(0);
  const rest = countOpens(LOOK, () => {
    expect(slugs.slice(1).map(judge(reads))).toEqual(alone.slice(1));
  });
  expect(rest).toBe(0);

  // The walk keeps the state it judged by; a caller that hands no reads,
  // as every writer does, sees the change at once.
  expect(alone[4]).toBe(false);
  setPrinciple("rule-04", "Changed elsewhere");
  expect(judge(reads)("rule-04")).toBe(false);
  expect(judge()("rule-04")).toBe(true);
});

test("a dream preview folds the settings no more often with more rules", () => {
  setThreshold(3);
  const preview = (): number => {
    setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
    const reads = countReads();
    try {
      dream(env.vault, { now: NOW, dryRun: true });
    } finally {
      reads.stop();
      setSystemTime();
    }
    return reads.counts.settingsShards;
  };
  seedRules(0, 2);
  const few = preview();
  seedRules(2, 9);
  expect(few).toBeGreaterThan(0);
  expect(preview()).toBe(few);
});

test("the counters of a planned refresh ask the store once, whatever the number of rules", () => {
  const asked = (): readonly [number, number] => {
    let switched = 0;
    let entries = 0;
    const operations: typeof testDreamOperations = {
      ...testDreamOperations,
      preferencesStoreOnly: (...args) => {
        switched += 1;
        return testDreamOperations.preferencesStoreOnly(...args);
      },
      storePreferenceEntries: (...args) => {
        entries += 1;
        return testDreamOperations.storePreferenceEntries(...args);
      },
    };
    dream(env.vault, { now: NOW, dryRun: true, operations });
    return [switched, entries];
  };
  seedRules(0, 2);
  const few = asked();
  seedRules(2, 9);
  expect(few[0]).toBeGreaterThan(0);
  expect(few[1]).toBeGreaterThan(0);
  expect(asked()).toEqual(few);
});

test("a digest folds the settings once, and the next one sees a change", () => {
  seedRules(0, 2);
  setSetting("brain.active.most_applied_window_days", 21);
  setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
  const folds = (run: () => void): number => {
    const reads = countReads();
    try {
      run();
    } finally {
      reads.stop();
    }
    return reads.counts.settingsShards;
  };
  const windowDays = (): number =>
    JSON.parse(
      renderDigest(
        env.vault,
        {
          boardStore: boardStoreWith(env.configPath, BOARD_FOLD),
          policy: testRulePolicy,
          storePagesIn: () => [],
          format: "json",
          now: NOW,
        },
        env.configPath,
      ).content,
    ).most_applied.window_days;
  const once = folds(() => void testRulePolicy.loadIntegrityConfigSafe(env.vault, env.configPath));
  expect(once).toBeGreaterThan(0);
  expect(folds(() => expect(windowDays()).toBe(21))).toBe(once);
  setSetting("brain.active.most_applied_window_days", 45);
  expect(windowDays()).toBe(45);
});

test("a freshness scan asks where the pages live once, whatever their number", () => {
  const page = (i: number): void =>
    writeFileSync(join(env.vault, "notes", `n${i}.md`), `---\ntitle: n${i}\n---\n\nText.\n`);
  // Each question resolves the store through the machine config.
  mkdirSync(join(env.vault, "notes"), { recursive: true });
  for (let i = 0; i < 2; i += 1) page(i);
  scanFreshness(env.vault);
  const asked = (): number => countOpens("/config.yaml", () => void scanFreshness(env.vault));
  const few = asked();
  for (let i = 2; i < 9; i += 1) page(i);
  expect(few).toBeGreaterThan(0);
  expect(asked()).toBe(few);
  expect(scanFreshness(env.vault).pages_checked).toBe(9);
});

test("the explicit-context reads of a policy handle share its settings fold and see a change", async () => {
  setThreshold(7);
  const handle = openPolicy({ vault: null, configPath: "unused" });
  try {
    const settings = await handle.settings();
    const { vault, configPath } = env;
    setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
    expect(settings.loadBrainConfig(vault, configPath).dream.candidate_threshold).toBe(7);
    const warm = countReads();
    settings.loadBrainConfig(vault, configPath);
    settings.loadBrainConfigDetailedAt(vault, configPath);
    settings.loadIntegrityConfigSafe(vault, configPath);
    settings.loadIntegrityConfigForWrite(vault, configPath);
    settings.loadGuardrailsConfigSafe(vault, configPath);
    settings.loadNotesConfigSafe(vault, configPath);
    warm.stop();
    expect(warm.counts.settingsShards).toBe(0);

    setThreshold(9);
    expect(settings.loadBrainConfig(vault, configPath).dream.candidate_threshold).toBe(9);

    // Another machine config is another context: its own device lines count.
    const other = join(env.parent, "other.yaml");
    writeFileSync(other, `vault: ${vault}\nbrain_snapshots_retention_count: 3\n`);
    expect(settings.loadBrainConfig(vault, other).snapshots.retention_count).toBe(3);
    expect(settings.loadBrainConfig(vault, configPath).snapshots.retention_count).toBe(10);
  } finally {
    handle.close();
  }
});

test("the read group of the settings shares the handle's settings fold and sees a change", async () => {
  setThreshold(7);
  const handle = openPolicy({ vault: null, configPath: "unused" });
  try {
    const settings = await handle.settingReads();
    const { vault, configPath } = env;
    setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
    const first = countReads();
    expect(settings.loadBrainConfig(vault, configPath).dream.candidate_threshold).toBe(7);
    first.stop();
    expect(first.counts.settingsShards).toBeGreaterThan(0);
    const warm = countReads();
    settings.loadBrainConfig(vault, configPath);
    settings.loadIntegrityConfigSafe(vault, configPath);
    warm.stop();
    expect(warm.counts.settingsShards).toBe(0);

    setThreshold(9);
    expect(settings.loadBrainConfig(vault, configPath).dream.candidate_threshold).toBe(9);
  } finally {
    handle.close();
  }
});
