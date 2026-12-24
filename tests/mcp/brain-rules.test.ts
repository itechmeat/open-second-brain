import { doctorRulePolicy } from "../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * Whom a rule is about, end to end on a store-only machine with invented
 * data: a rule stated as about the person that names a known project, or
 * holds machine text, is refused and counted as a strike against the
 * agent; from three strikes the agent's person writes need the owner's
 * sentence, and the owner is never gated; classifying an existing rule
 * moves it between `about-me.md` and `rules.md` without retiring it; the
 * later check holds back a person rule that names a project learned since,
 * removes its line at the next render and counts a strike.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { classifyRules, holdBackMisfiled } from "../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../src/core/rules/rule-subject-store.ts";
import { writeRuleSummary } from "../../src/core/rules/rule-subject-summary.ts";
import { ruleSubjectsCheck } from "../../src/core/brain/doctor/rule-subjects-check.ts";
import { runHygieneScan } from "../../src/core/upkeep/hygiene/scan.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { runViewPass } from "../../src/core/view/render.ts";
import { claimViewWriter } from "../helpers/view-writer.ts";
import { toolBrainFeedback } from "../../src/mcp/brain/feedback-tool.ts";
import { toolBrainRules } from "../../src/mcp/brain/rules-tools.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../helpers/pulse-operations.ts";
import { hygieneScanPort } from "../helpers/upkeep-ports.ts";

let env: StoreEnv;
let store: StoreHandle;
let clock = Date.now();
const now = () => clock;

beforeEach(() => {
  env = makeStoreEnv("o2b-mcp-rules-", { legacyTree: false, dualWrite: false });
  store = openStore({ root: env.storeRoot, device: "dev-a" });
  clock = Date.now();
});
afterEach(() => env.cleanup());

function ctx(agent = "agent-a"): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault: env.vault,
    vaultOrNull: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    agentName: agent,
  } as ServerContext;
}

async function feedback(args: Record<string, unknown>, agent = "agent-a") {
  return toolBrainFeedback(ctx(agent), {
    signal: "positive",
    force_confirmed: true,
    agent,
    ...args,
  });
}

async function refusal(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(MCPError);
    const e = err as MCPError;
    return { code: String((e.data as Record<string, unknown>)["code"]), message: e.message };
  }
  throw new Error("expected a refusal");
}

function render(): void {
  const view = join(env.parent, "view");
  claimViewWriter(store, { agent: "t", now });
  for (let i = 0; i < 2; i++) {
    clock += 1000;
    runViewPass(store, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: view,
      vault: null,
      agent: "t",
      now,
    });
  }
}

function page(name: string): string {
  return readFileSync(join(env.parent, "view", name), "utf8");
}

function strikesOf(agent: string): number {
  return readRuleSubjects(env.configPath)!.strikes.filter((s) => s.agent === agent).length;
}

