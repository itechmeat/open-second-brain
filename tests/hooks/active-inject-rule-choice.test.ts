/**
 * What a start text holds of the rules of several projects (change
 * lighter-faster-context, design D13), for the owner's own session, a
 * declared child and a subagent: the rules of the session's project and
 * everything that is not for certain about another one, chosen before the
 * budget, and one line that counts what was left out and names no project.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openRules } from "../../src/core/rules/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { activePath, ruledBrain, SUBJECTS, type RuledBrain } from "../helpers/ruled-brain.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";

const { rulesIn } = await openRules().groups("choice");

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let brain: RuledBrain;
beforeEach(() => {
  brain = ruledBrain();
});
afterEach(async () => {
  await waitForSelfHealChildren(brain.vault);
  rmSync(brain.parent, { recursive: true, force: true });
});

const start = (cwd: string, env?: Record<string, string>) =>
  brain.runHook("active-inject", { hook_event_name: "SessionStart", source: "startup", cwd }, env);
const startChild = (cwd: string) => start(cwd, { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" });
const startSubagent = (cwd: string) =>
  brain.runHook("subagent-inject", {
    hook_event_name: "SubagentStart",
    session_id: "session-0001",
    agent_id: "agent-a",
    cwd,
  });

const lastLine = (text: string): string => text.trimEnd().split("\n").at(-1)!;
const allBut = (...ids: string[]): string[] =>
  Object.keys(SUBJECTS).filter((id) => !ids.includes(id));
const WHEN = "Before you work in the folder of another project, read its rules.";
const HOW =
  "`brain_context` says how to read them, `o2b brain export --format llms-txt` prints them._";

describe("the rules of a start text", () => {
  test("in a project are its own and all that are about no other known one", async () => {
    const before = readFileSync(activePath(brain));
    const text = await start(brain.project("alpha"));
    expect(rulesIn(text)).toEqual(allBut("pref-of-beta", "pref-of-gamma"));
    expect(text).toContain("## Confirmed (6)");
    expect(lastLine(text)).toBe(
      `_Left out on purpose: 2 rules about another project. ${WHEN} ${HOW}`,
    );
    expect(text).not.toMatch(/beta|gamma/i);
    expect(readFileSync(activePath(brain)).equals(before)).toBe(true);
  });

  test("outside every project lack those about a known one", async () => {
    expect(rulesIn(await start(brain.parent))).toEqual(
      allBut("pref-of-alpha", "pref-of-beta", "pref-of-gamma"),
    );
  });

  test("for a subagent and a child lack those only the owner's own session needs", async () => {
    for (const text of [
      await startSubagent(brain.project("beta")),
      await startChild(brain.project("beta")),
    ]) {
      expect(rulesIn(text)).toEqual(allBut("pref-of-alpha", "pref-of-gamma", "pref-on-tone"));
      expect(lastLine(text)).toBe(
        `_Left out on purpose: 2 rules about another project, 1 rule only the owner's own session needs. ${WHEN} ${HOW}`,
      );
    }
  });

  test("are all there, without a line, when none is left out", async () => {
    brain.writeRules(allBut("pref-of-beta", "pref-of-gamma"));
    const text = await start(brain.project("alpha"));
    expect(rulesIn(text)).toEqual(allBut("pref-of-beta", "pref-of-gamma"));
    expect(text).not.toContain("Left out");
    expect(text).not.toContain("brain export");
  });

  test("a rule of this project below forty of another arrives", async () => {
    const others = Array.from({ length: 40 }, (_, i) => `pref-beta-${i}`);
    for (const id of others) brain.subject(id, { about: "project", project: "beta" });
    brain.writeRules([...others, "pref-of-alpha"], "Keep the wording plain. ".repeat(20));
    for (const said of [start, startChild, startSubagent]) {
      const text = await said(brain.project("alpha"));
      expect(rulesIn(text)).toEqual(["pref-of-alpha"]);
      expect(lastLine(text)).toBe(
        `_Left out on purpose: 40 rules about another project. ${WHEN} ${HOW}`,
      );
    }
  });

  test("three reasons and the cut lessons and note stand in one line", async () => {
    const own = Array.from({ length: 60 }, (_, i) => `pref-alpha-${i}`);
    brain.writeRules(
      ["pref-of-beta", "pref-on-tone", ...own],
      "Keep the wording plain. ".repeat(20),
    );
    const lessons = Array.from(
      { length: 30 },
      (_, i) => `- Lesson ${i}: ${"look twice ".repeat(30)}`,
    );
    writeFileSync(
      join(brain.vault, "Brain", "lessons.md"),
      `# Lessons\n\n## Dead ends (30)\n\n${lessons.join("\n")}\n`,
    );
    // How much was cut follows from the length of the texts; all else is exact.
    const counted = async (said: typeof startChild): Promise<string> =>
      lastLine(await said(brain.project("alpha")))
        .replace(/kept \d+ of \d+ characters/, "kept N of N characters")
        .replace(/\d+ of 60 rule lines/, "N of 60 rule lines");
    const line =
      "_Injection truncated to budget: kept N of N characters. Not shown: N of 60 rule lines, " +
      "30 of 30 lessons. Left out on purpose: 1 rule about another project, 1 rule only the " +
      `owner's own session needs. ${WHEN} Call \`brain_context\` for this session's rules ` +
      "(every rule: `o2b brain export --format llms-txt`)";
    expect(await counted(startChild)).toBe(
      `${line}, and read the \`o2b://lessons\` resource for every lesson._`,
    );
    expect(await counted(startSubagent)).toBe(`${line}._`);
  });
});
