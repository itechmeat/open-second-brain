/**
 * The subjects 2.6.3 left in `private` reach the pages: repair rule
 * `rule-subjects-follow-rules` on a store shaped like a long-lived brain
 * (rules with versions in both partitions; subjects in `private` from the
 * 2.6.3 repair, from an agent's batch, from an agent's feedback, one held
 * back), one pass, one render. And the four checks of where a subject
 * lives:
 *
 *  (a) nothing private reaches `shared`: a project name only private
 *      records hold stays out, and the rule waits for the owner;
 *  (b) a machine without `private` computes the same pages;
 *  (c) the owner's classification wins wherever it was written, and is
 *      never copied by the product;
 *  (d) the owner's undo of the 2.6.3 run or of the agent batch takes the
 *      copy back too; the undo of this rule takes back only the copies.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";

import { classifyRules } from "../../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../../src/core/rules/rule-subject-store.ts";
import { repairKey } from "../../../src/core/repairs/records.ts";
import { REPAIR_RULES } from "../../../src/core/repairs/registry.ts";
import { runRepairs } from "../../../src/core/repairs/runner.ts";
import { RULE_SUBJECTS_FOLLOW_RULES_RULE } from "../../../src/core/repairs/rules/rule-subjects-follow-rules.ts";
import { undoRepairs } from "../../../src/core/repairs/undo.ts";
import { appendRecords } from "../../../src/core/store/appender.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { records, repairsOn } from "./helpers.ts";
import {
  page,
  render,
  section,
  seedRules,
  subjectAs263,
  type BrainRule,
} from "./long-lived-brain.ts";

const SUBJECT_RULE = "rules-without-subject";
const PASS_RUN = "run-263-pass";
const BATCH_RUN = "batch-263-agent";

let env: StoreEnv;
let store: StoreHandle;
let restore: () => void;
let clock = Date.now();
const now = () => (clock += 1000);

beforeEach(() => {
  env = makeStoreEnv("o2b-follow-rules-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  restore = repairsOn();
  clock = Date.now();
});

afterEach(() => {
  restore();
  env.cleanup();
});

const RULES: ReadonlyArray<BrainRule> = [
  { id: "pref-brief", principle: "Answer briefly and lead with the result.", in: "both" },
  { id: "pref-ask", principle: "Ask before widening the scope of a task.", in: "both" },
  { id: "pref-voice", principle: "Use a warm voice in replies.", in: "both" },
  { id: "pref-atlas-tag", principle: "In Atlas, tag after the release script.", in: "both" },
  { id: "pref-atlas-notes", principle: "Keep release notes of that site short.", in: "both" },
  { id: "pref-env-logs", principle: "Keep build logs under ~/work/logs/ always.", in: "both" },
  { id: "pref-shared-only", principle: "Say when something is not known.", in: "shared" },
  { id: "pref-private-only", principle: "Back up the archive every night.", in: "private" },
];

function key(preference: string) {
  return repairKey(SUBJECT_RULE, `pref:${preference}`);
}

/** The subjects 2.6.3 wrote on such a store: every one of a rule with private history in `private`. */
function seed263(): void {
  seedRules(store, RULES);
  appendRecords(store, [
    {
      partition: "shared",
      stream: "pulse",
      kind: "pulse-project",
      agent: "t",
      body: { name: "Atlas", key: "atlas" },
    },
    // The 2.6.3 repair filed by shape.
    subjectAs263(
      "private",
      "pref-atlas-tag",
      { about: "project", project: "Atlas" },
      "product",
      { rule: SUBJECT_RULE, run: PASS_RUN, key: key("pref-atlas-tag") },
      "open-second-brain-repair",
    ),
    subjectAs263(
      "private",
      "pref-env-logs",
      { about: "environment" },
      "product",
      { rule: SUBJECT_RULE, run: PASS_RUN, key: key("pref-env-logs") },
      "open-second-brain-repair",
    ),
    // An agent's batch.
    subjectAs263("private", "pref-brief", { about: "person", facet: "tone" }, "agent", {
      rule: SUBJECT_RULE,
      run: BATCH_RUN,
      key: key("pref-brief"),
    }),
    subjectAs263("private", "pref-ask", { about: "person", facet: "working-style" }, "agent", {
      rule: SUBJECT_RULE,
      run: BATCH_RUN,
      key: key("pref-ask"),
    }),
    subjectAs263("private", "pref-atlas-notes", { about: "project", project: "Atlas" }, "agent", {
      rule: SUBJECT_RULE,
      run: BATCH_RUN,
      key: key("pref-atlas-notes"),
    }),
    // An agent's feedback, no repair provenance.
    subjectAs263("private", "pref-voice", { about: "person", facet: "tone" }, "agent", null),
    // A rule that lives only in shared had its subject written there.
    subjectAs263(
      "shared",
      "pref-shared-only",
      { about: "person", facet: "working-style" },
      "agent",
      null,
    ),
    // A private rule's subject stays private.
    subjectAs263("private", "pref-private-only", { about: "environment" }, "agent", null),
  ]);
}

