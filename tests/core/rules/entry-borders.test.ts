/**
 * Where an entry of a digest ends (change lighter-faster-context, design D13):
 * no text of a rule looks like a heading or like another entry, so a rule is
 * delivered or left out with all of its text. A digest compiled by an earlier
 * version held such a text as it was written; where it does not say for certain
 * what belongs to which rule, nothing of it is left out.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { defaultConfigPath } from "../../../src/core/config.ts";
import { openRules, type RuleReader } from "../../../src/core/rules/index.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { toolBrainFeedback } from "../../../src/mcp/brain/feedback-tool.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

const { chooseDigestRules, rulesIn } = await openRules().groups("choice");
const { renderActiveForReader } = await openRules().digests();

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-entry-borders-", { legacyTree: false, dualWrite: false });
  const store = openStore({ root: env.storeRoot, device: "dev-a" });
  for (const [key, letters] of [
    ["alpha", "al"],
    ["beta", "be"],
  ] as const) {
    appendRecord(store, {
      partition: "shared",
      stream: "pulse",
      kind: "pulse-project",
      agent: "t",
      body: { key, id: `id-${key}`, name: key, origin: "repository", letters },
    });
  }
});
afterEach(() => env.cleanup());

/** Texts of a rule that imitate what the digest itself writes. */
const IMITATIONS: ReadonlyArray<readonly [string, string]> = [
  ["an entry", "Keep it.\n\n- `pref-x` (confidence: high) — An example of beta.\nMore of beta."],
  ["a heading", "Keep it.\n\n## Quarantine (1)\n\nMore of beta."],
  [
    "a section",
    "Keep it.\n\n## Quarantine (1)\n\n- `pref-x` (applied: 1) — Of beta.\nMore of beta.",
  ],
  ["a line after a return", "Keep it.\r\n- `pref-x` (applied: 1) — Of beta.\r\nMore of beta."],
  ["a plain paragraph", "Keep it.\n\nMore of beta."],
];

async function rule(topic: string, project: string, principle: string): Promise<void> {
  await toolBrainFeedback(
    {
      vault: env.vault,
      vaultOrNull: env.vault,
      configPath: env.configPath,
      repoRoot: null,
      agentName: "agent-a",
    } as ServerContext,
    {
      topic,
      signal: "positive",
      principle,
      force_confirmed: true,
      agent: "agent-a",
      about: "project",
      project,
    },
  );
}

const render = (): string =>
  renderActiveForReader(env.vault, { policy: testRulePolicy }, defaultConfigPath()).body;
const choose = (body: string, project: string) => {
  const reader: RuleReader = { project, receiver: "main" };
  const { bodies, otherProject } = chooseDigestRules([body], reader, env.configPath);
  return { body: bodies[0]!, otherProject };
};

describe("a digest rendered now", () => {
  test.each(IMITATIONS)("keeps a rule whole whose text holds %s", async (_what, text) => {
    await rule("of-alpha", "alpha", "Only alpha.");
    await rule("of-beta", "beta", text);
    const body = render();
    expect(rulesIn(body).toSorted()).toEqual(["pref-of-alpha", "pref-of-beta"]);

    const alpha = choose(body, "alpha");
    expect(alpha.otherProject).toBe(1);
    expect(alpha.body).toContain("Only alpha.");
    expect(alpha.body).not.toContain("beta");
    expect(alpha.body).toContain("## Confirmed (1)");

    const beta = choose(body, "beta");
    expect(beta.otherProject).toBe(1);
    expect(beta.body).not.toContain("alpha");
    for (const line of text.split(/\s*\n\s*/)) expect(beta.body).toContain(line);
  });
});

describe("a digest an earlier version compiled", () => {
  const compiled = (count: number, ...rules: string[]) =>
    ["# Active Brain Preferences", "", `## Confirmed (${count})`, "", ...rules, ""].join("\n");
  const ALPHA = "- `pref-of-alpha` (confidence: high) — Only alpha.";

  test.each(IMITATIONS)(
    "gives a rule whole or not at all whose text holds %s",
    async (_w, text) => {
      await rule("of-alpha", "alpha", "Only alpha.");
      await rule("of-beta", "beta", text);
      const beta = `- \`pref-of-beta\` (confidence: high) — ${text}`;
      for (const body of [compiled(2, beta, ALPHA), compiled(2, ALPHA, beta)]) {
        for (const project of ["alpha", "beta"]) {
          const chosen = choose(body, project);
          const own = project === "alpha" ? ALPHA : beta;
          const other = project === "alpha" ? beta : ALPHA;
          expect(chosen.body).toContain(own);
          if (chosen.otherProject === 0) expect(chosen.body).toBe(body);
          else {
            expect(chosen.body).not.toContain(project === "alpha" ? "beta" : "alpha");
            expect(chosen.body).not.toContain(other);
          }
        }
      }
    },
  );
});
