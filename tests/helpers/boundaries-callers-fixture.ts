/**
 * The starting tree of the tests of rule D7: one declared module, two
 * flat-root files the callers take and one they do not, a file of an
 * undeclared unit, and one file of each caller.
 */

import { expect } from "bun:test";

import { check, update, write, type gateFixtures } from "./boundaries-gate.ts";
import { catalogue, declaration, FS_ROW } from "./boundaries-modules-fixture.ts";

export const CALLERS_TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(FS_ROW, {
    name: "core/paths",
    layer: "domain",
    groups: ["core/config.ts", "core/fresh.ts"],
  }),
  "src/core/fs/module.json": declaration("kernel"),
  "src/core/fs/index.ts": `export { read } from "./read.ts";\n`,
  "src/core/fs/read.ts": `export const read = 1;\n`,
  "src/core/config.ts": `export const config = 1;\nexport interface Config {\n  readonly a: number;\n}\n`,
  "src/core/brain/served.ts": `export const served = 1;\n`,
  "src/core/fresh.ts": `export const fresh = 1;\nexport interface Fresh {\n  readonly a: number;\n}\nexport default fresh;\n`,
  "src/core/loose/a.ts": `export const loose = 1;\n`,
  "src/cli/main.ts": `import { config } from "../core/config.ts";\nimport { read } from "../core/fs/index.ts";\nexport const main = [config, read];\n`,
  "src/mcp/tool.ts": `import { served } from "../core/brain/served.ts";\nexport const tool = served;\n`,
  "hooks/start.ts": `import { config } from "../src/core/config.ts";\nexport const start = config;\n`,
  "plugins/host/plugin.ts": `export const plugin = 1;\n`,
  "tests/a.test.ts": `import { fresh } from "../src/core/fresh.ts";\nexport const t = fresh;\n`,
  "scripts/b.ts": `import { fresh } from "../src/core/fresh.ts";\nexport const b = fresh;\n`,
};

export const FLAT = "src/core/config.ts";
export const FRESH = "src/core/fresh.ts";
export const SERVED = "src/core/brain/served.ts";

/** The starting tree with its first recording, and the gate over changes of it. */
export function callerGate({ treeOf, copyOf }: ReturnType<typeof gateFixtures>) {
  const recorded = (files: Record<string, string> = {}): string => {
    const root = treeOf({ ...CALLERS_TREE, ...files });
    expect(update(root).code).toBe(0);
    expect(check(root).findings).toEqual([]);
    return root;
  };
  const base = recorded();
  /** The findings of a recorded tree with `files` written, against it as the base. */
  const findingsWith = (files: Record<string, string>, from = base): ReadonlyArray<string> => {
    const root = copyOf(from);
    write(root, files);
    return check(root, from).findings;
  };
  return { base, recorded, findingsWith };
}
