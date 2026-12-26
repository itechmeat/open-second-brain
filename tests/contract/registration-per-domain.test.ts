/**
 * Registrations per owner: the composers that build the command manifest
 * and the tool table from per-owner files, exercised on synthetic input,
 * and the real tree's ownership checked against the planned modules.
 *
 * The recorded surfaces themselves are held byte for byte by
 * `cli-surface.test.ts` and `mcp-surface.test.ts`; this file proves that
 * composition is independent of contribution order and that every
 * ambiguous contribution fails with a message naming it.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  addInheritedFlags,
  command,
  composeCommands,
  flag,
  runnable,
  type CliCommandManifest,
  type CliRegistration,
} from "../../src/cli/registrations/compose.ts";
import {
  brainTools,
  composeTools,
  instantiateTable,
  windowTools,
  writerSet,
  writerTools,
  type ToolRegistration,
} from "../../src/mcp/registrations/compose.ts";
import { BRAIN_TOOLS } from "../../src/mcp/brain-tools.ts";
import { TOOL_HYDRATE_NAME } from "../../src/mcp/hydrate-tool.ts";
import type { ServerContext, ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { buildToolTable, findTool } from "../../src/mcp/tools.ts";
import { renderMcpTools } from "../../scripts/mcp-surface.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The children of the root, composed from `groups` joined in the given order. */
function composeGroups(
  groups: ReadonlyArray<ReadonlyArray<CliRegistration>>,
): CliCommandManifest[] {
  return composeCommands(groups.flat());
}

/** Every node of `nodes` and below, frozen or not. */
function allFrozen(nodes: ReadonlyArray<CliCommandManifest>): boolean {
  return nodes.every(
    (node) =>
      Object.isFrozen(node) &&
      (node.flags ?? []).every((item) => Object.isFrozen(item)) &&
      allFrozen(node.commands ?? []),
  );
}