describe("a rule about the person", () => {
  test("naming a project the store knows is refused with the reason, counted, and writes no rule", async () => {
    await feedback({
      topic: "alpha-release-notes",
      principle: "Keep release notes short.",
      about: "project",
      project: "Alpha Site",
    });
    const refused = await refusal(
      feedback({
        topic: "commit-voice",
        principle: "In Alpha Site, write commit subjects in the imperative.",
        about: "person",
        facet: "working-style",
      }),
    );
    expect(refused.code).toBe("person_rule_misfiled");
    expect(refused.message).toContain("it names the project Alpha Site");
    expect(refused.message).toContain("record a rule about a project with about project");
    expect(strikesOf("agent-a")).toBe(1);
    const read = readRuleSubjects(env.configPath)!;
    expect(read.prefs.has("pref-commit-voice")).toBe(false);
  });

  test("machine text is refused: a path, a link, a command line, a version, a file name", async () => {
    for (const [i, principle] of [
      "Keep notes under /home/me/notes/inbox please.",
      "Read https://example.com/guide before answering.",
      "Run the suite with --parallel when asked.",
      "Stay on v2.6.2 until told otherwise.",
      "Update the CHANGELOG.md entry first.",
    ].entries()) {
      // One agent each: the strike gate of a single agent would answer first.
      const agent = `agent-shape-${i}`;
      const refused = await refusal(
        feedback({ topic: "x", principle, about: "person", facet: "working-style" }, agent),
      );
      expect(refused.code).toBe("person_rule_misfiled");
      expect(strikesOf(agent)).toBe(1);
    }
  });

  test("a clean person rule is recorded with its facet and stands on About me", async () => {
    const out = await feedback({
      topic: "short-answers",
      principle: "Answer briefly and plainly.",
      about: "person",
      facet: "tone",
    });
    expect(out["about"]).toBe("person");
    expect(out["about_recorded"]).toBe(true);
    const subject = readRuleSubjects(env.configPath)!.subjects.get("pref-short-answers")!;
    expect([subject.about, subject.facet, subject.authority]).toEqual(["person", "tone", "agent"]);
    render();
    expect(page("about-me.md")).toContain("## How to talk to you\n\n- Answer briefly and plainly.");
  });

  test("a write that states no subject is unclassified, never person", async () => {
    const out = await feedback({ topic: "plain", principle: "Prefer plain words over jargon." });
    expect(out["about"]).toBe("unclassified");
    render();
    expect(page("about-me.md")).not.toContain("Prefer plain words");
    expect(page("rules.md")).toContain("## Not yet classified");
    expect(page("rules.md")).toContain("- Prefer plain words over jargon.");
  });

  test("from three strikes an agent's person rules need the owner's sentence; another agent is not gated", async () => {
    for (let i = 0; i < 3; i++) {
      await refusal(
        feedback({
          topic: `bad-${i}`,
          principle: `Use the file notes-${i}.md for drafts.`,
          about: "person",
          facet: "working-style",
        }),
      );
    }
    const gated = await refusal(
      feedback({
        topic: "clean",
        principle: "Answer briefly and plainly.",
        about: "person",
        facet: "tone",
      }),
    );
    expect(gated.code).toBe("person_rule_gated");
    expect(gated.message).toContain("the owner's own sentence in raw");
    // With the owner's own sentence, it is accepted.
    const out = await feedback({
      topic: "clean",
      principle: "Answer briefly and plainly.",
      about: "person",
      facet: "tone",
      raw: "Please keep your answers short and plain.",
    });
    expect(out["about"]).toBe("person");
    // Another agent is not gated by agent-a's strikes.
    const other = await feedback(
      {
        topic: "other",
        principle: "Greet once, then get to the point.",
        about: "person",
        facet: "tone",
      },
      "agent-b",
    );
    expect(other["about"]).toBe("person");
  });

  test("the owner is never checked, gated or counted", async () => {
    await feedback({
      topic: "seed",
      principle: "Ship small changes.",
      about: "project",
      project: "Alpha Site",
    });
    await feedback({ topic: "life", principle: "Runs a small photography blog on weekends." });
    // agent-a reaches the limit.
    for (let i = 0; i < 3; i++) {
      await refusal(
        feedback({
          topic: `b-${i}`,
          principle: `Edit main-${i}.ts first.`,
          about: "person",
          facet: "tone",
        }),
      );
    }
    const outcomes = classifyRules(
      [{ preference: "pref-seed", about: "person", facet: "working-style" }],
      { agent: "agent-a", authority: "human", now: new Date(), configPath: env.configPath },
    );
    expect(outcomes).toEqual([{ preference: "pref-seed", status: "classified" }]);
    expect(strikesOf("agent-a")).toBe(3);
    const subject = readRuleSubjects(env.configPath)!.subjects.get("pref-seed")!;
    expect([subject.about, subject.authority]).toEqual(["person", "human"]);
  });
});