function pass() {
  return runRepairs({ store, rules: REPAIR_RULES, budgetMs: 60_000 });
}

describe("one pass brings the 2.6.3 classifications to the pages", () => {
  test("before the pass the pages miss them; after it About me and rules.md show them", () => {
    seed263();
    render(store, env.parent, now);
    expect(section(page(env.parent, "about-me.md"), "How to talk to you")).toEqual([]);
    expect(section(page(env.parent, "rules.md"), "Not yet classified").length).toBe(6);

    const report = pass();
    const follow = report.results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!;
    expect(follow.error).toBeUndefined();
    expect(follow.wrote).toBe(6);

    render(store, env.parent, now);
    const about = page(env.parent, "about-me.md");
    expect(section(about, "How to talk to you")).toEqual([
      "Answer briefly and lead with the result.",
      "Use a warm voice in replies.",
    ]);
    expect(section(about, "How you work")).toEqual([
      "Ask before widening the scope of a task.",
      "Say when something is not known.",
    ]);
    const rules = page(env.parent, "rules.md");
    expect(section(rules, "Project: Atlas").toSorted()).toEqual([
      "In Atlas, tag after the release script.",
      "Keep release notes of that site short.",
    ]);
    expect(section(rules, "Tools, models, accounts and machines")).toEqual([
      "Keep build logs under ~/work/logs/ always.",
    ]);
    expect(rules).not.toContain("## Not yet classified");
    // The private rule and its subject stay where they were.
    expect(rules).not.toContain("Back up the archive");
    const shared = JSON.stringify(records(store, "shared"));
    expect(shared).not.toContain("pref-private-only");

    // Idempotent: a second pass writes nothing.
    const again = pass().results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!;
    expect(again.wrote).toBe(0);
  });

  test("the copy keeps the original's authority, writer, time and provenance", () => {
    seed263();
    pass();
    const copy = records(store, "shared").find(
      (r) => r.kind === "rule-subject" && r.body["preference"] === "pref-brief",
    )!;
    expect(copy.body["authority"]).toBe("product");
    const moved = copy.body["moved"] as Record<string, unknown>;
    expect(moved["authority"]).toBe("agent");
    expect(moved["agent"]).toBe("agent-a");
    expect(typeof moved["at"]).toBe("string");
    expect((moved["repair"] as Record<string, unknown>)["run"]).toBe(BATCH_RUN);
    const subject = readRuleSubjects()!.subjects.get("pref-brief")!;
    expect([subject.authority, subject.agent]).toEqual(["agent", "agent-a"]);
  });

  test("a held-back person rule is carried with its hold: it stays off About me", () => {
    seed263();
    // The 2.6.3 later check held the private subject back.
    const judged = records(store, "private").find(
      (r) => r.kind === "rule-subject" && r.body["preference"] === "pref-voice",
    )!;
    appendRecords(store, [
      {
        partition: "private",
        stream: "events",
        kind: "rule-subject-quarantine",
        agent: "t",
        body: {
          authority: "agent",
          preference: "pref-voice",
          subject: judged.id,
          reason: "it holds a link",
        },
      },
    ]);
    pass();
    render(store, env.parent, now);
    expect(page(env.parent, "about-me.md")).not.toContain("Use a warm voice");
    expect(page(env.parent, "rules.md")).toContain("## Held back from About me");
    expect(page(env.parent, "rules.md")).toContain("Use a warm voice");
  });
});

