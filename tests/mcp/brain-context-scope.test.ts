/**
 * `brain_context` answers for the project of its caller and gives the rules of
 * every project on request (change lighter-faster-context, design D13;
 * `project-rule-delivery`, "brain_context answers for the project and gives
 * all on request").
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { renderDigestCutNote } from "../../src/core/delivery/agent-context/digest-cut-note.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { MCPServer, type MCPServerRuntimeOptions } from "../../src/mcp/server.ts";
import { makeLaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { repository } from "../helpers/pinned-note.ts";
import { activePath, ruledBrain, SUBJECTS, type RuledBrain } from "../helpers/ruled-brain.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { rulesIn } = await openRules().groups("choice");
const { writePreference } = await openRules().preferences();

const ALL = Object.keys(SUBJECTS).toSorted();
const without = (...ids: string[]): string[] => ALL.filter((id) => !ids.includes(id));

let brain: RuledBrain;
let configPath: string;
const saved: Record<string, string | undefined> = {};

function setEnv(name: string, value: string | undefined): void {
  if (!(name in saved)) saved[name] = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeEach(() => {
  brain = ruledBrain();
  for (const [name, value] of Object.entries(brain.env)) if (name !== "PATH") setEnv(name, value);
  setEnv("OPEN_SECOND_BRAIN_SESSION_ROLE", undefined);
  configPath = brain.configPath;
  setEnv("OPEN_SECOND_BRAIN_CONFIG", configPath);
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `vault: ${brain.vault}\n`);
  for (const id of Object.keys(SUBJECTS)) {
    writePreference(
      brain.vault,
      {
        slug: id.slice("pref-".length),
        topic: id,
        principle: `Keep to ${id}.`,
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-30T00:00:00Z",
        status: "confirmed",
        confirmed_at: "2026-05-02T00:00:00Z",
        evidenced_by: [],
        applied_count: 0,
        violated_count: 0,
        last_evidence_at: null,
        confidence: "medium",
        scope: "writing",
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath },
    );
  }
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    delete saved[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(brain.parent, { recursive: true, force: true });
});

interface Answer {
  readonly content: string;
  readonly counts: { readonly confirmed: number };
  readonly rules: {
    readonly scope: string;
    readonly project?: string | null;
    readonly left_out: { readonly other_project: number; readonly role: number };
    readonly note: string;
  };
}

async function context(
  workspaceDir: string,
  args: Record<string, unknown> = {},
  options: Partial<MCPServerRuntimeOptions> = {},
): Promise<Answer> {
  const server = new MCPServer(
    { vault: brain.vault, configPath },
    { reach: TRANSPORT_REACH.local, workspaceDir, ...options },
  );
  return (await server.callTool("brain_context", args))["structuredContent"] as Answer;
}

const rules = (answer: Answer): string[] => rulesIn(answer.content).toSorted();

describe("brain_context by project", () => {
  test("answers for the caller's project by default, with the count of the rest and the argument that returns them", async () => {
    const answer = await context(brain.project("alpha"));
    expect(rules(answer)).toEqual(without("pref-of-beta", "pref-of-gamma"));
    expect(answer.counts.confirmed).toBe(ALL.length - 2);
    expect(answer.content).toContain(`## Confirmed (${ALL.length - 2})`);
    expect(answer.rules).toMatchObject({
      scope: "project",
      project: "alpha",
      left_out: { other_project: 2, role: 0 },
    });
    expect(answer.rules.note).toContain('`scope` "all"');
    // A host that reads `content` alone is told as well, once, and no other project by its name.
    const line = answer.content.split("\n").filter((text) => text.includes("Left out on purpose"));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain("2 rules about another project");
    expect(line[0]).toContain('`scope` "all"');
    expect(line[0]).not.toMatch(/beta|gamma/);
  });

  test("the argument `project` is the default", async () => {
    const alpha = brain.project("alpha");
    expect(await context(alpha, { scope: "project" })).toEqual(await context(alpha));
  });

  test("`all` holds the rules of every project, byte for byte the shared digest", async () => {
    const answer = await context(brain.project("alpha"), { scope: "all" });
    expect(answer.content).toBe(readFileSync(activePath(brain), "utf8"));
    expect(rules(answer)).toEqual(ALL);
    expect(answer.counts.confirmed).toBe(ALL.length);
    expect(answer.rules).toMatchObject({
      scope: "all",
      left_out: { other_project: 0, role: 0 },
    });
    expect(answer.rules.note).toContain('`scope` "project"');
  });

  test("the shared digest keeps the rules of every project", async () => {
    await context(brain.project("alpha"), { scope: "all" });
    const before = readFileSync(activePath(brain), "utf8");
    await context(brain.project("beta"));
    expect(readFileSync(activePath(brain), "utf8")).toBe(before);
  });

  test("outside every project the rules of known projects are left out", async () => {
    const outside = join(brain.parent, "elsewhere");
    mkdirSync(outside);
    const answer = await context(outside);
    expect(rules(answer)).toEqual(without("pref-of-alpha", "pref-of-beta", "pref-of-gamma"));
    expect(answer.rules).toMatchObject({ scope: "project", project: null });
  });

  test("a transport that cannot tell the caller's folder gets every rule, and the answer says so", async () => {
    const answer = await context(brain.project("alpha"), {}, { callerFolderUnknown: true });
    expect(rules(answer)).toEqual(ALL);
    expect(answer.content).not.toContain("Left out on purpose");
    expect(answer.rules.scope).toBe("all");
    expect(answer.rules).not.toHaveProperty("project");
    expect(answer.rules.note).toContain("not known");
  });

  test("a child whose folder is not known is told what was left out, and how to get it", async () => {
    setEnv("OPEN_SECOND_BRAIN_SESSION_ROLE", "child");
    const answer = await context(brain.project("alpha"), {}, { callerFolderUnknown: true });
    expect(answer.rules.left_out).toEqual({ other_project: 0, role: 1 });
    expect(answer.rules.note).toBe(
      "The rules of every project, without those only the owner's own session needs. " +
        'For all of them: call `brain_context` with `scope` "all".',
    );
  });

  test("a digest nothing was left out of is not called the project's", async () => {
    for (const id of ["pref-of-beta", "pref-of-gamma"]) brain.subject(id, { about: "environment" });
    const answer = await context(brain.project("alpha"));
    expect(answer.rules.left_out).toEqual({ other_project: 0, role: 0 });
    expect(answer.rules.note).toBe("No rule was left out: these are the rules of every project.");
  });

  test("a child gets no rule on the owner's tone, unless it asks for all", async () => {
    setEnv("OPEN_SECOND_BRAIN_SESSION_ROLE", "child");
    const alpha = brain.project("alpha");
    const answer = await context(alpha);
    expect(rules(answer)).toEqual(without("pref-of-beta", "pref-of-gamma", "pref-on-tone"));
    expect(answer.rules.left_out).toEqual({ other_project: 2, role: 1 });
    expect(answer.content).toContain("1 rule only the owner's own session needs");
    expect(rules(await context(alpha, { scope: "all" }))).toEqual(ALL);
  });

  test("rules about another project left out: the answer says when they are needed, in the words of the start text", async () => {
    const start = renderDigestCutNote([], { otherProject: 2, role: 0 });
    const when = /another project\. (.+?\.) `brain_context`/.exec(start)![1]!;
    expect(when).toContain("Before you work in the folder of another project");
    const { content } = await context(brain.project("alpha"));
    expect(content).toContain(`2 rules about another project. ${when} To read them, call `);
  });

  test("only rules of the role left out: the answer names no other project", async () => {
    setEnv("OPEN_SECOND_BRAIN_SESSION_ROLE", "child");
    brain.subject("pref-of-beta", { about: "environment" });
    brain.subject("pref-of-gamma", { about: "environment" });
    const answer = await context(brain.project("alpha"));
    expect(answer.rules.left_out).toEqual({ other_project: 0, role: 1 });
    expect(answer.content).toContain("1 rule only the owner's own session needs. To read them, ");
    expect(answer.content).not.toContain("another project");
  });

  test("nothing left out: no line", async () => {
    brain.subject("pref-of-beta", { about: "environment" });
    brain.subject("pref-of-gamma", { about: "environment" });
    const answer = await context(brain.project("alpha"));
    expect(answer.content).toBe(readFileSync(activePath(brain), "utf8"));
    expect(answer.rules.left_out).toEqual({ other_project: 0, role: 0 });
  });

  test("an unknown scope is refused by its name", async () => {
    await expect(context(brain.project("alpha"), { scope: "beta" })).rejects.toThrow(
      /scope.*project, all/,
    );
  });

  test("the pinned note stands once, in `content`, whatever the scope", async () => {
    // A machine on the store: only there is a note kept.
    const lane = makeLaneEnv("store", "o2b-context-note-");
    try {
      const server = new MCPServer(
        { vault: lane.vault, configPath: lane.env.configPath },
        {
          reach: TRANSPORT_REACH.local,
          workspaceDir: repository(join(lane.env.parent, "work", "alpha")),
        },
      );
      const content = "Step three of the move is next.";
      await server.callTool("brain_pinned_context", { operation: "write", content });
      for (const scope of ["project", "all"]) {
        const answer = (await server.callTool("brain_context", { scope }))["structuredContent"];
        expect((answer as Answer).content).toContain(content);
        expect(JSON.stringify(answer).split(content)).toHaveLength(2);
      }
    } finally {
      lane.cleanup();
    }
  });
});