describe("classifying existing rules", () => {
  test("moves a rule between the pages without retiring it; the owner's word wins", async () => {
    await feedback({ topic: "lists", principle: "Number every list in an answer." });
    render();
    expect(page("about-me.md")).not.toContain("Number every list");
    expect(page("rules.md")).toContain("## Not yet classified");

    const listed = await toolBrainRules(ctx(), { action: "unclassified" });
    expect(listed["total"]).toBe(1);
    const classified = await toolBrainRules(ctx(), {
      action: "classify",
      items: [{ preference: "pref-lists", about: "person", facet: "working-style" }],
    });
    expect(classified["classified"]).toBe(1);
    render();
    expect(page("about-me.md")).toContain("## How you work\n\n- Number every list in an answer.");
    expect(page("rules.md")).not.toContain("## Not yet classified");

    // The owner files it under a project; an agent cannot take it back.
    classifyRules([{ preference: "pref-lists", about: "project", project: "Alpha Site" }], {
      agent: "owner",
      authority: "human",
      now: new Date(),
      configPath: env.configPath,
    });
    const agentTry = await toolBrainRules(ctx(), {
      action: "classify",
      items: [{ preference: "pref-lists", about: "person", facet: "tone" }],
    });
    expect((agentTry["outcomes"] as Array<{ status: string }>)[0]!.status).toBe("owner-holds");
    render();
    expect(page("about-me.md")).not.toContain("Number every list");
    expect(page("rules.md")).toContain("## Project: Alpha Site");
    expect(readRuleSubjects(env.configPath)!.prefs.get("pref-lists")!.fields["status"]).toBe(
      "confirmed",
    );
  });

  test("an agent's person classification of a rule naming a project is refused and counted", async () => {
    await feedback({
      topic: "p",
      principle: "Keep it short.",
      about: "project",
      project: "Alpha Site",
    });
    await feedback({ topic: "q", principle: "Alpha Site pages use British spelling." });
    const out = await toolBrainRules(ctx(), {
      action: "classify",
      agent: "agent-a",
      items: [
        { preference: "pref-q", about: "person", facet: "tone" },
        { preference: "pref-missing", about: "environment" },
      ],
    });
    const outcomes = out["outcomes"] as Array<{ status: string; reason?: string }>;
    expect(outcomes.map((o) => o.status)).toEqual(["refused", "unknown"]);
    expect(outcomes[0]!.reason).toContain("it names the project Alpha Site");
    expect(strikesOf("agent-a")).toBe(1);
  });
});

describe("the later check", () => {
  test("holds back a person rule that names a project learned since: off About me at the next render, listed with the reason, a strike", async () => {
    await feedback({
      topic: "voice",
      principle: "Use a warm voice when writing for Beta Shop.",
      about: "person",
      facet: "tone",
    });
    render();
    expect(page("about-me.md")).toContain("Use a warm voice");
    // A project named Beta Shop becomes known later.
    await feedback(
      {
        topic: "beta-deploys",
        principle: "Deploy on Mondays.",
        about: "project",
        project: "Beta Shop",
      },
      "agent-b",
    );
    const held = holdBackMisfiled({ now: new Date(), configPath: env.configPath });
    expect(held).toEqual([
      { preference: "pref-voice", agent: "agent-a", reason: "it names the project Beta Shop" },
    ]);
    expect(strikesOf("agent-a")).toBe(1);
    render();
    expect(page("about-me.md")).not.toContain("Use a warm voice");
    expect(page("rules.md")).toContain("## Held back from About me");
    expect(page("rules.md")).toContain(
      "- Use a warm voice when writing for Beta Shop. _(held back: it names the project Beta Shop)_",
    );
    // The rule is still a confirmed rule: nothing was retired or deleted.
    expect(readRuleSubjects(env.configPath)!.prefs.get("pref-voice")!.fields["status"]).toBe(
      "confirmed",
    );
    // A second check holds back nothing new and counts no second strike.
    expect(holdBackMisfiled({ now: new Date(), configPath: env.configPath })).toEqual([]);
    expect(strikesOf("agent-a")).toBe(1);
    // The summary the session start reads counts it.
    expect(writeRuleSummary(new Date(), env.configPath)).toMatchObject({
      unclassified: 0,
      held_back: 1,
      strikes: { "agent-a": 1 },
      limit: 3,
    });
  });
});

describe("the doctor and the hygiene report", () => {
  test("the doctor names each agent's strikes; the hygiene report counts what awaits classification", async () => {
    await feedback({ topic: "u", principle: "Prefer plain words over jargon." });
    await refusal(
      feedback({ topic: "v", principle: "Edit main.ts first.", about: "person", facet: "tone" }),
    );
    const out = { issues: [] as Array<{ code: string; message: string }>, uncertain: [] };
    ruleSubjectsCheck.run(
      { policy: doctorRulePolicy, configPath: env.configPath, now: new Date() } as never,
      out as never,
    );
    expect(out.issues.map((i) => i.code)).toEqual(["rules-strikes"]);
    expect(out.issues[0]!.message).toContain("agent agent-a has 1 strike(s)");
    const report = runHygieneScan(env.vault, {
      operations: hygieneScanPort,
      now: new Date(),
      detectors: ["tags"],
      configPath: defaultConfigPath(),
    });
    expect(report.rule_subjects).toEqual({
      unclassified: 1,
      held_back: 0,
      strikes: { "agent-a": 1 },
      limit: 3,
    });
  });
});