describe("command composition", () => {
  // Owner A holds the runnable namespace `ns`, its first and third
  // children, and the shell of the nested `ns deep`; owner B holds the
  // middle child of `ns`, one child of `ns deep`, and `b` with a child
  // that repeats the local name `status`, this one declaring JSON.
  const OWNER_A: ReadonlyArray<CliRegistration> = [
    { parent: "", position: 0, node: runnable("ns", "A namespace", [flag("vault", "string")]) },
    { parent: "ns", position: 0, node: command("status", "First", [flag("config", "string")]) },
    { parent: "ns", position: 2, node: command("deep", "Nested") },
    { parent: "ns deep", position: 1, node: command("leaf-a", "Second of deep") },
  ];
  const OWNER_B: ReadonlyArray<CliRegistration> = [
    { parent: "ns", position: 1, node: command("middle", "Middle") },
    { parent: "ns deep", position: 0, node: command("leaf-b", "First of deep") },
    {
      parent: "",
      position: 1,
      node: command(
        "b",
        "Intact",
        [],
        [command("status", "Second", [flag("json", "boolean"), flag("all", "boolean")])],
      ),
    },
  ];

  const EXPECTED =
    '[{"name":"ns","summary":"A namespace","flags":[{"name":"vault","type":"string"}],' +
    '"commands":[{"name":"status","summary":"First","flags":[{"name":"config","type":"string"}]},' +
    '{"name":"middle","summary":"Middle"},' +
    '{"name":"deep","summary":"Nested","commands":[{"name":"leaf-b","summary":"First of deep"},' +
    '{"name":"leaf-a","summary":"Second of deep"}]}],"runnable":true},' +
    '{"name":"b","summary":"Intact","commands":[{"name":"status","summary":"Second",' +
    '"flags":[{"name":"json","type":"boolean"},{"name":"all","type":"boolean"}]}]}]';

  test("interleaved owners give the same exact tree in either order", () => {
    const forward = composeGroups([OWNER_A, OWNER_B]);
    const backward = composeGroups([OWNER_B, OWNER_A]);
    expect(JSON.stringify(forward)).toBe(EXPECTED);
    expect(JSON.stringify(backward)).toBe(EXPECTED);
    const reversedEach = composeGroups([OWNER_B.toReversed(), OWNER_A.toReversed()]);
    expect(JSON.stringify(reversedEach)).toBe(EXPECTED);
  });

  test("every composed node is frozen and positions never reach the tree", () => {
    const tree = composeGroups([OWNER_A, OWNER_B]);
    expect(allFrozen(tree)).toBe(true);
    expect(JSON.stringify(tree)).not.toContain("position");
    expect(JSON.stringify(tree)).not.toContain("parent");
  });

  test("a repeated local name keeps its own flags and gains one JSON flag by inheritance", () => {
    const root = addInheritedFlags({
      command: "o2b",
      flags: [],
      commands: composeGroups([OWNER_B, OWNER_A]),
    });
    const ns = root.commands.find((item) => item.name === "ns")!;
    const b = root.commands.find((item) => item.name === "b")!;
    const nsStatus = ns.commands!.find((item) => item.name === "status")!;
    const bStatus = b.commands!.find((item) => item.name === "status")!;
    expect(nsStatus.flags!.map((item) => [item.name, item.inherited === true])).toEqual([
      ["config", false],
      ["json", true],
    ]);
    expect(bStatus.flags!.map((item) => [item.name, item.inherited === true])).toEqual([
      ["json", false],
      ["all", false],
    ]);
  });

  test("a full path registered twice fails and names the path", () => {
    expect(() =>
      composeCommands([
        ...OWNER_A,
        { parent: "ns", position: 3, node: command("status", "Again") },
      ]),
    ).toThrow('command "ns status" is registered twice');
  });

  test("a path inside an intact subtree registered again fails", () => {
    expect(() =>
      composeCommands([
        ...OWNER_B,
        ...OWNER_A,
        { parent: "b", position: 4, node: command("status", "Again") },
      ]),
    ).toThrow('command "b status" is registered twice');
  });

  test("a missing parent fails and names it", () => {
    expect(() =>
      composeCommands([
        ...OWNER_A,
        { parent: "ns absent", position: 0, node: command("orphan", "Orphan") },
      ]),
    ).toThrow('no registration provides the parent "ns absent"');
  });

  test("a node holding children cannot also receive children", () => {
    expect(() =>
      composeCommands([...OWNER_B, { parent: "b", position: 5, node: command("other", "Other") }]),
    ).toThrow('command "b" holds its own children and also receives children');
  });

  test("tied sibling positions fail and name both paths and the position", () => {
    expect(() =>
      composeCommands([...OWNER_A, { parent: "ns", position: 2, node: command("tie", "Tie") }]),
    ).toThrow('commands "ns deep" and "ns tie" share position 2 under "ns"');
    expect(() =>
      composeCommands([
        { parent: "", position: 0, node: command("one", "One") },
        { parent: "", position: 0, node: command("two", "Two") },
      ]),
    ).toThrow('commands "one" and "two" share position 0 under the root');
  });

  test("an empty command name fails under the root and inside a subtree", () => {
    expect(() =>
      composeCommands([
        { parent: "", position: 0, node: command("", "Unnamed") },
        { parent: "", position: 1, node: command("one", "One") },
      ]),
    ).toThrow("a command under the root has an empty name");
    expect(() =>
      composeCommands([
        { parent: "", position: 0, node: command("one", "One", [], [command("", "Unnamed")]) },
      ]),
    ).toThrow('a command under "one" has an empty name');
  });

  for (const position of [-1, 1.5, Number.NaN]) {
    test(`position ${String(position)} is rejected before sorting`, () => {
      expect(() =>
        composeCommands([
          { parent: "", position: 0, node: command("one", "One") },
          { parent: "", position, node: command("bad", "Bad") },
        ]),
      ).toThrow(`command registration "bad" has an invalid position ${String(position)}`);
    });
  }
});