describe("(a) nothing private reaches shared", () => {
  test("a project only a private topic names stays private; the rule waits for the owner", () => {
    seedRules(store, [
      { id: "pref-board", principle: "Keep that venture's board tidy.", in: "both" },
    ]);
    appendRecords(store, [
      {
        partition: "private",
        stream: "topics",
        kind: "topic-create",
        agent: "t",
        topic: newUlid(Date.now()),
        body: { authority: "model", title: "Venture", scope: "project:Zeta Venture" },
      },
      subjectAs263(
        "private",
        "pref-board",
        { about: "project", project: "zeta-venture" },
        "agent",
        null,
      ),
    ]);
    const result = pass().results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!;
    expect(result.wrote).toBe(0);
    expect(result.work).toEqual([
      expect.objectContaining({ target: "pref:pref-board", who: "owner" }),
    ]);
    const shared = JSON.stringify(records(store, "shared")).toLowerCase();
    expect(shared).not.toContain("zeta");
    render(store, env.parent, now);
    expect(section(page(env.parent, "rules.md"), "Not yet classified")).toEqual([
      "Keep that venture's board tidy.",
    ]);
  });

  test("a project only the rule's private words name stays private; one its shown words name is carried", () => {
    appendRecords(store, [
      {
        partition: "shared",
        stream: "events",
        kind: "preference-set",
        agent: "t",
        body: {
          authority: "agent",
          preference: "pref-a",
          fields: { principle: "Tag after the script.", status: "confirmed" },
        },
      },
      {
        partition: "private",
        stream: "events",
        kind: "preference-set",
        agent: "t",
        body: {
          authority: "agent",
          preference: "pref-a",
          fields: { principle: "In Orion, tag after the script.", status: "confirmed" },
        },
      },
      {
        partition: "shared",
        stream: "events",
        kind: "preference-set",
        agent: "t",
        body: {
          authority: "agent",
          preference: "pref-b",
          fields: { principle: "In Vega, keep notes short.", status: "confirmed" },
        },
      },
      {
        partition: "private",
        stream: "events",
        kind: "preference-set",
        agent: "t",
        body: {
          authority: "agent",
          preference: "pref-b",
          fields: { principle: "In Vega, keep notes short.", status: "confirmed" },
        },
      },
      subjectAs263("private", "pref-a", { about: "project", project: "Orion" }, "agent", null),
      subjectAs263("private", "pref-b", { about: "project", project: "Vega" }, "agent", null),
    ]);
    pass();
    const shared = JSON.stringify(records(store, "shared"));
    expect(shared).not.toContain("Orion");
    expect(
      records(store, "shared").some(
        (r) => r.kind === "rule-subject" && r.body["project"] === "Vega",
      ),
    ).toBe(true);
  });

  test("a new classification follows the same rule: written where the pages read, private names withheld", () => {
    seedRules(store, [
      { id: "pref-x", principle: "Keep the board tidy.", in: "both" },
      { id: "pref-y", principle: "Keep the board short.", in: "both" },
    ]);
    appendRecords(store, [
      {
        partition: "private",
        stream: "topics",
        kind: "topic-create",
        agent: "t",
        topic: newUlid(Date.now()),
        body: { authority: "model", title: "Hidden", scope: "project:Hidden Lab" },
      },
    ]);
    classifyRules(
      [
        { preference: "pref-x", about: "project", project: "Atlas" },
        { preference: "pref-y", about: "project", project: "Hidden Lab" },
      ],
      { agent: "agent-a", authority: "agent", now: new Date() },
    );
    const shared = records(store, "shared").filter((r) => r.kind === "rule-subject");
    expect(shared.map((r) => r.body["preference"])).toEqual(["pref-x"]);
    const priv = records(store, "private").filter((r) => r.kind === "rule-subject");
    expect(priv.map((r) => r.body["preference"])).toEqual(["pref-y"]);
  });
});

describe("(b) a machine without private computes the same pages", () => {
  test("rendered from a copy of shared alone, the rule pages are byte for byte the same", () => {
    seed263();
    pass();
    classifyRules([{ preference: "pref-atlas-notes", about: "environment" }], {
      agent: "agent-b",
      authority: "agent",
      now: new Date(),
    });
    // A second machine that holds only `shared`, synced before either renders.
    const otherParent = join(env.parent, "other");
    const otherRoot = join(otherParent, "store");
    initStore({ root: otherRoot, partitions: ["shared"] });
    rmSync(partitionDir(otherRoot, "shared"), { recursive: true, force: true });
    cpSync(partitionDir(env.storeRoot, "shared"), partitionDir(otherRoot, "shared"), {
      recursive: true,
    });
    const other = openStore({ root: otherRoot, device: "dev-b" });
    expect(other.partitions.has("private")).toBe(false);
    render(other, otherParent, now);
    render(store, env.parent, now);
    const about = page(env.parent, "about-me.md");
    expect(section(about, "How to talk to you").length).toBe(2);
    expect(page(otherParent, "about-me.md")).toBe(about);
    expect(page(otherParent, "rules.md")).toBe(page(env.parent, "rules.md"));
  });
});

