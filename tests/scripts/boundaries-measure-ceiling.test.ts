import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { LoadNumbers } from "../../scripts/boundaries/routes.ts";
import { catalogue, declaration } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, run, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { treeOf, copyOf } = gateFixtures(mkTemp);

const MAIN = "src/cli/main.ts";
const COMMAND = "src/cli/show.ts";
const TOOLS = "src/mcp/index.ts";
const TOOL = "src/mcp/show-tool.ts";
const HOOK = "hooks/show.ts";
const DOOR = "src/core/m/index.ts";

/**
 * The command reads two inner files of the module `core/m` by static
 * imports; its door offers one of them in the group `reads` of a handle,
 * and a group `writes` of three files nothing asks for.
 */
const TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue({ name: "core/m", layer: "domain" }),
  [MAIN]: `import { dispatch } from "./dispatch.ts";\nexport const main = dispatch;\n`,
  "src/cli/dispatch.ts": `export const dispatch = async (): Promise<unknown> => import("./show.ts");\n`,
  [COMMAND]: `import { read } from "../core/m/read.ts";\nimport { extra } from "../core/m/extra.ts";\nexport async function show(): Promise<number> {\n  return read() + extra;\n}\n`,
  [TOOLS]: `import { tool } from "./show-tool.ts";\nexport const tools = [tool];\n`,
  [TOOL]: `export async function tool(): Promise<number> {\n  const { read } = await import("../core/m/read.ts");\n  return read();\n}\n`,
  "src/openclaw/index.ts": `export const openclaw = 1;\n`,
  [HOOK]: `import { help } from "./lib/help.ts";\nexport const hook = help;\n`,
  "hooks/lib/help.ts": `export const help = async (): Promise<unknown> => import("../../src/core/m/extra.ts");\n`,
  "src/core/m/module.json": declaration("domain"),
  [DOOR]: `export { openM } from "./open.ts";\n`,
  "src/core/m/open.ts": `export function openM() {\n  const handle = {\n    async reads() {\n      const read = await import("./read.ts");\n      return { read: read.read };\n    },\n    async writes() {\n      const [a, b] = await Promise.all([import("./write.ts"), import("./extra.ts")]);\n      return { write: a.write, extra: b.extra };\n    },\n    async groups(...names: ReadonlyArray<"reads" | "writes">) {\n      return Promise.all(names.map((name) => handle[name]()));\n    },\n  };\n  return handle;\n}\n`,
  "src/core/m/read.ts": `export const read = (): number => 1;\n`,
  "src/core/m/extra.ts": `export const extra = 1;\n`,
  "src/core/m/write.ts": `import { deep } from "./deep.ts";\nexport const write = deep;\n`,
  "src/core/m/deep.ts": `export const deep = 1;\n`,
};

const BASE = treeOf(TREE);

function saved(root: string): string {
  const dir = join(mkTemp("o2b-ceiling-saved-"), "saved");
  expect(run(root, ["--measure", "--save", dir]).code).toBe(0);
  return dir;
}

const numbersPath = (dir: string): string => join(dir, "numbers.json");

function numbersOf(root: string): LoadNumbers {
  return JSON.parse(readFileSync(numbersPath(saved(root)), "utf8")) as LoadNumbers;
}

const DIR = saved(BASE);
const NUMBERS = JSON.parse(readFileSync(numbersPath(DIR), "utf8")) as LoadNumbers;

function changed(files: Readonly<Record<string, string>>): string {
  const head = copyOf(BASE);
  write(head, files);
  return head;
}

function ceilingFile(value: unknown): string {
  const path = join(mkTemp("o2b-ceiling-file-"), "loads-before.json");
  writeFileSync(path, JSON.stringify(value));
  return path;
}

function held(root: string, ceiling = numbersPath(DIR), ...argv: ReadonlyArray<string>) {
  return run(root, ["--measure", "--compare", DIR, "--ceiling", ceiling, ...argv]);
}

const above = (stdout: string): string[] =>
  stdout.split("\n").filter((line) => line.startsWith("above "));

const opens = (call: string): string =>
  `import { openM } from "../core/m/index.ts";\nexport async function show(): Promise<unknown> {\n  return ${call};\n}\n`;

describe("the numbers of a saved measurement", () => {
  test("a point counts what its import loads, a route what the program loads on the way", () => {
    expect(NUMBERS.points[COMMAND]).toBe(3);
    expect(NUMBERS.routes).toEqual({
      // The start of the program, the command and its two inner files.
      [COMMAND]: 5,
      // The start of the server with the tool, and the file the tool opens.
      [TOOL]: 3,
      // The hook, its helper and the file the helper opens.
      [HOOK]: 3,
      "src/openclaw/index.ts": 1,
    });
  });

  test("of a handle only the groups the caller names are counted", () => {
    const start = 2 + 1 + 2;
    const route = (call: string): number | undefined =>
      numbersOf(changed({ [COMMAND]: opens(call) })).routes[COMMAND];
    expect(route("openM()")).toBe(start);
    expect(route("(await openM().reads()).read()")).toBe(start + 1);
    expect(route("openM().writes()")).toBe(start + 3);
    expect(route(`openM().groups("reads", "writes")`)).toBe(start + 4);
  });

  test("a door opened on demand and a helper of another caller are followed", () => {
    const behind = `export async function show(): Promise<unknown> {\n  const { openM } = await import("../core/m/index.ts");\n  return openM().reads();\n}\n`;
    expect(numbersOf(changed({ [COMMAND]: behind })).routes[COMMAND]).toBe(6);
    const helper = changed({
      "src/mcp/contract.ts": `import { openM } from "../core/m/index.ts";\nexport const reads = () => openM().reads();\nexport const writes = () => openM().writes();\n`,
      [TOOL]: `import { reads } from "./contract.ts";\nexport const tool = async (): Promise<unknown> => reads();\n`,
    });
    // The server, the tool, the helper, the door, its opener and the one group.
    expect(numbersOf(helper).routes[TOOL]).toBe(6);
  });
});

