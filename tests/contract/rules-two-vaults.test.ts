/**
 * T4: writes, retirements, merges, classifications and strikes interleaved
 * on two vaults with separate stores stay independent. Every rule
 * operation goes through the module's door.
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";

import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

const rules = await openRules().groups("evidence", "lifecycle", "preferences", "subjects");

const T1 = new Date("2026-11-02T10:00:00.000Z");
const T2 = new Date("2026-11-03T10:00:00.000Z");

const envs: StoreEnv[] = [];
afterEach(() => {
  for (const env of envs.splice(0).reverse()) env.cleanup();
});

function switched(prefix: string): StoreEnv {
  const env = makeStoreEnv(prefix, { dualWrite: false });
  switchDevice(env.storeRoot);
  envs.push(env);
  return env;
}

function activate(env: StoreEnv): void {
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = env.configPath;
  process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = env.storeRoot;
  process.env["O2B_DEVICE_ID"] = "dev-a";
  process.env["HOME"] = join(env.parent, "home");
  process.env["XDG_STATE_HOME"] = join(env.parent, "state");
  process.env["LOCALAPPDATA"] = join(env.parent, "state");
}

function write(
  env: StoreEnv,
  slug: string,
  principle: string,
  authority: "agent" | "human" = "agent",
) {
  activate(env);
  return rules.writePreference(
    env.vault,
    {
      slug,
      topic: "shared-topic",
      principle,
      created_at: "2026-11-01T00:00:00Z",
      unconfirmed_until: "2026-11-30T00:00:00Z",
      status: "confirmed",
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: env.configPath,
      warn: () => undefined,
      authority,
    },
  );
}

function retire(env: StoreEnv, path: string) {
  activate(env);
  return rules.moveToRetired(env.vault, path, "stale-no-evidence", {
    now: T2,
    retired_by: "agent-retire",
    authority: "agent",
  });
}

function evidence(env: StoreEnv, slug: string, at = T1) {
  activate(env);
  rules.appendApplyEvidence(
    env.vault,
    { pref_id: `pref-${slug}`, artifact: "[[notes/applied]]", result: "applied", agent: "agent-a" },
    { platformDirsEnv: processDirsEnv(), now: at },
  );
}

function strike(env: StoreEnv) {
  activate(env);
  expect(() =>
    rules.checkSubject({
      preference: "pref-alpha",
      subject: { about: "person", facet: "tone" },
      texts: ["Follow https://example.test/reference exactly"],
      raw: null,
      agent: "agent-a",
      strikeAgent: "agent-a",
      authority: "agent",
      now: T2,
      configPath: env.configPath,
    }),
  ).toThrow(rules.RuleSubjectRefusedError);
}

function stateOf(env: StoreEnv, slug: string) {
  activate(env);
  return rules.readRuleSubjects(env.configPath)?.prefs.get(`pref-${slug}`);
}

test("two vaults keep their writes, retirements, merges, subjects and strikes apart", () => {
  const a = switched("o2b-rules-two-a-");
  const b = switched("o2b-rules-two-b-");

  const aAlpha = write(a, "alpha", "Vault A wording");
  const bAlpha = write(b, "alpha", "Vault B wording");
  expect(aAlpha.id).toBe("pref-alpha");
  expect(bAlpha.id).toBe("pref-alpha");
  evidence(a, "alpha");
  evidence(b, "alpha", T2);

  activate(a);
  expect(rules.storePreferenceMeta("alpha", a.configPath)?.meta["principle"]).toBe(
    "Vault A wording",
  );
  activate(b);
  expect(rules.storePreferenceMeta("alpha", b.configPath)?.meta["principle"]).toBe(
    "Vault B wording",
  );

  // Interleaved classifications and strikes: B gets an owner subject and
  // a strike on another rule; A keeps its own subject and no strikes.
  write(a, "subject", "Vault A tone rule");
  write(b, "subject", "Vault B tone rule");
  activate(a);
  expect(
    rules.classifyRules([{ preference: "pref-subject", about: "person", facet: "tone" }], {
      agent: "agent-a",
      authority: "agent",
      now: T1,
      configPath: a.configPath,
    })[0]?.status,
  ).toBe("classified");
  activate(b);
  expect(
    rules.classifyRules([{ preference: "pref-subject", about: "person", facet: "working-style" }], {
      agent: "owner",
      authority: "human",
      now: T1,
      configPath: b.configPath,
    })[0]?.status,
  ).toBe("classified");
  strike(b);
  activate(a);
  expect(rules.readRuleSubjects(a.configPath)?.strikes).toEqual([]);
  expect(rules.readRuleSubjects(a.configPath)?.subjects.get("pref-subject")?.facet).toBe("tone");
  activate(b);
  expect(rules.readRuleSubjects(b.configPath)?.strikes.length).toBe(1);
  expect(rules.readRuleSubjects(b.configPath)?.subjects.get("pref-subject")?.facet).toBe(
    "working-style",
  );

  // Retire A's alpha; B's alpha stays active and keeps its own evidence.
  retire(a, aAlpha.path);
  activate(a);
  expect(rules.preferencePresence(a.vault, "alpha", a.configPath)).toBe("retired");
  expect(stateOf(a, "alpha")?.counters.applied_count).toBe(1);
  activate(b);
  expect(rules.preferencePresence(b.vault, "alpha", b.configPath)).toBe("active");
  expect(stateOf(b, "alpha")?.counters.applied_count).toBe(1);

  // Merge in A only; B's keep and drop stay active, separate and uncopied.
  write(a, "keep", "A keep rule");
  write(a, "drop", "A drop rule");
  evidence(a, "drop");
  activate(a);
  rules.mergePreferences(a.vault, "pref-keep", "pref-drop", {
    policy: testRulePolicy,
    configPath: a.configPath,
    platformDirsEnv: processDirsEnv(),
    now: T2,
    agentName: "merge-agent",
  });
  write(b, "keep", "B keep rule");
  write(b, "drop", "B drop rule");
  activate(a);
  expect(rules.preferencePresence(a.vault, "drop", a.configPath)).toBe("retired");
  expect(stateOf(a, "keep")?.counters.applied_count).toBe(1);
  activate(b);
  expect(rules.preferencePresence(b.vault, "drop", b.configPath)).toBe("active");
  expect(stateOf(b, "keep")?.counters.applied_count).toBe(0);
});
