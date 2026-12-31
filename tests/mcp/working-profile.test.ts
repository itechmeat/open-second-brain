/**
 * The tool profile `working` lists every tool a text of the product names to
 * an agent (D10 of the change `lighter-faster-context`): a tool that is not
 * listed cannot be called from the host, so a text that names a withheld one
 * sends the agent to a call that is not there.
 *
 * The texts are read where they are written, in the skills and in the string
 * literals of the hooks and of the source, so a text of a state no test
 * renders counts too. The descriptions and schemas of the tools are no part
 * of it: they name neighbours, and a host shows them beside the list.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Glob } from "bun";
import ts from "typescript-api";

import { resolveToolProfile, TOOL_SCOPE, type ToolScope } from "../../src/core/serving/index.ts";
import { WITHHELD_BLOCK_HEADING, segmentToolNames } from "../../src/mcp/instruction-segments.ts";
import { buildInstructions } from "../../src/mcp/instructions.ts";
import { resolveToolSurface } from "../../src/mcp/profiles.ts";
import { MCPServer, type MCPServerRuntimeOptions } from "../../src/mcp/server.ts";
import { buildToolTable, evaluateToolSurface, shownToolSurface } from "../../src/mcp/tools.ts";
import { sourcesBelow } from "../helpers/shipped-sources.ts";

const ROOT = resolve(import.meta.dir, "..", "..");
const SKILLS = join(ROOT, "skills");
const TOOL_NAMES = buildToolTable(TOOL_SCOPE.full).map((tool) => tool.name);
const WRITERS = buildToolTable(TOOL_SCOPE.writer).map((tool) => tool.name);
const ANY_TOOL = new RegExp(`(?<![A-Za-z0-9_])(?:${TOOL_NAMES.join("|")})(?![A-Za-z0-9_])`, "gu");

/** A tool's name at the start of a text. */
const OWN_NAME = new RegExp(`^\\s*(?:${TOOL_NAMES.join("|")})(?=:| )`, "u");

/** The sources whose literals reach no agent as a text, each with its reason. */
const NOT_SAID = new Map([
  ["src/core/search/visibility-surface-registry.ts", "a register for the tests of the project"],
  ["src/core/brain/config-template.ts", "comments of the settings file a person edits"],
]);

/** The place that names a tool, by tool. */
type Named = ReadonlyMap<string, ReadonlySet<string>>;

function surface(profileName: string | null, scope?: ToolScope) {
  const resolved = resolveToolSurface({
    profileName,
    ...(scope === undefined ? {} : { explicitScope: scope }),
  });
  return evaluateToolSurface({
    scope: resolved.scope,
    serverName: "test",
    ...(resolved.window === undefined ? {} : { window: resolved.window }),
  });
}

