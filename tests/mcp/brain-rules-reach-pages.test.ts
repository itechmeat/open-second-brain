/**
 * The purpose of classifying rules, end to end: on a store shaped like a
 * long-lived brain (every rule has private history beside the shared
 * version the pages show), the repair pass files what it can by shape,
 * an agent answers a batch through the real `brain_rules` handler, and the
 * render shows the result: About me holds the person rules, `rules.md`
 * files the others under their sections, nothing waits under "Not yet
 * classified".
 *
 * 2.6.3's tests built every rule in one partition, so a subject written
 * to `private` for a rule the pages read from `shared` was never seen;
 * this test is the one that fails on 2.6.3.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";

import { readRuleSubjects } from "../../src/core/rules/rule-subject-store.ts";
import { REPAIR_RULES } from "../../src/core/repairs/registry.ts";
import { runRepairs } from "../../src/core/repairs/runner.ts";
import { appendRecords } from "../../src/core/store/appender.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { toolBrainRules } from "../../src/mcp/brain/rules-tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { repairsOn } from "../core/repairs/helpers.ts";
import { page, render, section, seedRules } from "../core/repairs/long-lived-brain.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

let env: StoreEnv;
let store: StoreHandle;
let restore: () => void;
let clock = Date.now();
const now = () => (clock += 1000);

beforeEach(() => {
  env = makeStoreEnv("o2b-rules-pages-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  restore = repairsOn();
  clock = Date.now();
});

afterEach(() => {
  restore();
  env.cleanup();
});

function ctx(): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault: env.vault,
    vaultOrNull: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    agentName: "agent-a",
  } as ServerContext;
}

const ANSWERS: Record<string, Record<string, string>> = {
  "pref-brief": { about: "person", facet: "tone" },
  "pref-plain": { about: "person", facet: "tone" },
  "pref-ask": { about: "person", facet: "working-style" },
  "pref-numbers": { about: "person", facet: "working-style" },
  "pref-notes": { about: "project", project: "atlas" },
  "pref-review": { about: "environment" },
  "pref-unsure": { about: "uncertain" },
};

test("a long-lived brain: the repair pass, an agent's batch, a render, and the pages show the classification", async () => {
  seedRules(store, [
    { id: "pref-brief", principle: "Answer briefly and lead with the result.", in: "both" },
    { id: "pref-plain", principle: "Use plain words, no jargon.", in: "both" },
    { id: "pref-ask", principle: "Ask before widening the scope of a task.", in: "both" },
    { id: "pref-numbers", principle: "Number every list in an answer.", in: "both" },
    { id: "pref-notes", principle: "Keep the release notes of the site short.", in: "both" },
    { id: "pref-review", principle: "Have the second model review each change.", in: "both" },
    { id: "pref-unsure", principle: "Prefer fewer, larger changes.", in: "both" },
    { id: "pref-atlas-tag", principle: "In Atlas, tag after the release script.", in: "both" },
    { id: "pref-logs", principle: "Keep build logs under ~/work/logs/ always.", in: "both" },
  ]);
  appendRecords(store, [
    {
      partition: "shared",
      stream: "pulse",
      kind: "pulse-project",
      agent: "t",
      body: { name: "Atlas", key: "atlas" },
    },
  ]);
  render(store, env.parent, now);
  expect(section(page(env.parent, "rules.md"), "Not yet classified").length).toBe(9);

  // The repair pass files by shape what is certain.
  runRepairs({ store, rules: REPAIR_RULES, budgetMs: 60_000 });

  // An agent takes the batch and answers it through the tool.
  const batch = await toolBrainRules(ctx(), { action: "batch" });
  expect(batch["status"]).toBe("batch");
  const offered = (batch["rules"] as Array<{ preference: string }>).map((r) => r.preference);
  expect(offered.toSorted()).toEqual(Object.keys(ANSWERS).toSorted());
  // The answer set names the projects the store knows.
  expect(batch["projects"]).toEqual(["Atlas"]);
  const answer = await toolBrainRules(ctx(), {
    action: "classify",
    batch: batch["batch"],
    items: offered.map((preference) => ({ preference, ...ANSWERS[preference] })),
  });
  expect(answer["classified"]).toBe(6);
  expect(answer["uncertain"]).toBe(1);
  // A project named in another spelling is filed under the name the store knows.
  expect(readRuleSubjects(env.configPath)!.subjects.get("pref-notes")?.project).toBe("Atlas");

  // Nothing left to offer: the answer says why.
  const none = await toolBrainRules(ctx(), { action: "batch" });
  expect(none).toEqual({ action: "batch", status: "none", uncertain: 1, by_shape: 0 });

  render(store, env.parent, now);
  const about = page(env.parent, "about-me.md");
  expect(section(about, "How to talk to you")).toEqual([
    "Answer briefly and lead with the result.",
    "Use plain words, no jargon.",
  ]);
  expect(section(about, "How you work")).toEqual([
    "Ask before widening the scope of a task.",
    "Number every list in an answer.",
  ]);
  const rules = page(env.parent, "rules.md");
  expect(section(rules, "Project: Atlas").toSorted()).toEqual([
    "In Atlas, tag after the release script.",
    "Keep the release notes of the site short.",
  ]);
  expect(section(rules, "Tools, models, accounts and machines").toSorted()).toEqual([
    "Have the second model review each change.",
    "Keep build logs under ~/work/logs/ always.",
  ]);
  expect(section(rules, "Not yet classified")).toEqual(["Prefer fewer, larger changes."]);
}, 30_000);