describe("(c) the owner's classification wins wherever it was written", () => {
  test("the product never copies it; the owner's classify writes it where the pages read; an agent cannot replace it", () => {
    seedRules(store, [{ id: "pref-tone", principle: "Keep the tone neutral.", in: "both" }]);
    appendRecords(store, [
      // An agent's subject in shared from before the rule had private history,
      subjectAs263("shared", "pref-tone", { about: "environment" }, "agent", null),
      // and the owner's own classification, which 2.6.3 wrote to private.
      subjectAs263(
        "private",
        "pref-tone",
        { about: "person", facet: "tone" },
        "human",
        null,
        "owner",
      ),
    ]);
    const result = pass().results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!;
    expect(result.wrote).toBe(0);
    expect(result.work).toEqual([
      expect.objectContaining({ target: "pref:pref-tone", who: "owner" }),
    ]);
    for (const r of records(store, "shared")) expect(r.body["authority"]).not.toBe("human");

    // An agent cannot replace the owner's classification, wherever it is.
    const [agent] = classifyRules([{ preference: "pref-tone", about: "environment" }], {
      agent: "agent-a",
      authority: "agent",
      now: new Date(),
    });
    expect(agent!.status).toBe("owner-holds");

    // The owner classifies again: no longer "unchanged", written to shared.
    const [owner] = classifyRules([{ preference: "pref-tone", about: "person", facet: "tone" }], {
      agent: "owner",
      authority: "human",
      now: new Date(),
    });
    expect(owner!.status).toBe("classified");
    render(store, env.parent, now);
    expect(section(page(env.parent, "about-me.md"), "How to talk to you")).toEqual([
      "Keep the tone neutral.",
    ]);
    expect(pass().results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!.work).toEqual(
      [],
    );
  });

  test("the owner's later classification beats a copy", () => {
    seed263();
    pass();
    classifyRules([{ preference: "pref-brief", about: "environment" }], {
      agent: "owner",
      authority: "human",
      now: new Date(),
    });
    render(store, env.parent, now);
    expect(page(env.parent, "about-me.md")).not.toContain("Answer briefly");
    expect(section(page(env.parent, "rules.md"), "Tools, models, accounts and machines")).toContain(
      "Answer briefly and lead with the result.",
    );
  });
});

describe("(d) an undo takes back every copy", () => {
  test("the owner's undo of the agent batch takes back its originals and their copies", () => {
    seed263();
    pass();
    const undone = undoRepairs(store, { run: BATCH_RUN }, { agent: "owner" });
    expect(undone.targets.map((t) => `${t.rule} ${t.target}`).toSorted()).toEqual([
      `${RULE_SUBJECTS_FOLLOW_RULES_RULE} pref:pref-ask`,
      `${RULE_SUBJECTS_FOLLOW_RULES_RULE} pref:pref-atlas-notes`,
      `${RULE_SUBJECTS_FOLLOW_RULES_RULE} pref:pref-brief`,
      `${SUBJECT_RULE} pref:pref-ask`,
      `${SUBJECT_RULE} pref:pref-atlas-notes`,
      `${SUBJECT_RULE} pref:pref-brief`,
    ]);
    // Each undo record sits with the records it voids: a shared one names no private record.
    const privateIds = new Set(records(store, "private").map((r) => r.id));
    for (const r of records(store, "shared").filter((x) => x.kind === "repair-undo")) {
      for (const id of r.body["voids"] as string[]) expect(privateIds.has(id)).toBe(false);
    }
    const subjects = readRuleSubjects()!.subjects;
    expect(subjects.has("pref-brief")).toBe(false);
    expect(subjects.has("pref-ask")).toBe(false);
    expect(subjects.get("pref-voice")?.about).toBe("person");
    render(store, env.parent, now);
    expect(section(page(env.parent, "about-me.md"), "How to talk to you")).toEqual([
      "Use a warm voice in replies.",
    ]);
    // Nothing comes back at the next pass.
    pass();
    expect(readRuleSubjects()!.subjects.has("pref-brief")).toBe(false);
  });

  test("the owner's undo of the 2.6.3 pass takes back the product's copies", () => {
    seed263();
    pass();
    undoRepairs(store, { run: PASS_RUN }, { agent: "owner" });
    render(store, env.parent, now);
    const rules = page(env.parent, "rules.md");
    expect(section(rules, "Tools, models, accounts and machines")).toEqual([]);
    expect(section(rules, "Project: Atlas")).toEqual(["Keep release notes of that site short."]);
  });

  test("the owner's undo of this rule takes back only the copies", () => {
    seed263();
    pass();
    undoRepairs(store, { rule: RULE_SUBJECTS_FOLLOW_RULES_RULE }, { agent: "owner" });
    // The originals stand in private, the pages are as before the pass.
    expect(readRuleSubjects()!.subjects.get("pref-brief")?.about).toBe("person");
    render(store, env.parent, now);
    expect(section(page(env.parent, "rules.md"), "Not yet classified").length).toBe(6);
    // And the rule leaves them alone from then on.
    expect(pass().results.find((r) => r.rule === RULE_SUBJECTS_FOLLOW_RULES_RULE)!.wrote).toBe(0);
  });
});
