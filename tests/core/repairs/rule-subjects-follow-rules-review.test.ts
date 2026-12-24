/**
 * The edges of re-homing a rule's subject (`rule-subjects-follow-rules`)
 * and of writing one where the pages read it:
 *
 *  - an agent's classification is "unchanged" only when the whole store
 *    already folds it, not only `shared`;
 *  - a project named only inside the `<private>` region of a feedback
 *    write stays out of `shared`, also after a pass;
 *  - a copy is ordered by the subject it copies, so a classification
 *    stamped later that arrives after the copy still wins;
 *  - a copied hold holds only the copy of the subject it judged;
 *  - a hold that arrives after its subject was copied, or a copy an
 *    interrupted pass left without its hold, is held at the next pass;
 *  - the owner's work never crowds a pass out of the rules it can repair;
 *  - an undo that voids an original takes back its copy, whichever run
 *    the selection named.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { classifyRules } from "../../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../../src/core/rules/rule-subject-store.ts";
import { checkSubject, recordSubject } from "../../../src/core/rules/rule-subject-write.ts";
import { repairKey } from "../../../src/core/repairs/records.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { MAX_TARGETS_PER_PASS, runRepairs } from "../../../src/core/repairs/runner.ts";
import {
  RULE_SUBJECTS_FOLLOW_RULES_RULE,
  ruleSubjectsFollowRulesRule,
} from "../../../src/core/repairs/rules/rule-subjects-follow-rules.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import type { RecordBody, StoreRecord } from "../../../src/core/store-engine/index.ts";
import { shardMonth, shardPath } from "../../../src/core/store/store-paths.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { rec } from "../store/fixtures/fold-records.ts";
import { records, repairsOn } from "./helpers.ts";
import { page, render, section, seedRules, subjectAs263 } from "./long-lived-brain.ts";

const SUBJECT_RULE = "rules-without-subject";

let env: StoreEnv;
let store: StoreHandle;
let restore: () => void;
let clock = Date.now();
const now = () => (clock += 1000);

beforeEach(() => {
  env = makeStoreEnv("o2b-follow-rules-review-", {
    legacyTree: false,
    dualWrite: false,
  });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  restore = repairsOn();
  clock = Date.now();
});

afterEach(() => {
  restore();
  env.cleanup();
});

function pass() {
  return runRepairs({
    store,
    rules: REPAIR_RULES,
    budgetMs: 60_000,
  }).results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!;
}

/** The one subject record of `preference` in `partition`. */
function subjectIn(partition: "shared" | "private", preference: string): StoreRecord[] {
  return records(store, partition).filter(
    (r) => r.kind === "rule-subject" && r.body["preference"] === preference,
  );
}

/**
 * A record another machine stamped at `ms`, delivered into this store's
 * `partition` as that machine's own shard line, as a sync delivers it:
 * an append through this process always stamps after what it read.
 */
function delivered(
  partition: "shared" | "private",
  ms: number,
  kind: string,
  body: RecordBody,
): StoreRecord {
  const record = rec({
    physical: ms,
    device: "dev-old",
    kind,
    body,
    agent: "agent-old",
  });
  const path = shardPath(env.storeRoot, partition, { stream: "events" }, "dev-old", shardMonth(ms));
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}

/** A private hold of subject record `subject` of rule `preference`. */
function quarantineOf(preference: string, subject: string): AppendInput {
  return {
    partition: "private",
    stream: "events",
    kind: "rule-subject-quarantine",
    agent: "t",
    body: { authority: "agent", preference, subject, reason: "it holds a link" },
  };
}

/** A confirmed version of rule `id` in `partition`. */
function version(partition: "shared" | "private", id: string): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: {
      authority: "agent",
      preference: id,
      fields: { principle: `Rule ${id}.`, status: "confirmed" },
    },
  };
}

describe("an agent's classification is unchanged only where the whole store folds it", () => {
  test("an older shared answer does not hide a later private one", () => {
    seedRules(store, [{ id: "pref-logs", principle: "Keep the logs short.", in: "both" }]);
    appendRecords(store, [
      subjectAs263("shared", "pref-logs", { about: "environment" }, "agent", null),
    ]);
    appendRecords(store, [
      subjectAs263("private", "pref-logs", { about: "person", facet: "tone" }, "agent", null),
    ]);
    const [out] = classifyRules([{ preference: "pref-logs", about: "environment" }], {
      agent: "agent-b",
      authority: "agent",
      now: new Date(),
    });
    expect(out!.status).toBe("classified");
    expect(readRuleSubjects()!.subjects.get("pref-logs")?.about).toBe("environment");
    pass();
    render(store, env.parent, now);
    expect(page(env.parent, "about-me.md")).not.toContain("Keep the logs short.");
    expect(section(page(env.parent, "rules.md"), "Tools, models, accounts and machines")).toEqual([
      "Keep the logs short.",
    ]);
  });
});

