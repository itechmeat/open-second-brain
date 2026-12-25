import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyPreviewBudget, MCP_PREVIEW_BUDGET } from "../../src/mcp/preview-budget.ts";
import { SKILL_TOOLS } from "../../src/mcp/skill-tools.ts";
import { buildToolTable, findTool } from "../../src/mcp/tools.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

let tmp: string;
let ctx: ServerContext;

function writeSkill(
  repoRoot: string,
  dir: string,
  description: string,
  body: string,
  mark = "",
): void {
  const skillDir = join(repoRoot, "skills", dir);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    `---\nname: ${dir}\ndescription: ${description}\n${mark}---\n\n${body}`,
  );
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-skill-tools-"));
  const vault = join(tmp, "vault");
  mkdirSync(vault, { recursive: true });
  writeSkill(tmp, "demo-skill", "Demonstration skill.", "# Demo\n\nUse wisely.");
  writeSkill(tmp, "other-skill", "Another skill.", "# Other");
  ctx = { protectToOwner: restrictToOwner, vault, configPath: null, repoRoot: tmp };
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function tool(name: string) {
  return SKILL_TOOLS.find((t) => t.name === name)!;
}

test("list_skills returns sorted names with descriptions and paths", async () => {
  const result = (await tool("list_skills").handler(ctx, {})) as {
    skills: Array<{ name: string; description: string; path: string }>;
    count: number;
  };
  expect(result.count).toBe(2);
  expect(result.skills.map((s) => s.name)).toEqual(["demo-skill", "other-skill"]);
  expect(result.skills[0]!.description).toBe("Demonstration skill.");
  expect(result.skills[0]!.path).toContain(join("skills", "demo-skill"));
});

test("list_skills with no roots fails soft to an empty list", async () => {
  const bare: ServerContext = {
    protectToOwner: restrictToOwner,
    vault: join(tmp, "ghost"),
    configPath: null,
    repoRoot: null,
  };
  const result = (await tool("list_skills").handler(bare, {})) as { count: number };
  expect(result.count).toBe(0);
});

test("get_skill returns SKILL.md content by name", async () => {
  const result = (await tool("get_skill").handler(ctx, { name: "demo-skill" })) as {
    name: string;
    content: string;
  };
  expect(result.name).toBe("demo-skill");
  expect(result.content).toContain("Use wisely.");
});

test("get_skill reads an auxiliary file inside the skill directory", async () => {
  writeFileSync(join(tmp, "skills", "demo-skill", "ref.md"), "reference text");
  const result = (await tool("get_skill").handler(ctx, {
    name: "demo-skill",
    file_path: "ref.md",
  })) as { content: string };
  expect(result.content).toBe("reference text");
});

test("get_skill rejects unknown skills and traversal paths", () => {
  expect(() => tool("get_skill").handler(ctx, { name: "nope" })).toThrow("unknown skill");
  expect(() =>
    tool("get_skill").handler(ctx, { name: "demo-skill", file_path: "../other-skill/SKILL.md" }),
  ).toThrow("inside the skill directory");
});

// --- retired skills ---

interface ListedSkills {
  count: number;
  skills: Array<{ name: string; deprecated?: true | string }>;
}

test("list_skills keeps a retired skill and marks it alone", async () => {
  const before = (await tool("list_skills").handler(ctx, {})) as ListedSkills;
  expect(JSON.stringify(before)).not.toContain("deprecated");

  writeSkill(tmp, "demo-skill", "Demonstration skill.", "# Demo", "deprecated: true\n");
  writeSkill(tmp, "old-skill", "Old skill.", "# Old", "deprecated: Use other-skill: it is new\n");
  const after = (await tool("list_skills").handler(ctx, {})) as ListedSkills;
  expect(after.count).toBe(3);
  expect(after.skills.map((s) => [s.name, s.deprecated])).toEqual([
    ["demo-skill", true],
    ["old-skill", "Use other-skill: it is new"],
    ["other-skill", undefined],
  ]);
  expect(after.skills[2]).toEqual(before.skills[1]!);
  expect(after.skills[2]).not.toHaveProperty("deprecated");
});

test("get_skill returns a retired skill in full with the mark, and its other files too", async () => {
  const plain = (await tool("get_skill").handler(ctx, { name: "demo-skill" })) as object;
  expect(plain).not.toHaveProperty("deprecated");

  const mark = "deprecated: Use other-skill\n";
  writeSkill(tmp, "demo-skill", "Demonstration skill.", "# Demo\n\nUse wisely.", mark);
  writeFileSync(join(tmp, "skills", "demo-skill", "ref.md"), "reference text");
  const retired = (await tool("get_skill").handler(ctx, { name: "demo-skill" })) as object;
  expect(retired).toEqual({
    ...plain,
    deprecated: "Use other-skill",
    content: `---\nname: demo-skill\ndescription: Demonstration skill.\n${mark}---\n\n# Demo\n\nUse wisely.`,
  });
  expect(
    await tool("get_skill").handler(ctx, { name: "demo-skill", file_path: "ref.md" }),
  ).toMatchObject({ deprecated: "Use other-skill", content: "reference text" });
});

test("a reason of any length leaves the text of list_skills inside its budget", async () => {
  const reason = "use the other one ".repeat(2000).trim();
  writeSkill(tmp, "demo-skill", "Demonstration skill.", "# Demo", `deprecated: ${reason}\n`);
  const structured = await tool("list_skills").handler(ctx, {});
  const parked: string[] = [];
  const outcome = applyPreviewBudget(
    JSON.stringify(structured),
    tool("list_skills").previewBudget,
    {
      put: (text) => {
        parked.push(text);
        return { artifactId: "a", runId: "r", path: "a", fullChars: text.length, text };
      },
    },
  );
  expect(outcome.truncated).toBe(true);
  expect(outcome.text.length).toBeLessThan(2 * MCP_PREVIEW_BUDGET);
  expect(parked[0]).toContain(reason);
});

test("skill tools are registered in the full tool table", () => {
  const tools = buildToolTable("full");
  expect(() => findTool(tools, "list_skills")).not.toThrow();
  expect(() => findTool(tools, "get_skill")).not.toThrow();
});
