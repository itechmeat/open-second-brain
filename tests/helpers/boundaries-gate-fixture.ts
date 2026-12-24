/**
 * The starting tree of the gate tests: at least one breach of every
 * rule the gate enforces, in each of the three shapes of an entry, and
 * the baseline the first recording makes of it, written out by hand.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  baselinePathOfUnit,
  compareEntries,
  entryUnit,
  parseEntryLine,
} from "../../scripts/boundaries/entries.ts";
import { writeBoundariesTree } from "./boundaries-tree.ts";

export const EMPTY_CATALOGUE = `{"modules":[]}`;

/** A tree with a breach of each enforced rule and an L1 count of two. */
export const GATE_TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": EMPTY_CATALOGUE,
  "src/core/flat.ts": `export const flat = 1;\n`,
  "src/core/brain/deep.ts": `export const deep = 1;\n`,
  "src/core/x/loader.ts": `require("a");\nrequire("b");\nexport const loader = 1;\n`,
  "src/core/x/star.ts": `export * from "./loader.ts";\nexport * from "node:path";\n`,
  "src/core/x/state.ts": `import { argv } from "node:process";\nexport const state = [process.env.A, process.env.B, argv];\n`,
  "src/core/x/spawn.ts": `import { spawn } from "node:child_process";\nexport const run = [Bun.spawn(["x"]), spawn];\n`,
  "src/core/x/mover.ts": `import "node:process";\nrequire("m");\nexport const mover = 1;\n`,
  "src/core/x/up.ts": `import { cli } from "../../cli/main.ts";\nexport const up = cli;\n`,
  "src/core/x/sub/module.json": `{}\n`,
  "src/cli/main.ts": `import { tool } from "../mcp/tool.ts";\nexport const cli = tool;\n`,
  "src/cli/old.test.ts": `export const old = 1;\n`,
  "src/mcp/tool.ts": `export const tool = 1;\n`,
  "tests/tool.test.ts": `import { tool } from "../src/mcp/tool.ts";\nexport const t = tool;\n`,
};

/** The files under `boundaries/` the first recording makes of `GATE_TREE`, byte for byte. */
export const GATE_BASELINE: Readonly<Record<string, string>> = {
  "boundaries/baseline/cli.jsonl": [
    `{"rule":"L5","file":"src/cli/old.test.ts","count":1}`,
    `{"rule":"Y2","file":"src/cli/main.ts","target":"src/mcp/tool.ts"}`,
    "",
  ].join("\n"),
  "boundaries/baseline/core.jsonl": `{"rule":"L4","file":"src/core/flat.ts","count":1}\n`,
  "boundaries/baseline/core/brain.jsonl": `{"rule":"L4","file":"src/core/brain/deep.ts","count":1}\n`,
  "boundaries/baseline/core/x.jsonl": [
    `{"rule":"C2","file":"src/core/x/mover.ts","external":"node:process"}`,
    `{"rule":"C2","file":"src/core/x/state.ts","count":3}`,
    `{"rule":"C2","file":"src/core/x/state.ts","external":"node:process"}`,
    `{"rule":"C3","file":"src/core/x/spawn.ts","count":1}`,
    `{"rule":"C3","file":"src/core/x/spawn.ts","external":"node:child_process"}`,
    `{"rule":"D2","file":"src/core/x/star.ts","target":"src/core/x/loader.ts"}`,
    `{"rule":"D2","file":"src/core/x/star.ts","external":"node:path"}`,
    `{"rule":"L1","file":"src/core/x/loader.ts","count":2}`,
    `{"rule":"L1","file":"src/core/x/mover.ts","count":1}`,
    `{"rule":"L5","file":"src/core/x/sub/module.json","count":1}`,
    `{"rule":"Y2","file":"src/core/x/up.ts","target":"src/cli/main.ts"}`,
    "",
  ].join("\n"),
  "boundaries/recorded.txt":
    "callers flat-roots\ncallers units\ncuts\nrule C2\nrule C3\nrule D2\nrule L1\nrule L4\nrule L5\nrule Y2\n",
};

/**
 * Write an entry into the baseline file of its unit by hand, in its
 * canonical place, as a person editing the file would.
 */
export function addEntryByHand(root: string, line: string): void {
  const entry = parseEntryLine(line);
  if (entry === null) throw new Error(`addEntryByHand: ${line} is no entry`);
  const path = baselinePathOfUnit(entryUnit(entry)!);
  const file = join(root, ...path.split("/"));
  const lines = existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((text) => text !== "")
    : [];
  const sorted = [...lines, line].toSorted((a, b) =>
    compareEntries(parseEntryLine(a)!, parseEntryLine(b)!),
  );
  writeBoundariesTree(root, { [path]: `${sorted.join("\n")}\n` });
}

/** Replace one line of a file under a tree with another, or drop it when `next` is `null`. */
export function replaceLine(root: string, path: string, line: string, next: string | null): void {
  const file = join(root, ...path.split("/"));
  const lines = readFileSync(file, "utf8").split("\n");
  const index = lines.indexOf(line);
  if (index < 0) throw new Error(`replaceLine: ${path} holds no line ${line}`);
  if (next === null) lines.splice(index, 1);
  else lines[index] = next;
  writeBoundariesTree(root, { [path]: lines.join("\n") });
}
