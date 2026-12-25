/**
 * The seven promises of `docs/modules/core/rules.md` through the module's
 * door: temporary stores, explicit instants, and the store-only writers
 * that hold the lifecycle records. The chain walk is taken from the door
 * of the module that declares it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { openRules } from "../../src/core/rules/index.ts";
import { resolveChainTip } from "../../src/core/paths/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { LIFECYCLE_HOST } from "../helpers/lifecycle-host.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

const rules = await openRules().groups("evidence", "lifecycle", "preferences", "subjects");

const T1 = new Date("2026-11-02T10:00:00.000Z");
const T2 = new Date("2026-11-03T10:00:00.000Z");
const DAY = 86_400_000;

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function switched(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix, { dualWrite: false });
  switchDevice(env.storeRoot);
  return env;
}

function prefInput(slug: string, principle: string, extra: Record<string, unknown> = {}) {
  return {
    slug,
    topic: "shared-topic",
    principle,
    created_at: "2026-11-01T00:00:00Z",
    unconfirmed_until: "2026-11-30T00:00:00Z",
    status: "confirmed" as const,
    evidenced_by: [],
    ...extra,
  };
}

function write(
  e: StoreEnv,
  slug: string,
  principle: string,
  authority: "agent" | "human" = "agent",
  overwrite = false,
  extra: Record<string, unknown> = {},
) {
  return rules.writePreference(e.vault, prefInput(slug, principle, extra), {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: e.configPath,
    warn: () => undefined,
    authority,
    ...(overwrite ? { overwrite: true } : {}),
  });
}

function retire(
  e: StoreEnv,
  writtenPath: string,
  reason: "stale-no-evidence" | "user-rejected",
  authority: "agent" | "human" = "agent",
) {
  return rules.moveToRetired(e.vault, writtenPath, reason, {
    now: T2,
    retired_by: "agent-retire",
    authority,
    ...(reason === "user-rejected" ? { user_rejected_reason: "owner rejected" } : {}),
  });
}

function prefState(e: StoreEnv, slug: string) {
  return rules.readRuleSubjects(e.configPath)?.prefs.get(`pref-${slug}`);
}

function evidence(e: StoreEnv, slug: string, result: "applied" | "violated" = "applied", at = T1) {
  rules.appendApplyEvidence(
    e.vault,
    { pref_id: `pref-${slug}`, artifact: "[[notes/applied]]", result, agent: "evidence-agent" },
    { platformDirsEnv: processDirsEnv(), now: at },
  );
}

function appendEvent(
  e: StoreEnv,
  kind: string,
  body: Record<string, unknown>,
  partition: "shared" | "private" = "shared",
) {
  appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
    partition,
    stream: "events",
    kind,
    agent: "agent-a",
    body,
  });
}

describe("promise 1: retiring keeps the rule and keeps it retired", () => {
  test("a retirement keeps the words and evidence, and only a create starts a new life", () => {
    const e = switched("o2b-rules-p1-");
    const written = write(e, "keep", "Keep notes concise and plain");
    evidence(e, "keep");
    retire(e, written.path, "stale-no-evidence");
    expect(rules.preferencePresence(e.vault, "keep", e.configPath)).toBe("retired");
    const meta = rules.storePreferenceMeta("keep", e.configPath);
    expect(meta?.retired).toBe(true);
    expect(meta?.meta["principle"]).toBe("Keep notes concise and plain");
    expect(Number(meta?.meta["_applied_count"])).toBe(1);
    expect(rules.loadPreference(e.vault, "keep", { configPath: e.configPath })).toBeNull();

    write(e, "keep", "A fresh wording", "agent", false);
    expect(rules.preferencePresence(e.vault, "keep", e.configPath)).toBe("active");
    expect(rules.storePreferenceMeta("keep", e.configPath)?.meta["principle"]).toBe(
      "A fresh wording",
    );
  });

  test("an owner's rejection stays retired over a later create", () => {
    const e = switched("o2b-rules-p1-owner-");
    const written = write(e, "owned", "Original owner rejected words");
    retire(e, written.path, "user-rejected", "human");
    write(e, "owned", "Another wording", "agent", false);
    expect(rules.preferencePresence(e.vault, "owned", e.configPath)).toBe("retired");
    expect(rules.storePreferenceMeta("owned", e.configPath)?.meta["retired_reason"]).toBe(
      "user-rejected",
    );
  });
});

describe("promise 2: the owner's decision stands", () => {
  test("owner words and status win over later agent writes", () => {
    const e = switched("o2b-rules-p2-words-");
    write(e, "words", "Agent wording");
    write(e, "words", "Owner wording exactly", "human", true);
    write(e, "words", "Later agent wording", "agent", true);
    expect(prefState(e, "words")?.fields["principle"]).toBe("Owner wording exactly");

    write(e, "state", "Agent rule");
    const active = write(e, "state", "Agent rule two", "agent", true);
    retire(e, active.path, "user-rejected", "human");
    write(e, "state", "Agent tries again", "agent", true);
    expect(rules.preferencePresence(e.vault, "state", e.configPath)).toBe("retired");
    expect(rules.storePreferenceMeta("state", e.configPath)?.meta["retired_reason"]).toBe(
      "user-rejected",
    );
  });

  test("owner subject classification answers owner-holds to an agent", () => {
    const e = switched("o2b-rules-p2-subject-");
    write(e, "subject", "A rule about the owner's tone");
    expect(
      rules.classifyRules([{ preference: "pref-subject", about: "person", facet: "tone" }], {
        agent: "owner",
        authority: "human",
        now: T1,
        configPath: e.configPath,
      })[0]?.status,
    ).toBe("classified");
    expect(
      rules.classifyRules(
        [{ preference: "pref-subject", about: "person", facet: "working-style" }],
        {
          agent: "agent-a",
          authority: "agent",
          now: T2,
          configPath: e.configPath,
        },
      )[0]?.status,
    ).toBe("owner-holds");
    const subject = rules.readRuleSubjects(e.configPath)?.subjects.get("pref-subject");
    expect(subject?.authority).toBe("human");
    expect(subject?.facet).toBe("tone");
  });
});

describe("promise 3: a merge copies each evidence record once", () => {
  test("a merge copies the dropped evidence once and retires the dropped rule", () => {
    const e = switched("o2b-rules-p3-");
    write(e, "keep", "Keep the canonical words");
    write(e, "drop", "Drop these words", "agent", false);
    evidence(e, "drop");
    evidence(e, "drop", "violated", T2);
    rules.mergePreferences(e.vault, "pref-keep", "pref-drop", {
      policy: testRulePolicy,
      configPath: e.configPath,
      platformDirsEnv: processDirsEnv(),
      now: T2,
      agentName: "merge-agent",
    });
    const keep = prefState(e, "keep");
    expect(keep?.counters.applied_count).toBe(1);
    expect(keep?.counters.violated_count).toBe(1);
    const copies = keep?.history.filter((r) => r.kind === "preference-evidence") ?? [];
    expect(copies).toHaveLength(2);
    const dropEvidence = (prefState(e, "drop")?.history ?? [])
      .filter((r) => r.kind === "preference-evidence")
      .map((r) => r.id);
    expect(dropEvidence).toHaveLength(2);
    expect(copies.map((r) => r.body["merged_from"]).toSorted()).toEqual(dropEvidence.toSorted());
    expect(rules.preferencePresence(e.vault, "drop", e.configPath)).toBe("retired");
    expect(() =>
      rules.mergePreferences(e.vault, "pref-keep", "pref-drop", {
        policy: testRulePolicy,
        configPath: e.configPath,
        platformDirsEnv: processDirsEnv(),
        now: T2,
        agentName: "merge-agent",
      }),
    ).toThrow(rules.BrainMergeError);
  });

  test("a merge that would leave a number out is refused until the caller accepts it", () => {
    const e = switched("o2b-rules-promise-3-details-");
    write(e, "keep", "Keep these words");
    write(e, "drop", "Keep these 25 words");
    const merge = (dropDetails: boolean) =>
      rules.mergePreferences(e.vault, "pref-keep", "pref-drop", {
        policy: testRulePolicy,
        configPath: e.configPath,
        platformDirsEnv: processDirsEnv(),
        now: T2,
        agentName: "merge-agent",
        dropDetails,
      });
    const before = treeBytes([e.vault, e.storeRoot]);
    expect(() => merge(false)).toThrow(rules.BrainMergeError);
    expect(treeBytes([e.vault, e.storeRoot])).toEqual(before);
    expect(merge(true).dropped_details).toEqual(["25"]);
    expect(rules.preferencePresence(e.vault, "drop", e.configPath)).toBe("retired");
  });
});

describe("promise 4: a chain walk names a live tip only when it is one", () => {
  test("resolved, dangling, cyclic and depth-limited chains report their exact result", () => {
    const chain = new Map([
      ["A", { supersededBy: "B" }],
      ["B", { supersededBy: "C" }],
      ["C", { supersededBy: null }],
    ]);
    const lookup = (link: string) => chain.get(link) ?? null;
    expect(resolveChainTip("A", lookup)).toEqual({
      tip: "C",
      steps: 2,
      cycle: false,
      resolvedAll: true,
    });
    expect(resolveChainTip("A", (link) => (link === "A" ? { supersededBy: "B" } : null))).toEqual({
      tip: "B",
      steps: 1,
      cycle: false,
      resolvedAll: false,
    });
    const cycle = (link: string) =>
      link === "A" ? { supersededBy: "B" } : link === "B" ? { supersededBy: "A" } : null;
    expect(resolveChainTip("A", cycle)).toEqual({
      tip: "B",
      steps: 1,
      cycle: true,
      resolvedAll: true,
    });
    expect(resolveChainTip("A", lookup, { maxDepth: 1 })).toEqual({
      tip: "B",
      steps: 1,
      cycle: true,
      resolvedAll: true,
    });
  });

  test("supersede writes the pointer through the door and the walk follows it", () => {
    const e = switched("o2b-rules-p4-");
    const first = write(e, "first", "The predecessor rule");
    write(e, "second", "The successor rule");
    rules.supersede({
      policy: testRulePolicy,
      host: LIFECYCLE_HOST,
      vault: e.vault,
      predecessor: `Brain/preferences/pref-first.md`,
      successor: "pref-second",
      reason: "replaced by a shorter rule",
      agent: "agent-a",
      now: T2,
      configPath: e.configPath,
    });
    expect(first.id).toBe("pref-first");
    const lookup = rules.buildChainLookup(e.vault);
    expect(resolveChainTip("pref-first", lookup)).toEqual({
      tip: "pref-second",
      steps: 1,
      cycle: false,
      resolvedAll: true,
    });
  });
});

describe("promise 5: a state record carries no words and never makes a rule exist", () => {
  test("rule state fields hold state only and the state record precedes its source", () => {
    const e = switched("o2b-rules-p5-");
    write(e, "state", "Words of the source rule");
    expect(
      rules.ruleStateFields({
        status: "retired",
        principle: "must not pass",
        retired_at: "2026-11-02T10:00:00.000Z",
      }),
    ).toEqual({ status: "retired", retired_at: "2026-11-02T10:00:00.000Z" });
    const records = rules.withRuleState(
      "pref-state",
      [
        {
          stream: "events",
          kind: "preference-set",
          agent: "agent-a",
          body: {
            authority: "agent",
            preference: "pref-state",
            fields: { status: "retired", principle: "Words of the new life" },
          },
          private: true,
        },
      ],
      e.configPath,
    );
    expect(records.length).toBe(2);
    expect(records[0]?.body["state_only"]).toBe(true);
    expect(records[0]?.body["fields"]).toEqual({ status: "retired" });
    expect(records[1]?.body["state_only"]).toBeUndefined();
    expect(records[1]?.body["fields"]).toMatchObject({ principle: "Words of the new life" });
  });

  test("a state record alone does not create a rule, and a removal keeps a rule gone", () => {
    const e = switched("o2b-rules-p5-fold-");
    appendEvent(e, "preference-set", {
      authority: "agent",
      preference: "pref-ghost",
      fields: { status: "confirmed", principle: "Ghost words", state_only: true },
      state_only: true,
    });
    expect(rules.preferencePresence(e.vault, "ghost", e.configPath)).toBe("absent");
    expect(rules.storePreferenceMeta("ghost", e.configPath)).toBeNull();

    write(e, "removed", "A rule that will be removed");
    appendEvent(e, "preference-remove", { authority: "human", preference: "pref-removed" });
    appendEvent(e, "preference-set", {
      authority: "human",
      preference: "pref-removed",
      fields: { status: "confirmed" },
      state_only: true,
    });
    expect(rules.preferencePresence(e.vault, "removed", e.configPath)).toBe("absent");
  });
});

describe("promise 6: the strike gate refuses at its documented window and limit", () => {
  const at = T2.getTime();
  const iso = (ms: number) => new Date(ms).toISOString();
  function strike(e: StoreEnv, offsetMs: number, agent = "agent-a") {
    appendEvent(e, "rule-strike", {
      authority: "agent",
      agent,
      preference: "pref-person",
      reason: "misfiled person rule",
      at: iso(at + offsetMs),
    });
  }
  function gate(e: StoreEnv, extra: Partial<Parameters<typeof rules.checkSubject>[0]> = {}) {
    return rules.checkSubject({
      preference: "pref-person",
      subject: { about: "person", facet: "tone" },
      texts: ["A durable rule about the person"],
      raw: null,
      agent: "agent-a",
      strikeAgent: "agent-a",
      authority: "agent",
      now: T2,
      configPath: e.configPath,
      ...extra,
    });
  }

  test("three strikes 30 days old, one day after the write and at the write refuse it", () => {
    const e = switched("o2b-rules-p6-gated-");
    write(e, "person", "A rule about the owner's tone");
    strike(e, -30 * DAY);
    strike(e, -29 * DAY);
    expect(() => gate(e)).not.toThrow();
    strike(e, 1 * DAY);
    expect(() => gate(e)).toThrow(rules.RuleSubjectRefusedError);
    try {
      gate(e);
      throw new Error("the gated write was accepted");
    } catch (err) {
      expect(err).toBeInstanceOf(rules.RuleSubjectRefusedError);
      expect((err as InstanceType<typeof rules.RuleSubjectRefusedError>).code).toBe(
        "person_rule_gated",
      );
      expect((err as Error).message).toContain(rules.strikeGateRemedy(3));
    }
  });

  test("a strike 31 days old or after one day is outside the window, and the identity is the strikeAgent", () => {
    const e = switched("o2b-rules-p6-window-");
    write(e, "person", "A rule about the owner's tone");
    strike(e, -31 * DAY);
    strike(e, -30 * DAY);
    strike(e, 1 * DAY + 1);
    expect(() => gate(e)).not.toThrow();
    strike(e, 0);
    expect(() => gate(e)).not.toThrow();
    strike(e, 0);
    expect(() => gate(e, { agent: "supplied-name", strikeAgent: "agent-b" })).not.toThrow();
    expect(() => gate(e, { agent: "supplied-name", strikeAgent: "agent-a" })).toThrow(
      rules.RuleSubjectRefusedError,
    );
  });

  test("the owner's write, an owner classification and an equal classification are not refused", () => {
    const e = switched("o2b-rules-p6-owner-");
    write(e, "person", "A rule about the owner's tone");
    expect(
      rules.classifyRules([{ preference: "pref-person", about: "person", facet: "tone" }], {
        agent: "agent-a",
        authority: "agent",
        now: T1,
        configPath: e.configPath,
      })[0]?.status,
    ).toBe("classified");
    for (const offset of [-9 * DAY, -8 * DAY, -7 * DAY]) strike(e, offset);
    expect(
      rules.classifyRules([{ preference: "pref-person", about: "person", facet: "tone" }], {
        agent: "agent-a",
        authority: "agent",
        now: T2,
        configPath: e.configPath,
      })[0]?.status,
    ).toBe("unchanged");
    expect(() => gate(e, { authority: "human", agent: "owner" })).not.toThrow();
    expect(rules.holdBackMisfiled({ now: T2, configPath: e.configPath, dryRun: true })).toEqual([]);
    expect(
      rules.classifyRules(
        [{ preference: "pref-person", about: "person", facet: "working-style" }],
        {
          agent: "agent-a",
          authority: "agent",
          now: T2,
          configPath: e.configPath,
        },
      )[0]?.status,
    ).toBe("refused");
    expect(
      rules.classifyRules([{ preference: "pref-person", about: "person", facet: "tone" }], {
        agent: "owner",
        authority: "human",
        now: T1,
        configPath: e.configPath,
      })[0]?.status,
    ).toBe("classified");
    expect(
      rules.classifyRules(
        [{ preference: "pref-person", about: "person", facet: "working-style" }],
        {
          agent: "agent-a",
          authority: "agent",
          now: T2,
          configPath: e.configPath,
        },
      )[0]?.status,
    ).toBe("owner-holds");
  });
});

describe("a writer named without its policy operations", () => {
  test("refuses by the option's name before any write", () => {
    const e = switched("o2b-rules-no-policy-");
    const omitted = {
      platformDirsEnv: processDirsEnv(),
      configPath: e.configPath,
    } as unknown as Parameters<typeof rules.writePreference>[2];
    expect(() =>
      rules.writePreference(e.vault, prefInput("no-policy", "Name the policy."), omitted),
    ).toThrow(
      new TypeError(
        "writePreference requires its policy operations from the caller; missing the policy option",
      ),
    );
    expect(rules.preferencePresence(e.vault, "no-policy", e.configPath)).toBe("absent");
  });

  /** The members the preference writer reads from its policy. */
  const PREFERENCE_MEMBERS = [
    "loadIntegrityConfigForWrite",
    "loadIntegrityConfigSafe",
    "loadPermissionsDocumentFor",
    "appendDecisionLedger",
    "loadSchemaPack",
    "mergeFrontmatterTiered",
    "FrontmatterTierConflictError",
  ] as const;

  /** The members the merge reads, itself and through the writers it calls. */
  const MERGE_MEMBERS = [
    "buildEntityIndex",
    "guardEntityMerge",
    ...PREFERENCE_MEMBERS,
    "loadBrainConfig",
    "loadGuardrailsConfigSafe",
  ] as const;

  for (const member of PREFERENCE_MEMBERS) {
    test(`writePreference refuses a policy without ${member} and writes nothing`, () => {
      const e = switched(`o2b-rules-partial-write-${member.toLowerCase()}-`);
      const before = treeBytes([e.vault, e.storeRoot]);
      const partial = {
        ...testRulePolicy,
        [member]: undefined,
      } as unknown as typeof testRulePolicy;
      expect(() =>
        rules.writePreference(e.vault, prefInput("partial", "Name every member."), {
          policy: partial,
          platformDirsEnv: processDirsEnv(),
          configPath: e.configPath,
          warn: () => undefined,
          overwrite: true,
        }),
      ).toThrow(
        new TypeError(
          `writePreference requires the policy operation ${member} from the caller; it is missing or not a function`,
        ),
      );
      expect(treeBytes([e.vault, e.storeRoot])).toEqual(before);
      expect(rules.preferencePresence(e.vault, "partial", e.configPath)).toBe("absent");
    });
  }

  for (const member of MERGE_MEMBERS) {
    test(`mergePreferences refuses a policy without ${member} and writes nothing`, () => {
      const e = switched(`o2b-rules-partial-merge-${member.toLowerCase()}-`);
      write(e, "keep", "Keep the canonical words");
      write(e, "drop", "Drop these words");
      const before = treeBytes([e.vault, e.storeRoot]);
      const partial = {
        ...testRulePolicy,
        [member]: "not an operation",
      } as unknown as typeof testRulePolicy;
      expect(() =>
        rules.mergePreferences(e.vault, "pref-keep", "pref-drop", {
          policy: partial,
          configPath: e.configPath,
          platformDirsEnv: processDirsEnv(),
          now: T2,
          agentName: "merge-agent",
        }),
      ).toThrow(
        new TypeError(
          `mergePreferences requires the policy operation ${member} from the caller; it is missing or not a function`,
        ),
      );
      expect(treeBytes([e.vault, e.storeRoot])).toEqual(before);
      expect(rules.preferencePresence(e.vault, "drop", e.configPath)).toBe("active");
    });
  }
});

/** Every file under the given roots with its bytes, keyed by its path. */
function treeBytes(roots: ReadonlyArray<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const rel of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      const path = join(root, rel);
      if (statSync(path).isFile()) out[path] = readFileSync(path).toString("base64");
    }
  }
  return out;
}