describe("the comparison with recorded numbers", () => {
  test("an even exchange has no finding", () => {
    expect(above(held(BASE).stdout)).toEqual([]);
    expect(held(BASE).code).toBe(0);
    // Two inner files leave the command, the door and its opener come; `read` stays in both.
    const even = changed({
      [COMMAND]: `import { DOORS } from "../core/m/index.ts";\nexport const show = DOORS;\n`,
      [DOOR]: `export { DOORS } from "./read.ts";\n`,
      "src/core/m/read.ts": `export const read = (): number => 1;\nexport const DOORS = 1;\n`,
    });
    const result = held(even);
    expect(above(result.stdout)).toEqual([]);
    expect(result.stdout).toContain("figure ceiling 0 above\n");
    expect(result.code).toBe(0);
  });

  test("a route that loads more than its number is named with both numbers", () => {
    const result = held(changed({ [COMMAND]: opens("(await openM().reads()).read()") }));
    expect(above(result.stdout)).toEqual([`above route ${COMMAND} 6 5`]);
    expect(result.stdout).toContain("figure ceiling 1 above\n");
    expect(result.code).toBe(1);
  });

  test("a point that loads more than its number is named as well, where the sets admit the door", () => {
    const head = changed({
      [TOOLS]: `import { tool } from "./show-tool.ts";\nimport { openM } from "../core/m/index.ts";\nexport const tools = [tool, openM];\n`,
      "src/core/m/open.ts": `export const openM = 1;\n`,
      [DOOR]: `export const openM = 1;\n`,
    });
    expect(run(head, ["--measure", "--compare", DIR]).code).toBe(0);
    const result = held(head);
    expect(above(result.stdout)).toEqual([`above point ${TOOLS} 3 2`, `above route ${TOOL} 4 3`]);
    expect(result.code).toBe(1);
  });

  test("a number below the saved count holds, and one above it does not raise the finding", () => {
    const lower = { points: NUMBERS.points, routes: { ...NUMBERS.routes, [COMMAND]: 4 } };
    expect(above(held(BASE, ceilingFile(lower)).stdout)).toEqual([`above route ${COMMAND} 5 4`]);
    const higher = { points: NUMBERS.points, routes: { ...NUMBERS.routes, [COMMAND]: 6 } };
    const grown = changed({ [COMMAND]: opens("(await openM().reads()).read()") });
    expect(above(held(grown, ceilingFile(higher)).stdout)).toEqual([]);
  });

  test("without a number a point and a route may not grow against the saved tree", () => {
    const empty = ceilingFile({ points: {}, routes: {} });
    expect(held(BASE, empty).code).toBe(0);
    const grown = changed({
      [COMMAND]: `${TREE[COMMAND]}import { deep } from "../core/m/deep.ts";\nexport { deep };\n`,
    });
    expect(above(held(grown, empty).stdout)).toEqual([
      `above point ${COMMAND} 4 3`,
      `above route ${COMMAND} 6 5`,
    ]);
  });

  test("a new command has no number and nothing to be held to", () => {
    const fresh = changed({
      "src/cli/dispatch.ts": `export const dispatch = async (): Promise<unknown> => [import("./show.ts"), import("./new.ts")];\n`,
      "src/cli/new.ts": `export const fresh = 1;\n`,
    });
    expect(above(held(fresh).stdout)).toEqual([]);
  });

  test("a moved command is held to the number of its old place", () => {
    const plan = join(mkTemp("o2b-ceiling-plan-"), "moves.json");
    const to = "src/cli/shown.ts";
    writeFileSync(
      plan,
      JSON.stringify({ until: "the move is done", moves: [{ from: COMMAND, to }] }),
    );
    const moved = changed({
      "src/cli/dispatch.ts": `export const dispatch = async (): Promise<unknown> => import("./shown.ts");\n`,
      [to]: opens("(await openM().reads()).read()"),
    });
    expect(above(held(moved, numbersPath(DIR), "--plan", plan).stdout)).toEqual([
      `above route ${to} 6 5`,
    ]);
  });

  test("a file that is no list of numbers, and a form that takes none, are usage errors", () => {
    for (const bad of [[], { points: {} }, { points: {}, routes: { [COMMAND]: "5" } }]) {
      const result = held(BASE, ceilingFile(bad));
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("--ceiling: ");
    }
    expect(run(BASE, ["--measure", "--module", "core/m", "--ceiling", numbersPath(DIR)]).code).toBe(
      2,
    );
    const plan = join(mkTemp("o2b-ceiling-plan-"), "moves.json");
    writeFileSync(plan, JSON.stringify({ until: "the move is done", moves: [] }));
    expect(held(BASE, numbersPath(DIR), "--exact", "--plan", plan).code).toBe(2);
  });
});