describe("a project named only in a private region stays out of shared", () => {
  test("a feedback write's private project of a shared rule is written to private and never copied", () => {
    seedRules(store, [{ id: "pref-p", principle: "Keep the notes short.", in: "shared" }]);
    const write = {
      preference: "pref-p",
      subject: { about: "project" as const, project: "Hidden Lab" },
      texts: ["<private>Hidden Lab</private> notes stay short.", "p", ""],
      raw: null,
      agent: "agent-a",
      authority: "agent" as const,
      now: new Date(),
    };
    recordSubject(write, checkSubject(write));
    expect(JSON.stringify(records(store, "shared"))).not.toContain("Hidden Lab");
    expect(subjectIn("private", "pref-p").length).toBe(1);
    const result = pass();
    expect(result.wrote).toBe(0);
    expect(result.work).toEqual([expect.objectContaining({ target: "pref:pref-p", who: "owner" })]);
    expect(JSON.stringify(records(store, "shared")).toLowerCase()).not.toContain("hidden");
  });

  test("a subject 2.6.3 wrote to private whose project no shared record names is not copied", () => {
    seedRules(store, [{ id: "pref-q", principle: "Keep the board tidy.", in: "both" }]);
    appendRecords(store, [
      subjectAs263(
        "private",
        "pref-q",
        { about: "project", project: "Quiet Venture" },
        "agent",
        null,
      ),
    ]);
    expect(pass().wrote).toBe(0);
    expect(JSON.stringify(records(store, "shared")).toLowerCase()).not.toContain("quiet");
  });

  test("a feedback write without a private region still places a project subject in shared", () => {
    seedRules(store, [{ id: "pref-r", principle: "Keep the Atlas notes short.", in: "shared" }]);
    const write = {
      preference: "pref-r",
      subject: { about: "project" as const, project: "Atlas" },
      texts: ["Keep the Atlas notes short.", "r", ""],
      raw: null,
      agent: "agent-a",
      authority: "agent" as const,
      now: new Date(),
    };
    recordSubject(write, checkSubject(write));
    expect(subjectIn("shared", "pref-r").length).toBe(1);
  });
});

describe("a copy is ordered by the subject it copies", () => {
  test("a classification stamped after the original that arrives after the copy wins", () => {
    seedRules(store, [{ id: "pref-s", principle: "Lead with the result.", in: "both" }]);
    const [original] = appendRecords(store, [
      subjectAs263("private", "pref-s", { about: "person", facet: "tone" }, "agent", null),
    ]);
    // The copy is written at the pass, well after the stamp below.
    Bun.sleepSync(50);
    expect(pass().wrote).toBe(1);
    // An older, disconnected machine classified the rule after the original, before the pass.
    const later = Number(original!.record.hlc.split(".")[0]) + 1;
    delivered("private", later, "rule-subject", {
      authority: "agent",
      preference: "pref-s",
      about: "environment",
    });
    expect(readRuleSubjects()!.subjects.get("pref-s")?.about).toBe("environment");
    pass();
    render(store, env.parent, now);
    expect(page(env.parent, "about-me.md")).not.toContain("Lead with the result.");
    expect(section(page(env.parent, "rules.md"), "Tools, models, accounts and machines")).toEqual([
      "Lead with the result.",
    ]);
  });

  test("a copy and its original do not trade places: a second pass writes nothing", () => {
    seedRules(store, [{ id: "pref-t", principle: "Ask before widening the scope.", in: "both" }]);
    appendRecords(store, [
      subjectAs263("private", "pref-t", { about: "person", facet: "working-style" }, "agent", null),
    ]);
    expect(pass().wrote).toBe(1);
    const winner = readRuleSubjects()!.subjects.get("pref-t")!;
    expect(subjectIn("shared", "pref-t").map((r) => r.id)).toEqual([winner.recordId]);
    expect(pass().wrote).toBe(0);
  });
});

/** A rule with a private agent subject held back by a private quarantine. */
function heldRule(preference: string, principle: string): StoreRecord {
  seedRules(store, [{ id: preference, principle, in: "both" }]);
  const [subject] = appendRecords(store, [
    subjectAs263("private", preference, { about: "person", facet: "tone" }, "agent", null),
  ]);
  appendRecords(store, [quarantineOf(preference, subject!.record.id)]);
  return subject!.record;
}