/** A synthetic definition whose handler answers with its own name. */
function tool(name: string, extra: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    name,
    kind: "read",
    description: `The synthetic tool ${name}.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: () => ({ answered_by: name }),
    ...extra,
  };
}

/** The names of `tools`, in order. */
function names(tools: ReadonlyArray<ToolDefinition>): string[] {
  return tools.map((item) => item.name);
}

describe("tool composition", () => {
  // One array spans both owners, the way a family array of the real
  // tree does; the table order, the writer order and the window order
  // all differ.
  const MIXED: ReadonlyArray<ToolDefinition> = [
    tool("tool_a"),
    tool("tool_b"),
    tool("tool_c", { hidden: true }),
    tool("tool_d"),
  ];
  const INLINE: ReadonlyArray<ToolDefinition> = [tool("tool_inline")];
  const buildFactory = (table: () => ReadonlyArray<ToolDefinition>): ToolDefinition =>
    tool("tool_factory", {
      handler: () => ({ listed: names(table()) }),
    });

  const OWNER_X: ReadonlyArray<ToolRegistration> = [
    { tool: "tool_a", from: MIXED, position: 0, writer: 1, brain: true },
    { tool: "tool_c", from: MIXED, position: 2, windows: { narrow: 1 }, brain: true },
    { tool: "tool_inline", position: 4 },
  ];
  const OWNER_Y: ReadonlyArray<ToolRegistration> = [
    { tool: "tool_d", from: MIXED, position: 3, windows: { narrow: 0 } },
    { tool: "tool_factory", build: buildFactory, position: 5 },
    { tool: "tool_b", from: MIXED, position: 1, writer: 0, brain: true },
  ];
  const ORDERS = [
    [...OWNER_X, ...OWNER_Y],
    [...OWNER_Y, ...OWNER_X],
  ];

  test("either contribution order gives one table with the same definitions", () => {
    for (const registrations of ORDERS) {
      const table = instantiateTable(composeTools(registrations, INLINE));
      expect(names(table)).toEqual([
        "tool_a",
        "tool_b",
        "tool_c",
        "tool_d",
        "tool_inline",
        "tool_factory",
      ]);
      for (const [index, definition] of MIXED.entries()) expect(table[index]).toBe(definition);
      expect(table[4]).toBe(INLINE[0]!);
    }
  });

  test("handlers stay bound to their own definitions", async () => {
    const table = instantiateTable(composeTools(ORDERS[1]!, INLINE));
    const ctx = {} as ServerContext;
    const tools = table.slice(0, 5);
    const answers = await Promise.all(tools.map((definition) => definition.handler(ctx, {})));
    expect(answers).toEqual(tools.map((definition) => ({ answered_by: definition.name })));
  });

  test("a hidden tool stays hidden and is found by name", () => {
    const table = instantiateTable(composeTools(ORDERS[0]!, INLINE));
    const hidden = findTool(table, "tool_c");
    expect(hidden).toBe(MIXED[2]!);
    expect(hidden.hidden).toBe(true);
  });

  test("the factory runs once per table and sees the finished table, itself included", async () => {
    const entries = composeTools(ORDERS[0]!, INLINE);
    const first = instantiateTable(entries);
    const second = instantiateTable(entries);
    expect(first[5]).not.toBe(second[5]);
    expect(await first[5]!.handler({} as ServerContext, {})).toEqual({ listed: names(first) });
  });

  test("the writer scope follows table order and the writer set its own order", () => {
    for (const registrations of ORDERS) {
      expect(names(writerTools(composeTools(registrations, INLINE)))).toEqual(["tool_a", "tool_b"]);
      expect(writerSet(registrations)).toEqual(["tool_b", "tool_a"]);
      expect(windowTools(registrations, "narrow")).toEqual(["tool_d", "tool_c"]);
      expect(windowTools(registrations, "absent")).toEqual([]);
      expect(names(brainTools(registrations))).toEqual(["tool_a", "tool_b", "tool_c"]);
    }
  });

  const REJECTIONS: Array<[string, ReadonlyArray<ToolRegistration>, string]> = [
    [
      "a duplicate name",
      [...OWNER_X, { tool: "tool_a", from: MIXED, position: 9 }],
      'tool "tool_a" is registered twice',
    ],
    [
      "a missing definition",
      [{ tool: "tool_absent", from: MIXED, position: 0 }],
      'no definition of tool "tool_absent"',
    ],
    [
      "an ambiguous definition",
      [{ tool: "tool_a", from: [...MIXED, tool("tool_a")], position: 0 }],
      '2 definitions of tool "tool_a"',
    ],
    [
      "repeated membership in a window",
      [{ tool: "tool_a", from: MIXED, position: 0, writer: 0, windows: { narrow: 0 } }],
      'tool "tool_a" is in the writer set and again in window "narrow"',
    ],
    [
      "a tie in table positions",
      [...OWNER_X, { tool: "tool_d", from: MIXED, position: 2 }],
      'tools "tool_c" and "tool_d" share table position 2',
    ],
    [
      "a tie in writer positions",
      [...OWNER_X, { tool: "tool_b", from: MIXED, position: 1, writer: 1 }],
      'tools "tool_a" and "tool_b" share writer position 1',
    ],
    [
      "a tie in window positions",
      [...OWNER_X, { tool: "tool_d", from: MIXED, position: 3, windows: { narrow: 1 } }],
      'tools "tool_c" and "tool_d" share position 1 in window "narrow"',
    ],
    [
      "a writing tool that does not state whether it replaces",
      [{ tool: "tool_w", from: [tool("tool_w", { kind: "write" })], position: 0 }],
      'the writing tool "tool_w" does not state `replaces`',
    ],
    [
      "a reading tool that states whether it replaces",
      [{ tool: "tool_a", from: MIXED, position: 0, replaces: false }],
      'the reading tool "tool_a" states `replaces`',
    ],
    [
      "a factory in the writer set",
      [{ tool: "tool_factory", build: buildFactory, position: 0, writer: 0 }],
      'the built tool "tool_factory" cannot be a writer',
    ],
  ];
  for (const position of [-1, 1.5, Number.NaN]) {
    const shown = String(position);
    REJECTIONS.push(
      [
        `table position ${shown}`,
        [{ tool: "tool_a", from: MIXED, position }],
        `tool "tool_a" has an invalid table position ${shown}`,
      ],
      [
        `writer position ${shown}`,
        [{ tool: "tool_a", from: MIXED, position: 0, writer: position }],
        `tool "tool_a" has an invalid writer position ${shown}`,
      ],
      [
        `window position ${shown}`,
        [{ tool: "tool_a", from: MIXED, position: 0, windows: { narrow: position } }],
        `tool "tool_a" has an invalid position ${shown} in window "narrow"`,
      ],
    );
  }
  for (const [title, registrations, message] of REJECTIONS) {
    test(`${title} is rejected with a message naming it`, () => {
      expect(() => composeTools(registrations, INLINE)).toThrow(message);
    });
  }

  test("a built tool states whether it replaces as any other does", () => {
    const table = (replaces?: boolean) =>
      instantiateTable(
        composeTools(
          [
            {
              tool: "tool_factory",
              build: () => tool("tool_factory", { kind: "write" }),
              position: 0,
              ...(replaces === undefined ? {} : { replaces }),
            },
          ],
          [],
        ),
      );
    expect(() => table()).toThrow('the writing tool "tool_factory" does not state `replaces`');
    expect(table(true)[0]!.replaces).toBe(true);
  });

  test("a factory that builds another name is rejected", () => {
    const entries = composeTools([{ tool: "tool_other", build: buildFactory, position: 0 }], []);
    expect(() => instantiateTable(entries)).toThrow(
      'the factory of tool "tool_other" built "tool_factory"',
    );
  });
});

describe("the real tool table", () => {
  test("BRAIN_TOOLS is frozen and spans brain_feedback through brain_rules of the record", () => {
    const record = readFileSync(
      resolve(REPO_ROOT, "tests/contract/snapshots/mcp-registry-meta.txt"),
      "utf8",
    );
    const recorded = record
      .split(/\r?\n/)
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => line.split(" ")[0]!);
    const first = recorded.indexOf("brain_feedback");
    const last = recorded.indexOf("brain_rules");
    expect(first).toBeGreaterThan(-1);
    expect(last).toBeGreaterThan(first);
    expect(Object.isFrozen(BRAIN_TOOLS)).toBe(true);
    expect(names(BRAIN_TOOLS)).toEqual(recorded.slice(first, last + 1));
  });

  test("full, catalog and full again: hidden marks stay on the catalog view", async () => {
    const fullBefore = buildToolTable("full");
    const catalog = buildToolTable("catalog");
    const fullAfter = buildToolTable("full");
    expect(fullBefore.filter((item) => item.hidden === true)).toEqual([]);
    expect(fullAfter.filter((item) => item.hidden === true)).toEqual([]);
    expect(names(fullAfter)).toEqual(names(fullBefore));
    const hiddenName = "brain_search";
    const hidden = findTool(catalog, hiddenName);
    expect(hidden.hidden).toBe(true);
    expect(findTool(fullAfter, hiddenName).hidden).toBeUndefined();
    const hydrate = findTool(catalog, TOOL_HYDRATE_NAME);
    expect(hydrate.hidden).toBeUndefined();
    const answer = (await hydrate.handler({} as ServerContext, {
      names: [hiddenName, TOOL_HYDRATE_NAME],
    })) as { tools: Array<{ name: string }>; unknown: string[] };
    expect(answer.tools.map((item) => item.name)).toEqual([hiddenName, TOOL_HYDRATE_NAME]);
    expect(answer.unknown).toEqual([]);
  });

  test("every full or catalog table has its own hydrate tool and the writer table none", () => {
    const hydrates = [
      buildToolTable("full"),
      buildToolTable("catalog"),
      buildToolTable("full"),
    ].map((table) => findTool(table, TOOL_HYDRATE_NAME));
    expect(new Set(hydrates).size).toBe(3);
    const writer = buildToolTable("writer");
    expect(names(writer)).not.toContain(TOOL_HYDRATE_NAME);
    expect(names(writer)).toEqual(
      names(buildToolTable("full")).filter((name) => names(writer).includes(name)),
    );
  });

  test("two adjacent visible tools exchanged change the rendered tools/list", () => {
    const table = buildToolTable("full");
    const swapped = [table[1]!, table[0]!, ...table.slice(2)];
    expect(swapped.length).toBe(table.length);
    expect(renderMcpTools(swapped)).not.toBe(renderMcpTools(table));
    const back = [swapped[1]!, swapped[0]!, ...swapped.slice(2)];
    expect(renderMcpTools(back)).toBe(renderMcpTools(table));
  });
});

/** Every owner file under `root`: each `.ts` file but the two shared ones. */
function ownerFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".ts") && path !== "compose.ts" && path !== "owners.ts")
    .toSorted();
}

describe("the registration files", () => {
  const SURFACES = [
    { root: "src/cli/registrations", exported: "COMMAND_REGISTRATIONS", owners: "COMMAND_OWNERS" },
    { root: "src/mcp/registrations", exported: "TOOL_REGISTRATIONS", owners: "TOOL_OWNERS" },
  ] as const;

  for (const surface of SURFACES) {
    test(`every file under ${surface.root} registers something and is listed once`, async () => {
      const root = resolve(REPO_ROOT, surface.root);
      const files = ownerFiles(root);
      expect(files.length).toBeGreaterThan(0);
      for (const path of files) {
        expect(path === "cli.ts" || path === "mcp.ts" || path.startsWith("core/")).toBe(true);
      }
      const modules = await Promise.all(
        files.map(
          (path) =>
            import(pathToFileURL(resolve(root, path)).href) as Promise<Record<string, unknown>>,
        ),
      );
      const lists = modules.map((mod) => mod[surface.exported] as ReadonlyArray<unknown>);
      for (const [index, list] of lists.entries()) {
        expect(Array.isArray(list), files[index]).toBe(true);
        expect(list.length, files[index]).toBeGreaterThan(0);
      }
      const owners = (
        (await import(pathToFileURL(resolve(root, "owners.ts")).href)) as Record<string, unknown>
      )[surface.owners] as ReadonlyArray<unknown>;
      expect(owners.length).toBe(lists.length);
      for (const list of lists) expect(owners.filter((item) => item === list).length).toBe(1);
    });
  }

  test("no file under src/mcp/registrations declares a name", () => {
    const root = resolve(REPO_ROOT, "src/mcp/registrations");
    const declaring = ownerFiles(root)
      .concat(["compose.ts", "owners.ts"])
      .filter((path) => /\bname:/.test(readFileSync(resolve(root, path), "utf8")))
      .map((path) => relative(REPO_ROOT, resolve(root, path)));
    expect(declaring).toEqual([]);
  });
});
