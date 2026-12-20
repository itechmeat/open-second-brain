/**
 * Strikes belong to the server's own identity, not to a name a call
 * states: an agent cannot leave its strikes behind by naming itself anew,
 * nor write strikes against another agent. And the owner's sentence in
 * `raw` is never checked: a quote that names a project or a date does not
 * refuse an honest rule.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { readRuleSubjects } from "../../src/core/rules/rule-subject-store.ts";
import { toolBrainFeedback } from "../../src/mcp/brain/feedback-tool.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-mcp-rules-id-", { legacyTree: false, dualWrite: false });
});
afterEach(() => env.cleanup());

function ctx(server: string): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault: env.vault,
    vaultOrNull: env.vault,
    configPath: env.configPath,
    repoRoot: null,
    agentName: server,
  } as ServerContext;
}

async function feedback(server: string, args: Record<string, unknown>) {
  return toolBrainFeedback(ctx(server), { signal: "positive", force_confirmed: true, ...args });
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (err) {
    expect(err).toBeInstanceOf(MCPError);
    return String(((err as MCPError).data as Record<string, unknown>)["code"]);
  }
}

const strikesOf = (agent: string): number =>
  readRuleSubjects(env.configPath)!.strikes.filter((s) => s.agent === agent).length;

describe("strikes and the server's identity", () => {
  test("a stated agent name neither frames another agent nor escapes the gate", async () => {
    await feedback("server-agent", {
      topic: "alpha-notes",
      principle: "Keep Alpha Site notes short.",
      about: "project",
      project: "Alpha Site",
    });
    for (const i of [1, 2, 3]) {
      expect(
        await code(
          feedback("server-agent", {
            topic: `bad-${i}`,
            principle: `In Alpha Site, rule number ${i}.`,
            about: "person",
            facet: "tone",
            agent: "victim",
          }),
        ),
      ).toBe("person_rule_misfiled");
    }
    expect(strikesOf("victim")).toBe(0);
    expect(strikesOf("server-agent")).toBe(3);
    // Gated now, whatever name the call gives.
    expect(
      await code(
        feedback("server-agent", {
          topic: "clean-rule",
          principle: "Answer briefly and lead with the result.",
          about: "person",
          facet: "tone",
          agent: "fresh-name",
        }),
      ),
    ).toBe("person_rule_gated");
  });
});

describe("the owner's sentence is not checked", () => {
  test("a quote that names a project and a date leaves an honest rule standing", async () => {
    await feedback("server-agent", {
      topic: "alpha-notes",
      principle: "Keep Alpha Site notes short.",
      about: "project",
      project: "Alpha Site",
    });
    expect(
      await code(
        feedback("server-agent", {
          topic: "short-answers",
          principle: "Answer in short sentences.",
          raw: "In Alpha Site and everywhere since 01.12.2026: answer me in short sentences.",
          about: "person",
          facet: "tone",
        }),
      ),
    ).toBe("ok");
    expect(strikesOf("server-agent")).toBe(0);
  });
});
