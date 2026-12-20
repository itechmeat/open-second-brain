/**
 * The rule-subject checks at a reach that withholds the private partition
 * (a remote MCP transport): `brain_rules` `check` names no private rule,
 * and a person rule's write is checked against shared data only, so a
 * refusal never names a private project and cannot be used to probe for
 * one. At local reach the private project is still known.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { holdBackMisfiled } from "../../src/core/rules/rule-classify.ts";
import { readRuleSubjects } from "../../src/core/rules/rule-subject-store.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { toolBrainFeedback } from "../../src/mcp/brain/feedback-tool.ts";
import { toolBrainRules } from "../../src/mcp/brain/rules-tools.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-mcp-rules-reach-", { legacyTree: false, dualWrite: false });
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

/** A private rule about the private project "Hidden Harbor", and a person rule that names it. */
async function seedPrivate(): Promise<void> {
  await feedback({
    topic: "harbor-notes",
    principle: "<private>In Hidden Harbor keep the notes short.</private>",
    about: "project",
    project: "Hidden Harbor",
  });
  // A person rule, written before the check knew the project, now misfiled.
  await feedback(
    {
      topic: "harbor-voice",
      principle: "<private>Write plainly, as in Hidden Harbour.</private>",
      about: "person",
      facet: "working-style",
    },
    "agent-b",
  );
}

describe("at a reach that withholds the private partition", () => {
  test("the subject read holds shared records only", async () => {
    await seedPrivate();
    const local = readRuleSubjects(env.configPath)!;
    expect(local.projects.has("hidden harbor") || local.projects.has("Hidden Harbor")).toBe(true);
    const remote = withPrivateWithheld(true, () => readRuleSubjects(env.configPath)!);
    expect([...remote.projects].some((p) => /harbor/i.test(p))).toBe(false);
    expect(remote.privateIds.size).toBe(0);
  });

  test("a person rule naming a private project is not refused with that name", async () => {
    await seedPrivate();
    let message = "";
    await withPrivateWithheld(true, async () => {
      try {
        await feedback({
          topic: "probe-one",
          principle: "In Hidden Harbor, answer in short sentences.",
          about: "person",
          facet: "tone",
        });
      } catch (err) {
        message = err instanceof MCPError ? err.message : String(err);
      }
    });
    expect(message).not.toContain("Hidden Harbor");
  });

  test("brain_rules check names no private rule", async () => {
    await seedPrivate();
    // Teach the check the project under the misfiled rule's own spelling.
    await feedback({
      topic: "harbour-docs",
      principle: "<private>Hidden Harbour docs live in the wiki.</private>",
      about: "project",
      project: "Hidden Harbour",
    });
    const local = holdBackMisfiled({ now: new Date(), configPath: env.configPath, dryRun: true });
    expect(local.map((h) => h.preference)).toContain("pref-harbor-voice");
    const remote = (await withPrivateWithheld(true, () =>
      toolBrainRules(ctx(), { action: "check", dry_run: true }),
    )) as { rules: Array<{ preference: string; reason: string }> };
    expect(JSON.stringify(remote)).not.toContain("harbor");
    expect(JSON.stringify(remote)).not.toContain("Harbour");
  });
});
