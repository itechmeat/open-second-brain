/**
 * The recorded MCP surface (`tests/contract/snapshots/mcp-*.txt`) and the
 * check that holds the tool registry, the named profiles and the resource
 * descriptors to it.
 *
 * The first case is the gate. The server cases bind the rendered texts to
 * what real server objects answer and need no snapshot file. The others
 * prove that the gate can fail. No case edits a tracked file: a changed
 * registry is built as a copy of the table here, and every file the run
 * function writes lies below a temporary root.
 */

import { TOOL_SCOPES } from "../../src/core/serving/index.ts";
import { beforeAll, describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { TOOL_SURFACE_PROFILES, resolveToolSurface } from "../../src/mcp/profiles.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { type ToolDefinition, wireTool } from "../../src/mcp/tool-contract.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import {
  MCP_SNAPSHOT_HEADER_LINES,
  MCP_SURFACE_SNAPSHOTS,
  MCP_SURFACE_UPDATE_COMMAND,
  profileSurfaces,
  renderMcpProfiles,
  renderMcpRegistryMeta,
  renderMcpResources,
  renderMcpTools,
  runMcpSurface,
  type ProfileSurface,
} from "../../scripts/mcp-surface.ts";
import { captureRun, snapshotRunCases } from "../helpers/surface-snapshot.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const PROFILE_NAMES = Object.keys(TOOL_SURFACE_PROFILES);

const TOOLS_PATH = "tests/contract/snapshots/mcp-tools.txt";
const PROFILES_PATH = "tests/contract/snapshots/mcp-profiles.txt";
const META_PATH = "tests/contract/snapshots/mcp-registry-meta.txt";
const RESOURCES_PATH = "tests/contract/snapshots/mcp-resources.txt";

/** The text after the header lines of a rendered snapshot. */
function body(text: string): string {
  return text.split("\n").slice(MCP_SNAPSHOT_HEADER_LINES).join("\n");
}

/** The body lines of a line-format snapshot, without the empty piece after the final line feed. */
function bodyLines(text: string): string[] {
  const lines = body(text).split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

interface ParsedProfile {
  readonly name: string;
  readonly scope: string;
  readonly listed: string[];
  readonly hidden: string[];
  readonly withheld: string[];
}

const PROFILE_LINE = /^profile (\S+) scope (\S+)$/;
const PROFILE_ENTRY_LINE = /^ {2}(listed|hidden|withheld) (\S+)$/;

/** Read the profiles format back; a line it cannot read throws. */
function parseProfiles(text: string): ParsedProfile[] {
  const profiles: ParsedProfile[] = [];
  for (const line of bodyLines(text)) {
    const head = PROFILE_LINE.exec(line);
    if (head !== null) {
      profiles.push({ name: head[1]!, scope: head[2]!, listed: [], hidden: [], withheld: [] });
      continue;
    }
    const entry = PROFILE_ENTRY_LINE.exec(line);
    const current = profiles.at(-1);
    if (entry === null || current === undefined)
      throw new Error(`unreadable profiles line: ${line}`);
    current[entry[1] as "listed" | "hidden" | "withheld"].push(entry[2]!);
  }
  return profiles;
}

interface ParsedMeta {
  readonly name: string;
  readonly kind: string;
  readonly previewBudget: number | undefined;
  readonly hidden: boolean;
}

const META_LINE = /^(\S+) kind=(\S+) previewBudget=(\S+)( hidden=true)?$/;

/** Read the metadata format back; a line it cannot read throws. */
function parseMeta(text: string): ParsedMeta[] {
  return bodyLines(text).map((line) => {
    const match = META_LINE.exec(line);
    if (match === null) throw new Error(`unreadable metadata line: ${line}`);
    const budget = match[3]!;
    return {
      name: match[1]!,
      kind: match[2]!,
      previewBudget: budget === "none" ? undefined : Number(budget),
      hidden: match[4] !== undefined,
    };
  });
}

/** A hand-built definition; the casts let a case hand the renderers what the types forbid. */
function definition(fields: Record<string, unknown>): ToolDefinition {
  return { kind: "read", handler: () => null, ...fields } as unknown as ToolDefinition;
}

const ALPHA = definition({
  name: "alpha",
  description: "Read alpha",
  inputSchema: { type: "object", properties: {} },
  outputSchema: { type: "object", properties: { count: { type: "number" } } },
});

const BETA = definition({
  name: "beta",
  description: "Write beta",
  kind: "write",
  replaces: false,
  startsPrograms: true,
  previewBudget: 2000,
  inputSchema: {
    type: "object",
    properties: {
      filter: {
        type: "object",
        properties: { tags: { type: "array", items: { type: "string" } } },
      },
    },
    required: ["filter"],
  },
});

const GAMMA = definition({
  name: "gamma",
  description: "Hidden gamma",
  inputSchema: { type: "object" },
  hidden: true,
});

const SMALL_TABLE: ReadonlyArray<ToolDefinition> = [ALPHA, BETA, GAMMA];

const SMALL_TOOLS_RENDERED = `# Open Second Brain MCP tools: the \`tools/list\` answer of the default server.
# Generated by \`bun run scripts/mcp-surface.ts\`; never edit by hand.
{
  "tools": [
    {
      "name": "alpha",
      "description": "Read alpha",
      "inputSchema": {
        "type": "object",
        "properties": {}
      },
      "outputSchema": {
        "type": "object",
        "properties": {
          "count": {
            "type": "number"
          }
        }
      },
      "annotations": {
        "readOnlyHint": true,
        "openWorldHint": false
      }
    },
    {
      "name": "beta",
      "description": "Write beta",
      "inputSchema": {
        "type": "object",
        "properties": {
          "filter": {
            "type": "object",
            "properties": {
              "tags": {
                "type": "array",
                "items": {
                  "type": "string"
                }
              }
            }
          }
        },
        "required": [
          "filter"
        ]
      },
      "annotations": {
        "readOnlyHint": false,
        "destructiveHint": false,
        "openWorldHint": true
      }
    }
  ]
}
`;

const SMALL_SURFACES: ReadonlyArray<ProfileSurface> = [
  {
    name: "compact",
    scope: "catalog",
    listed: [ALPHA, BETA],
    hidden: ["zeta", "eta"],
    withheld: [],
  },
  { name: "tight", scope: "full", listed: [BETA], hidden: [], withheld: ["omega", "delta"] },
];

const SMALL_PROFILES_RENDERED = `# Open Second Brain MCP profiles: what each named tool profile lists, hides and withholds.
# Generated by \`bun run scripts/mcp-surface.ts\`; never edit by hand.
profile compact scope catalog
  listed alpha
  listed beta
  hidden eta
  hidden zeta
profile tight scope full
  listed beta
  withheld delta
  withheld omega
`;

const SMALL_META_RENDERED = `# Open Second Brain MCP registry metadata: dispatch class, preview budget and hidden mark of every tool.
# Generated by \`bun run scripts/mcp-surface.ts\`; never edit by hand.
alpha kind=read previewBudget=none
beta kind=write previewBudget=2000
gamma kind=read previewBudget=none hidden=true
`;

test("the recorded MCP surface matches the code", () => {
  const result = captureRun(runMcpSurface, REPO_ROOT, true);
  expect(result.code, result.stderr).toBe(0);
});

describe("the renderers", () => {
  test("a small table renders to the documented tools form", () => {
    expect(renderMcpTools(SMALL_TABLE)).toBe(SMALL_TOOLS_RENDERED);
  });

  test("small surfaces render to the documented profiles form", () => {
    expect(renderMcpProfiles(SMALL_SURFACES)).toBe(SMALL_PROFILES_RENDERED);
  });

  test("the metadata of a small table renders to the documented form", () => {
    expect(renderMcpRegistryMeta(SMALL_TABLE)).toBe(SMALL_META_RENDERED);
  });

  test("a changed kind or budget changes the metadata", () => {
    const flipped = [definition({ ...ALPHA, kind: "write" }), BETA, GAMMA];
    const rebudgeted = [ALPHA, definition({ ...BETA, previewBudget: 4000 }), GAMMA];
    expect(renderMcpRegistryMeta(flipped)).not.toBe(SMALL_META_RENDERED);
    expect(renderMcpRegistryMeta(rebudgeted)).not.toBe(SMALL_META_RENDERED);
  });

  test("the wire projection keeps key order and drops registry metadata", () => {
    const full = definition({ ...ALPHA, previewBudget: 2000, hidden: true });
    expect(Object.keys(wireTool(full))).toEqual([
      "name",
      "description",
      "inputSchema",
      "outputSchema",
      "annotations",
    ]);
    expect(wireTool(full)).toEqual({
      name: "alpha",
      description: "Read alpha",
      inputSchema: ALPHA.inputSchema,
      outputSchema: ALPHA.outputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    });
    expect(Object.keys(wireTool(BETA))).toEqual([
      "name",
      "description",
      "inputSchema",
      "annotations",
    ]);
  });

  const selfInput: Record<string, unknown> = { type: "object" };
  selfInput["items"] = selfInput;
  const selfOutput: Record<string, unknown> = { type: "object" };
  selfOutput["properties"] = { loop: selfOutput };
  const sparse: unknown[] = ["a"];
  sparse[2] = "b";
  const broken = (fields: Record<string, unknown>): ToolDefinition =>
    definition({
      name: "broken_tool",
      description: "Broken",
      inputSchema: { type: "object" },
      ...fields,
    });

  const refusedTools: ReadonlyArray<{
    readonly title: string;
    readonly table: ToolDefinition[];
    readonly tool: string;
  }> = [
    {
      title: "two tools of one name",
      table: [ALPHA, definition({ ...BETA, name: "alpha" })],
      tool: "alpha",
    },
    {
      title: "an input schema that holds a function",
      table: [broken({ inputSchema: { type: "object", default: () => 1 } })],
      tool: "broken_tool",
    },
    {
      title: "an input schema with a property whose value is undefined",
      table: [broken({ inputSchema: { type: "object", description: undefined } })],
      tool: "broken_tool",
    },
    {
      title: "an input schema with a non-finite number",
      table: [broken({ inputSchema: { type: "number", maximum: Number.POSITIVE_INFINITY } })],
      tool: "broken_tool",
    },
    {
      title: "an input schema with a sparse array",
      table: [broken({ inputSchema: { type: "string", enum: sparse } })],
      tool: "broken_tool",
    },
    {
      title: "an input schema that contains itself",
      table: [broken({ inputSchema: selfInput })],
      tool: "broken_tool",
    },
    {
      title: "an output schema that holds a function",
      table: [broken({ outputSchema: { type: "object", check: () => true } })],
      tool: "broken_tool",
    },
    {
      title: "an output schema that contains itself",
      table: [broken({ outputSchema: selfOutput })],
      tool: "broken_tool",
    },
  ];

  for (const row of refusedTools) {
    test(`a wire projection JSON cannot state is refused: ${row.title}`, () => {
      expect(() => renderMcpTools(row.table)).toThrow(`"${row.tool}"`);
    });
  }

  test("metadata the format cannot hold is refused", () => {
    expect(() => renderMcpRegistryMeta([definition({ ...ALPHA, kind: "delete" })])).toThrow(
      '"alpha"',
    );
    expect(() => renderMcpRegistryMeta([definition({ ...ALPHA, previewBudget: 0 })])).toThrow(
      '"alpha"',
    );
    expect(() =>
      renderMcpRegistryMeta([definition({ ...ALPHA, previewBudget: Number.POSITIVE_INFINITY })]),
    ).toThrow('"alpha"');
    expect(() => renderMcpRegistryMeta([ALPHA, definition({ ...BETA, name: "alpha" })])).toThrow(
      '"alpha"',
    );
  });

  test("a name the profiles format cannot hold is refused", () => {
    const [first] = SMALL_SURFACES;
    expect(() => renderMcpProfiles([{ ...first!, name: "bad name" }])).toThrow('"bad name"');
    expect(() =>
      renderMcpProfiles([{ ...first!, listed: [definition({ ...ALPHA, name: "bad tool" })] }]),
    ).toThrow('"bad tool"');
  });

  test("the rendered metadata is the registry", () => {
    const parsed = parseMeta(renderMcpRegistryMeta());
    const full = buildToolTable("full");
    expect(parsed.map((entry) => entry.name)).toEqual(full.map((tool) => tool.name));
    expect(parsed.map((entry) => entry.hidden)).toEqual(full.map((tool) => tool.hidden === true));
    const byName = new Map(parsed.map((entry) => [entry.name, entry]));
    for (const scope of TOOL_SCOPES) {
      for (const tool of buildToolTable(scope)) {
        const recorded = byName.get(tool.name);
        expect(recorded, `${scope} ${tool.name}`).toBeDefined();
        expect(tool.kind, `${scope} ${tool.name}`).toBe(recorded!.kind as ToolDefinition["kind"]);
        expect(tool.previewBudget, `${scope} ${tool.name}`).toBe(recorded!.previewBudget);
      }
    }
  });

  test("the rendered profiles are the registry", () => {
    const parsed = parseProfiles(renderMcpProfiles());
    expect(parsed.map((profile) => profile.name)).toEqual(Object.keys(TOOL_SURFACE_PROFILES));
    for (const profile of parsed) {
      const scope = TOOL_SURFACE_PROFILES[profile.name]!.scope;
      expect(profile.scope, profile.name).toBe(scope);
      const recorded = [...profile.listed, ...profile.hidden, ...profile.withheld].toSorted();
      const names = buildToolTable(scope)
        .map((tool) => tool.name)
        .toSorted();
      expect(recorded, profile.name).toEqual(names);
    }
  });
});

/**
 * The `tools/list` answer of a profile rebuilt from two rendered texts
 * alone: the listed names of the profile in the profiles text, each with
 * its entry of the tools text.
 */
function answerFromTexts(
  profile: string,
  toolsText: string = renderMcpTools(),
  profilesText: string = renderMcpProfiles(),
): { tools: unknown[] } {
  const parsedTools = (JSON.parse(body(toolsText)) as { tools: Array<{ name: string }> }).tools;
  const byName = new Map(parsedTools.map((tool) => [tool.name, tool]));
  const block = parseProfiles(profilesText).find((entry) => entry.name === profile);
  if (block === undefined) throw new Error(`no profile ${profile} in the profiles text`);
  return {
    tools: block.listed.map((name) => {
      const tool = byName.get(name);
      if (tool === undefined) throw new Error(`listed tool ${name} has no entry in the tools text`);
      return tool;
    }),
  };
}

async function answer(server: MCPServer, method: string): Promise<Record<string, unknown>> {
  const response = (await server.handleRequest({ jsonrpc: "2.0", id: 1, method, params: {} })) as {
    result?: Record<string, unknown>;
    error?: unknown;
  } | null;
  if (response?.result === undefined)
    throw new Error(`${method} answered no result: ${JSON.stringify(response)}`);
  return response.result;
}

const DEFAULT_SERVER = "<default>";
const WRITER_SERVER = "<writer>";

describe("the rendered texts against real servers", () => {
  /** One server per named profile, the default server and the writer server as the plugins start it. */
  const servers = new Map<string, MCPServer>();
  const toolsAnswers = new Map<string, string>();

  beforeAll(async () => {
    for (const name of PROFILE_NAMES) {
      const surface = resolveToolSurface({ profileName: name });
      const runtime = {
        scope: surface.scope,
        ...(surface.window === undefined ? {} : { capabilityWindow: surface.window }),
      };
      servers.set(name, new MCPServer({ vault: mkTemp("o2b-mcp-surface-") }, runtime));
    }
    servers.set(DEFAULT_SERVER, new MCPServer({ vault: mkTemp("o2b-mcp-surface-") }));
    servers.set(
      WRITER_SERVER,
      new MCPServer({ vault: mkTemp("o2b-mcp-surface-") }, { scope: "writer" }),
    );
    const answers = await Promise.all(
      [...servers].map(
        async ([name, server]) =>
          [name, JSON.stringify(await answer(server, "tools/list"))] as const,
      ),
    );
    for (const [name, text] of answers) toolsAnswers.set(name, text);
  });

  test("the rendered tools are what the default server answers", () => {
    expect(toolsAnswers.get(DEFAULT_SERVER)).toBe(
      JSON.stringify(JSON.parse(body(renderMcpTools()))),
    );
  });

  for (const profile of PROFILE_NAMES) {
    test(`the two texts rebuild the answer of every profile: ${profile}`, () => {
      expect(toolsAnswers.get(profile)).toBe(JSON.stringify(answerFromTexts(profile)));
    });
  }

  test("a wrong text does not rebuild the answer", () => {
    const served = toolsAnswers.get("full");
    const table = buildToolTable("full");
    const described = table.map((tool, index) =>
      index === 1 ? definition({ ...tool, description: `${tool.description} Changed.` }) : tool,
    );
    const shrunkIndex = table.findIndex(
      (tool) =>
        Object.keys((tool.inputSchema["properties"] as Record<string, unknown> | undefined) ?? {})
          .length > 0,
    );
    const shrunk = table.map((tool, index) => {
      if (index !== shrunkIndex) return tool;
      const properties = { ...(tool.inputSchema["properties"] as Record<string, unknown>) };
      delete properties[Object.keys(properties)[0]!];
      return definition({ ...tool, inputSchema: { ...tool.inputSchema, properties } });
    });
    const dropped = profileSurfaces().map((surface) =>
      surface.name === "full" ? { ...surface, listed: surface.listed.slice(1) } : surface,
    );
    expect(shrunkIndex).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(answerFromTexts("full", renderMcpTools(described)))).not.toBe(served);
    expect(JSON.stringify(answerFromTexts("full", renderMcpTools(shrunk)))).not.toBe(served);
    expect(JSON.stringify(answerFromTexts("full", undefined, renderMcpProfiles(dropped)))).not.toBe(
      served,
    );
  });

  test("the profiles `full` and `writer` are the two registered servers", () => {
    expect(toolsAnswers.get(DEFAULT_SERVER)).toBe(toolsAnswers.get("full")!);
    expect(toolsAnswers.get(WRITER_SERVER)).toBe(toolsAnswers.get("writer")!);
  });

  for (const profile of PROFILE_NAMES) {
    test(`every server answers the rendered resources: ${profile}`, async () => {
      const server = servers.get(profile)!;
      const { resources } = await answer(server, "resources/list");
      const { resourceTemplates } = await answer(server, "resources/templates/list");
      expect(JSON.stringify({ resources, resourceTemplates })).toBe(
        JSON.stringify(JSON.parse(body(renderMcpResources()))),
      );
    });
  }
});

describe("the run function", () => {
  const { filledRoot, rendered } = snapshotRunCases({
    runner: runMcpSurface,
    snapshots: MCP_SURFACE_SNAPSHOTS,
    mkTemp,
    tempPrefix: "o2b-mcp-surface-",
    files: {
      changedLine: { path: TOOLS_PATH, line: 9 },
      missing: PROFILES_PATH,
      truncated: RESOURCES_PATH,
      finalLineFeed: META_PATH,
      notUtf8: PROFILES_PATH,
    },
  });

  test("the snapshots are the four records in order", () => {
    expect(MCP_SURFACE_SNAPSHOTS.map((entry) => entry.path)).toEqual([
      TOOLS_PATH,
      PROFILES_PATH,
      META_PATH,
      RESOURCES_PATH,
    ]);
  });

  /** The four snapshots with the tools and metadata renderers over a changed copy of the table. */
  function snapshotsOver(table: ReadonlyArray<ToolDefinition>) {
    return [
      { path: TOOLS_PATH, render: () => renderMcpTools(table) },
      { path: PROFILES_PATH, render: () => renderMcpProfiles() },
      { path: META_PATH, render: () => renderMcpRegistryMeta(table) },
      { path: RESOURCES_PATH, render: () => renderMcpResources() },
    ];
  }

  test("a changed description in the registry fails the check on the tools file only", () => {
    const root = filledRoot();
    const table = buildToolTable("full");
    const target = table[2]!;
    const changed = table.map((tool) =>
      tool === target ? definition({ ...tool, description: `${tool.description} Changed.` }) : tool,
    );
    const recordedLine = `      "description": ${JSON.stringify(target.description)},`;
    const lineNumber = rendered(TOOLS_PATH).split("\n").indexOf(recordedLine) + 1;
    const result = captureRun(runMcpSurface, root, true, snapshotsOver(changed));
    expect(lineNumber).toBeGreaterThan(0);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${TOOLS_PATH}: differs at line ${lineNumber}\n`);
    expect(result.stderr).toContain(MCP_SURFACE_UPDATE_COMMAND);
    for (const other of [PROFILES_PATH, META_PATH, RESOURCES_PATH])
      expect(result.stderr).not.toContain(other);
  });

  test("a changed kind in the registry fails the check on the tools and the metadata file", () => {
    const root = filledRoot();
    const table = buildToolTable("full");
    const target = table[3]!;
    const flipped = target.kind === "read" ? "write" : "read";
    const changed = table.map((tool) =>
      tool === target ? definition({ ...tool, kind: flipped }) : tool,
    );
    const lineNumber = MCP_SNAPSHOT_HEADER_LINES + 4;
    const result = captureRun(runMcpSurface, root, true, snapshotsOver(changed));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${META_PATH}: differs at line ${lineNumber}\n`);
    expect(result.stderr).toContain(`  rendered: ${target.name} kind=${flipped} `);
    expect(result.stderr).toContain(`${TOOLS_PATH}: differs at line `);
    expect(result.stderr).toContain(`"readOnlyHint": ${flipped === "read"}`);
  });
});