/** The literal texts of one source, without those of a `description`. */
function saidTexts(path: string, text: string): { readonly line: number; readonly text: string }[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === "description") return;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      found.push({ line: line + 1, text: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * Every tool a text names. A literal that is a tool's name alone is a key and
 * no text, and a message of a tool's own file that opens with a name is the tool
 * speaking of itself, which only a listed tool can do.
 */
function readNamedTools(): Named {
  const named = new Map<string, Set<string>>();
  const note = (text: string, place: string): void => {
    for (const [tool] of text.matchAll(ANY_TOOL)) {
      named.set(tool, (named.get(tool) ?? new Set<string>()).add(place));
    }
  };
  for (const file of new Glob("**/*").scanSync({ cwd: SKILLS })) {
    note(readFileSync(join(SKILLS, file), "utf8"), `skills/${file.replaceAll("\\", "/")}`);
  }
  for (const { path, text } of [...sourcesBelow("hooks"), ...sourcesBelow("src")]) {
    if (NOT_SAID.has(path) || !/^(?:hooks|src\/core|src\/mcp)\//u.test(path)) continue;
    // Most sources hold no tool's name at all, and only the others are worth a parse. Without the
    // bounds of a name: an escape before it is a letter here and a line end in the literal.
    if (!TOOL_NAMES.some((tool) => text.includes(tool))) continue;
    const ofTools = /^src\/mcp\/(?:brain\/|[a-z-]+-tools\.ts$)/u.test(path);
    for (const said of saidTexts(path, text)) {
      if (!said.text.trim().includes(" ")) continue;
      note(ofTools ? said.text.replace(OWN_NAME, "") : said.text, `${path}:${said.line}`);
    }
  }
  // The provider of Hermes hands the model the name of a tool to call.
  const provider = "plugins/hermes/provider.py";
  for (const [, tool] of readFileSync(join(ROOT, provider), "utf8").matchAll(/"tool": "(\w+)"/gu)) {
    note(tool!, provider);
  }
  for (const tool of segmentToolNames(TOOL_SCOPE.full)) note(tool, "the server's instructions");
  return named;
}

let named: Named | undefined;
/** What {@link readNamedTools} found, read once for all tests. */
const namedTools = (): Named => (named ??= readNamedTools());

describe("the profile working", () => {
  const working = surface("working");
  const listed = new Set(working.tools.map((tool) => tool.name));

  test("lists every tool a skill, a hook, an instruction or a refusal names", () => {
    const missing = [...namedTools()]
      .filter(([tool]) => !listed.has(tool))
      .map(([tool, places]) => `${tool} is named at ${[...places].join(", ")}`);
    expect(missing).toEqual([]);
  });

  test("holds nothing besides: the writer set, the named tools and the two that fetch", () => {
    const named = namedTools();
    const reasonless = [...listed].filter(
      (tool) =>
        !named.has(tool) &&
        !WRITERS.includes(tool) &&
        !["brain_artifact_get", "tool_hydrate", "second_brain_capabilities"].includes(tool),
    );
    expect(reasonless).toEqual([]);
    for (const tool of [...WRITERS, "brain_artifact_get", "tool_hydrate"]) {
      expect(listed).toContain(tool);
    }
    expect(working.report.withheld.length).toBeGreaterThan(0);
  });

  test("the reading of the texts finds a name in a skill, a hook, a refusal and an injected line", () => {
    const named = namedTools();
    const places = (tool: string): string => [...(named.get(tool) ?? [])].join("\n");
    expect(places("schema_apply_mutations")).toContain("skills/schema-author/");
    expect(places("brain_changes")).toContain("hooks/neighbour-updates.ts:");
    expect(places("brain_research_report")).toContain("src/core/rules/gates/view-guard.ts:");
    expect(places("brain_search")).toContain("src/core/delivery/recall-inject.ts:");
    expect(places("brain_analytics")).toContain("the server's instructions");
    expect(places("brain_context_pack_outcome")).toContain("plugins/hermes/provider.py");
    for (const path of NOT_SAID.keys()) expect(places("brain_append_note")).not.toContain(path);
  });

  test("is chosen by name: without one every tool is listed", () => {
    expect(resolveToolProfile({}).profile).toBe("full");
    for (const name of [null, "full"]) {
      const { tools, report } = surface(name);
      expect(tools.map((tool) => tool.name)).toEqual(TOOL_NAMES);
      expect(report.withheld).toEqual([]);
    }
  });
});

describe("the instructions under working", () => {
  const text = (evaluated: ReturnType<typeof surface>): string =>
    buildInstructions({
      agent: "agent",
      scope: evaluated.report.scope,
      capabilities: evaluated.report,
    });
  const block = (evaluated: ReturnType<typeof surface>): string =>
    text(evaluated).split("\n\n").at(-1)!;

  test("differ from the full ones by the withheld block alone, which names the way to the rest", () => {
    const full = text(surface("full"));
    const working = text(surface("working"));
    expect(working.startsWith(`${full}\n\n`)).toBe(true);
    const added = working.slice(full.length);
    expect(added).toContain("`o2b tool-call <name>`");
    // Without `--target` and `--apply` the install changes no start command.
    expect(added).toContain("`o2b install --target <host> --apply`");
    expect(added).toContain("`mcp_tool_profile`");
    expect(added).not.toContain(WITHHELD_BLOCK_HEADING);
  });

  test("the diagnostic carries the same way, and no other profile's report does", () => {
    const { withheld_remedy: remedy } = surface("working").report;
    expect(block(surface("working"))).toContain(remedy!);
    for (const name of ["full", "writer", "catalog", "recall", "minimal"]) {
      expect(Object.keys(surface(name).report)).not.toContain("withheld_remedy");
      expect(text(surface(name))).not.toContain("o2b tool-call <name>");
    }
  });

  test("the writer server serves the same under working: it withholds nothing", () => {
    const writer = surface("working", TOOL_SCOPE.writer);
    expect(writer.tools).toEqual(surface("writer").tools);
    expect(text(writer)).toBe(text(surface("writer")));
  });

  test("a launch that also disables a tool gets its line and no way past the switch", () => {
    for (const explicitWindow of [{ disabledTools: ["brain_note"] }, { maxTools: 1 }]) {
      const resolved = resolveToolSurface({ profileName: "working", explicitWindow });
      const evaluated = evaluateToolSurface({
        scope: resolved.scope,
        serverName: "test",
        window: resolved.window!,
      });
      const said = text(evaluated);
      expect(said).toContain(WITHHELD_BLOCK_HEADING);
      expect(said).toContain("\n  - brain_note: ");
      expect(said).not.toContain("tool-call");
      expect(Object.keys(evaluated.report)).not.toContain("withheld_remedy");
    }
  });

  test("an allow list of the launch replaces the profile's window and its way", () => {
    const resolved = resolveToolSurface({
      profileName: "working",
      explicitWindow: { allowedTools: ["brain_search"] },
    });
    const { report } = evaluateToolSurface({
      scope: resolved.scope,
      serverName: "test",
      window: resolved.window!,
    });
    expect(report.available.map(({ name }) => name)).toEqual([
      "second_brain_capabilities",
      "brain_search",
    ]);
    expect(Object.keys(report)).not.toContain("withheld_remedy");
  });
});

describe("a server that withholds tools for good names no way to them", () => {
  const reading = (profileName: string) => {
    const { scope, window } = resolveToolSurface({ profileName });
    return shownToolSurface(
      { scope, serverName: "test", ...(window === undefined ? {} : { window }) },
      true,
    );
  };

  test.each(["working", "catalog"])("%s, started to read only", async (profile) => {
    const { report } = await reading(profile);
    expect(Object.keys(report)).not.toContain("withheld_remedy");
    for (const harness of [undefined, "claude-code"] as const) {
      const said = buildInstructions({
        agent: "agent",
        scope: report.scope,
        capabilities: report,
        ...(harness === undefined ? {} : { harness }),
      });
      expect(said).not.toContain("tool-call");
      expect(said).not.toContain("mcp_tool_profile");
    }
  });

  test("catalog on Claude Code, with a tool switched off", () => {
    const { report } = evaluateToolSurface({
      scope: TOOL_SCOPE.catalog,
      serverName: "test",
      window: { disabledTools: ["brain_tiers"] },
    });
    const said = buildInstructions({
      agent: "agent",
      scope: TOOL_SCOPE.catalog,
      capabilities: report,
      harness: "claude-code",
    });
    expect(said).toContain("This host can call only the tools listed.");
    expect(said).not.toContain("tool-call");
  });
});

describe("tool_hydrate under working", () => {
  interface Hydrated {
    readonly tools?: ReadonlyArray<{ readonly name: string; readonly withheld?: boolean }>;
    readonly catalog?: ReadonlyArray<{ readonly name: string; readonly withheld?: boolean }>;
    readonly withheld_remedy?: string;
  }

  const hydrate = async (
    profileName: string,
    args: Record<string, unknown>,
    runtime: MCPServerRuntimeOptions = {},
  ): Promise<Hydrated> => {
    const { scope, window } = resolveToolSurface({ profileName });
    const server = new MCPServer(
      { vault: null },
      { scope, ...(window === undefined ? {} : { capabilityWindow: window }), ...runtime },
    );
    const { structuredContent } = await server.callTool("tool_hydrate", args);
    return structuredContent as Hydrated;
  };
  const NAMES = { names: ["brain_tiers", "brain_search"] };
  const marks = (tools: Hydrated["tools"]) =>
    Object.fromEntries((tools ?? []).map(({ name, withheld }) => [name, withheld]));

  test("marks what a call here is refused for and names the way", async () => {
    const some = await hydrate("working", NAMES);
    expect(marks(some.tools)).toEqual({ brain_tiers: true, brain_search: undefined });
    expect(some.withheld_remedy).toContain("`o2b tool-call <name>`");
    const { catalog, withheld_remedy: remedy } = await hydrate("working", {});
    expect(marks(catalog)).toMatchObject({ brain_tiers: true, brain_search: undefined });
    expect(remedy).toBe(some.withheld_remedy!);
  });

  test("says nothing of it where every tool is callable, or none asked for is withheld", async () => {
    for (const [profile, args] of [
      ["full", NAMES],
      ["catalog", NAMES],
      ["working", { names: ["brain_search"] }],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one case after the other
      expect(JSON.stringify(await hydrate(profile, args))).not.toContain('"withheld');
    }
  });

  test("a server that only reads names no way", async () => {
    const { tools, withheld_remedy: remedy } = await hydrate("working", NAMES, { readOnly: true });
    expect(tools!.map(({ name }) => name)).toContain("brain_search");
    expect(remedy).toBeUndefined();
  });
});