describe("holds of copies", () => {
  test("a copied hold does not hold a newer copy of another classification", () => {
    heldRule("pref-u", "Use a warm voice.");
    pass();
    // A newer, unheld classification arrives in private from an older machine.
    appendRecords(store, [
      subjectAs263(
        "private",
        "pref-u",
        { about: "person", facet: "working-style" },
        "agent",
        null,
        "agent-old",
      ),
    ]);
    pass();
    render(store, env.parent, now);
    expect(section(page(env.parent, "about-me.md"), "How you work")).toEqual(["Use a warm voice."]);
  });

  test("a hold that arrives after its subject was copied holds the copy at the next pass", () => {
    seedRules(store, [{ id: "pref-v", principle: "Keep a calm voice.", in: "both" }]);
    const [subject] = appendRecords(store, [
      subjectAs263("private", "pref-v", { about: "person", facet: "tone" }, "agent", null),
    ]);
    expect(pass().wrote).toBe(1);
    // An older machine's later check held the original back; it syncs after the copy.
    appendRecords(store, [quarantineOf("pref-v", subject!.record.id)]);
    pass();
    render(store, env.parent, now);
    expect(page(env.parent, "about-me.md")).not.toContain("Keep a calm voice.");
    expect(readRuleSubjects()!.placement.sharedSubjects.get("pref-v")?.quarantine).not.toBeNull();
  });

  test("a copy an interrupted pass left without its hold is held at the next pass", () => {
    const original = heldRule("pref-w", "Keep a dry voice.");
    // What a pass cut off between the copy and its hold leaves in shared.
    const target = "pref:pref-w";
    appendRecords(store, [
      {
        partition: "shared",
        stream: "events",
        kind: "rule-subject",
        agent: "open-second-brain-repair",
        body: {
          authority: "product",
          preference: "pref-w",
          about: "person",
          facet: "tone",
          moved: { authority: "agent", agent: "agent-a", at: original.hlc },
          repair: {
            rule: RULE_SUBJECTS_FOLLOW_RULES_RULE,
            version: "2.6.4",
            run: "run-cut",
            key: repairKey(RULE_SUBJECTS_FOLLOW_RULES_RULE, target),
            target,
          },
        },
      },
    ]);
    pass();
    render(store, env.parent, now);
    expect(page(env.parent, "about-me.md")).not.toContain("Keep a dry voice.");
  });

  test("a plan writes a copy's hold before the copy", () => {
    heldRule("pref-x", "Keep a bright voice.");
    const all = [...records(store, "shared"), ...records(store, "private")];
    const privateIds = new Set(records(store, "private").map((r) => r.id));
    const state = {
      store: { records: all, privateIds, exempt: () => false },
    } as unknown as Parameters<typeof ruleSubjectsFollowRulesRule.detect>[0];
    const violations = ruleSubjectsFollowRulesRule.detect(state);
    const plan = ruleSubjectsFollowRulesRule.plan(violations, {
      runId: "r",
      now: Date.now(),
      state,
    } as unknown as Parameters<typeof ruleSubjectsFollowRulesRule.plan>[1]);
    expect(plan.records.map((r) => r.kind)).toEqual(["rule-subject-quarantine", "rule-subject"]);
  });
});

describe("the owner's work never crowds out the rules a pass can repair", () => {
  test(
    "a rule after more owner-held rules than one pass takes is still carried",
    () => {
      const inputs: AppendInput[] = [];
      for (let i = 0; i < MAX_TARGETS_PER_PASS + 5; i++) {
        const id = `pref-a${String(i).padStart(4, "0")}`;
        inputs.push(version("shared", id), version("private", id));
        inputs.push(
          subjectAs263("private", id, { about: "person", facet: "tone" }, "human", null, "owner"),
        );
      }
      inputs.push(version("shared", "pref-zz"), version("private", "pref-zz"));
      inputs.push(subjectAs263("private", "pref-zz", { about: "environment" }, "agent", null));
      appendRecords(store, inputs);
      const result = pass();
      expect(result.wrote).toBe(1);
      expect(subjectIn("shared", "pref-zz").length).toBe(1);
    },
    { timeout: 60_000 },
  );
});

describe("an undo takes back the copy of every original it voids", () => {
  test("two runs of one target: the undo of the first voids the second's original and its copy", () => {
    seedRules(store, [{ id: "pref-y", principle: "Keep the build logs.", in: "both" }]);
    const target = "pref:pref-y";
    const key = repairKey(SUBJECT_RULE, target);
    appendRecords(store, [
      subjectAs263(
        "private",
        "pref-y",
        { about: "environment" },
        "product",
        { rule: SUBJECT_RULE, run: "run-a", key },
        "open-second-brain-repair",
      ),
    ]);
    appendRecords(store, [
      subjectAs263("private", "pref-y", { about: "person", facet: "working-style" }, "agent", {
        rule: SUBJECT_RULE,
        run: "batch-b",
        key,
      }),
    ]);
    expect(pass().wrote).toBe(1);
    undoRepairs(store, { run: "run-a" }, { agent: "owner" });
    expect(readRuleSubjects()!.subjects.has("pref-y")).toBe(false);
    expect(readRuleSubjects()!.placement.sharedSubjects.has("pref-y")).toBe(false);
  });
});
