/**
 * What `tools/list` tells a host about each tool before a call: whether it
 * only reads, whether it can replace or delete, and whether it can start a
 * program outside the product.
 *
 * The first half holds the composition over generated registrations, the
 * second the real table and what real servers answer. Whether a tool
 * registered as reading leaves the brain unchanged is proven apart, by the
 * bytes of a brain (`token-access-reads.test.ts`,
 * `token-access-read-tools.test.ts`).
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import type { RequestIdentity } from "../../src/core/serving/index.ts";
import { TOOL_SURFACE_PROFILES, resolveToolSurface } from "../../src/mcp/profiles.ts";
import {
  brainTools,
  composeTools,
  instantiateTable,
  type ToolRegistration,
} from "../../src/mcp/registrations/compose.ts";
import { TOOL_OWNERS } from "../../src/mcp/registrations/owners.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { READ_CALLS } from "../../src/mcp/token-access.ts";
import { wireTool, type ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

interface Marks {
  readonly readOnlyHint: boolean;
  readonly destructiveHint?: boolean;
  readonly openWorldHint: boolean;
}

interface ListedTool {
  readonly name: string;
  readonly annotations: Marks;
}

function synthetic(kind: ToolDefinition["kind"], hidden: boolean): ToolDefinition {
  return {
    name: "tool_a",
    kind,
    description: "A synthetic tool.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    ...(hidden ? { hidden } : {}),
    handler: () => null,
  };
}

/** The message a call throws, or `null` when it returns. */
function thrown(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

describe("the composition", () => {
  test("any registration is marked from its kind and its two fields, or refused by name", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("read" as const, "write" as const),
        fc.constantFrom(undefined, true, false),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (kind, replaces, startsPrograms, hidden, built) => {
          const definition = synthetic(kind, hidden);
          const registration: ToolRegistration = {
            tool: "tool_a",
            position: 0,
            ...(built ? { build: () => definition } : { from: [definition], brain: true }),
            ...(replaces === undefined ? {} : { replaces }),
            ...(startsPrograms ? { startsPrograms } : {}),
          };
          const tables = [() => instantiateTable(composeTools([registration], []))];
          if (!built) tables.push(() => brainTools([registration]));
          const stated = replaces !== undefined;
          for (const table of tables) {
            if (stated === (kind === "read")) {
              expect(thrown(table)).toContain('tool "tool_a"');
              expect(thrown(table)).toContain("`replaces`");
              continue;
            }
            const [tool] = table();
            expect(wireTool(tool!).annotations).toEqual({
              readOnlyHint: kind === "read",
              ...(replaces === undefined ? {} : { destructiveHint: replaces }),
              openWorldHint: startsPrograms,
            });
            expect(tool!.handler).toBe(definition.handler);
            expect(tool!.hidden).toBe(definition.hidden);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  test("a writing tool that reaches the list without a statement counts as replacing", () => {
    expect(wireTool(synthetic("write", false)).annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    });
  });
});

/** The words of a form that deletes or overwrites, as a stem: `replaced` counts too. */
const HARMFUL =
  /delete|remove|clear|purge|forget|reset|discard|unset|restore|overwrite|replace|update_note|write_batch|mutations|^(?:edit|merge|rate|rename|update)$/i;

/**
 * The writing tools that use such a word and still only add. Each entry
 * names what stays readable.
 */
const ONLY_ADDS: Readonly<Record<string, string>> = {
  brain_board:
    "`edit` and `merge` are records of their own, and `undo` brings back the former state",
  brain_claims: "`replaced` asks which claim replaced another; the rebuilt graph is derived",
  brain_memory_bridge: "`replace` is what the host did; each write is a record of its own",
  brain_pledge: "`remove` moves the whole page of the pledge to its archive folder",
  brain_topic:
    "`rename` and `merge` are records of their own, and `undo` brings back the former state",
};

/** Every value of every `enum` in a schema, at any depth. */
function enumValues(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(enumValues);
  if (node === null || typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === "enum" && Array.isArray(value) ? value.map(String) : enumValues(value),
  );
}

/** The tools that can start an agent, a declared command, a host's command, `codegraph` or `git`. */
const STARTS_PROGRAMS = [
  // The host's own commands, under `view=hosts`.
  "second_brain_wiring",
  // `codegraph`, the second through the installation's health checks.
  "brain_codegraph_report",
  "vault_health",
  // `git`: the history of a note, the repository a card belongs to, and the
  // state of the checkout a session record is written in.
  "brain_note_history",
  "brain_board",
  "brain_session_checkpoint",
  "brain_session_summary",
  // `git` through the doctor pass, which asks whether derived state is tracked.
  "brain_brief",
  "brain_doctor",
  "brain_health",
  "brain_status",
  "brain_trigger",
  // The command the owner declared for a change of the pulse board.
  "brain_context",
  "brain_pulse",
  // An agent, a resolver or a command the owner declared.
  "brain_dream",
  "brain_hygiene",
  "brain_maintenance",
  "brain_secrets",
];

describe("the real table", () => {
  const table = buildToolTable("full");
  const registrations = new Map(TOOL_OWNERS.flat().map((entry) => [entry.tool, entry]));
  const writing = table.filter((tool) => tool.kind !== "read");
  const marksOf = (name: string): Marks =>
    wireTool(table.find((tool) => tool.name === name)!).annotations;

  test("every tool carries exactly the marks of its kind and its registration", () => {
    expect(registrations.size).toBe(table.length);
    for (const tool of table) {
      const { replaces, startsPrograms } = registrations.get(tool.name)!;
      const expected =
        tool.kind === "read"
          ? { readOnlyHint: true, openWorldHint: startsPrograms === true }
          : {
              readOnlyHint: false,
              destructiveHint: replaces,
              openWorldHint: startsPrograms === true,
            };
      expect({ name: tool.name, marks: wireTool(tool).annotations as Marks }).toEqual({
        name: tool.name,
        marks: expected as Marks,
      });
    }
  });

  test("every writing tool states whether it replaces, and no reading one does", () => {
    const statements = table.map((tool) => ({
      name: tool.name,
      stated: typeof registrations.get(tool.name)!.replaces,
    }));
    expect(statements).toEqual(
      table.map((tool) => ({
        name: tool.name,
        stated: tool.kind === "read" ? "undefined" : "boolean",
      })),
    );
  });

  test("a tool with a form that deletes or overwrites says so, or has a stated reason", () => {
    const harmful = writing.filter((tool) =>
      [tool.name, ...enumValues(tool.inputSchema)].some((word) => HARMFUL.test(word)),
    );
    expect(harmful.length).toBeGreaterThan(Object.keys(ONLY_ADDS).length);
    const unsaid = harmful
      .filter((tool) => registrations.get(tool.name)!.replaces === false)
      .map((tool) => tool.name);
    expect(unsaid.toSorted()).toEqual(Object.keys(ONLY_ADDS).toSorted());
  });

  test("the tools that can start a program outside the product are named", () => {
    const open = table.filter((tool) => wireTool(tool).annotations.openWorldHint);
    expect(open.map((tool) => tool.name).toSorted()).toEqual(STARTS_PROGRAMS.toSorted());
  });

  test("a tool that only reads, one that only adds and two that delete", () => {
    expect(marksOf("brain_query")).toEqual({ readOnlyHint: true, openWorldHint: false });
    for (const adding of ["brain_note", "brain_search"]) {
      expect(marksOf(adding)).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      });
    }
    for (const deleting of ["brain_delete_by_source", "brain_note_lifecycle"]) {
      expect(marksOf(deleting).destructiveHint).toBe(true);
    }
  });

  test("one harmful form among harmless ones marks the tool", () => {
    const { properties } = table.find((tool) => tool.name === "brain_obligation")!.inputSchema;
    expect(enumValues(properties)).toEqual(expect.arrayContaining(["list", "add", "remove"]));
    expect(marksOf("brain_obligation").destructiveHint).toBe(true);
  });

  test("the reading tools that keep a record on request are these three", () => {
    const recording = table
      .filter((tool) => tool.kind === "read" && READ_CALLS[tool.name]?.writing !== undefined)
      .map((tool) => tool.name);
    expect(recording.toSorted()).toEqual([
      "brain_context_pack",
      "brain_pre_compress_pack",
      "brain_query",
    ]);
  });
});

const READER: RequestIdentity = { agent: "ada", via: "token", readOnly: true };

function serverOf(profileName: string): MCPServer {
  const { scope, window } = resolveToolSurface({ profileName });
  return new MCPServer(
    { vault: mkTemp("o2b-annotations-") },
    { scope, ...(window === undefined ? {} : { capabilityWindow: window }) },
  );
}

async function listed(server: MCPServer, identity?: RequestIdentity): Promise<ListedTool[]> {
  const answer = await server.handleRequest(
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    identity,
  );
  return (answer!.result as { tools: ListedTool[] }).tools;
}

describe("the servers", () => {
  const full = new Map(buildToolTable("full").map((tool) => [tool.name, wireTool(tool)]));

  for (const profileName of Object.keys(TOOL_SURFACE_PROFILES)) {
    test(`the marks are the same for every caller of the profile ${profileName}`, async () => {
      const server = serverOf(profileName);
      const tools = await listed(server);
      expect(tools.length).toBeGreaterThan(0);
      for (const tool of tools) {
        expect(tool.annotations).toEqual(full.get(tool.name)!.annotations as Marks);
      }
      expect(await listed(server, READER)).toEqual(tools);
    });
  }

  test("a token that may only read is refused by its own rule, not by the mark", async () => {
    const server = serverOf("full");
    const call = async (name: string, args: Record<string, unknown>) =>
      (await server.handleRequest(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        READER,
      ))!;
    const refused = await call("brain_note", { text: "Shipped the release." });
    expect(refused.error?.message).toContain("the token presented may only read");
    // Marked as writing, and this call of it is a read.
    const served = await call("brain_pledge", { operation: "list" });
    expect(served.error).toBeUndefined();
  });
});
