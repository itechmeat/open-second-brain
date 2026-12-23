import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, remove, run, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { treeOf, copyOf } = gateFixtures(mkTemp);

const MAIN = "src/cli/main.ts";
const A = "src/core/a/a.ts";
const KERNEL_FILE = "src/core/k/k.ts";
const KERNEL_DOOR = "src/core/k/index.ts";
const KERNEL_NEW = "src/core/k/k2.ts";
const DOOR = "src/core/d/index.ts";
const DOOR_FILE = "src/core/d/d.ts";
const MOVED = "src/core/e/a.ts";

/**
 * The command line loads `core/a`, which loads the door of the kernel
 * module `core/k`. The module `core/d` is declared and nothing loads it.
 */
const BASE = treeOf({
  "docs/module-catalogue.json": catalogue(
    { name: "core/k", layer: "kernel" },
    { name: "core/d", layer: "domain" },
  ),
  [MAIN]: `import { a } from "../core/a/a.ts";\nexport const main = a;\n`,
  "src/mcp/index.ts": `export const mcp = 1;\n`,
  "src/openclaw/index.ts": `export const openclaw = 1;\n`,
  [A]: `import { k } from "../k/index.ts";\nexport const a = k;\n`,
  "src/core/k/module.json": declaration("kernel"),
  [KERNEL_DOOR]: `export { k } from "./k.ts";\n`,
  [KERNEL_FILE]: `export const k = 1;\n`,
  "src/core/d/module.json": declaration("domain"),
  [DOOR]: `export { d } from "./d.ts";\n`,
  [DOOR_FILE]: `export const d = 1;\n`,
});

const GROWN: Readonly<Record<string, string>> = {
  [KERNEL_DOOR]: `export { k } from "./k.ts";\nexport { k2 } from "./k2.ts";\n`,
  [KERNEL_NEW]: `export const k2 = 1;\n`,
  [DOOR]: `export const d = 1;\n`,
  [A]: `import { k } from "../k/index.ts";\nimport { d } from "../d/index.ts";\nexport const a = k + d;\n`,
};

function saved(root: string): string {
  const dir = join(mkTemp("o2b-raw-saved-"), "saved");
  expect(run(root, ["--measure", "--save", dir]).code).toBe(0);
  return dir;
}

const DIR = saved(BASE);

function compared(root: string, ...argv: ReadonlyArray<string>) {
  return run(root, ["--measure", "--compare", DIR, ...argv]);
}

function changed(changes: Readonly<Record<string, string>>): string {
  const head = copyOf(BASE);
  write(head, changes);
  return head;
}

function added(stdout: string): string[] {
  return stdout.split("\n").filter((line) => line.startsWith("added "));
}

describe("the raw comparison of load points", () => {
  test("names a kernel file and a declared door the default admits", () => {
    const head = changed(GROWN);
    const byDefault = compared(head);
    expect(added(byDefault.stdout)).toEqual([]);
    expect(byDefault.code).toBe(0);
    const raw = compared(head, "--raw");
    expect(added(raw.stdout)).toEqual([`added ${MAIN} ${DOOR}`, `added ${MAIN} ${KERNEL_NEW}`]);
    expect(raw.code).toBe(1);
  });

  test("has no finding in a tree whose points lose files or gain a new point", () => {
    expect(compared(BASE, "--raw").code).toBe(0);
    const head = changed({
      [A]: `export const a = 1;\n`,
      "src/mcp/index.ts": `export const mcp = async (): Promise<unknown> => import("../core/d/index.ts");\n`,
    });
    const raw = compared(head, "--raw");
    expect(raw.findings).toEqual([]);
    expect(raw.stdout).toContain(`route ${DOOR} 2 ${DOOR_FILE},${DOOR}\n`);
    expect(raw.code).toBe(0);
  });

  test("reads a moved file at its new place, and counts a forwarding file left behind", () => {
    const plan = join(mkTemp("o2b-raw-plan-"), "moves.json");
    writeFileSync(
      plan,
      JSON.stringify({ until: "the move is done", moves: [{ from: A, to: MOVED }] }),
    );
    const moved = changed({
      [MOVED]: `import { k } from "../k/index.ts";\nexport const a = k;\n`,
      [MAIN]: `import { a } from "../core/e/a.ts";\nexport const main = a;\n`,
    });
    remove(moved, A);
    expect(compared(moved, "--raw").code).toBe(1);
    expect(compared(moved, "--raw", "--plan", plan).code).toBe(0);
    const forwarded = changed({
      [MOVED]: `import { k } from "../k/index.ts";\nexport const a = k;\n`,
      [A]: shim("../e/a.ts"),
    });
    expect(compared(forwarded).code).toBe(0);
    const raw = compared(forwarded, "--raw");
    expect(added(raw.stdout)).toEqual([`added ${MAIN} ${A}`]);
    expect(raw.code).toBe(1);
  });

  test("takes no accept file, no equality and no other form", () => {
    const accept = join(mkTemp("o2b-raw-accept-"), "accepted-loads.json");
    writeFileSync(accept, JSON.stringify({ [MAIN]: [DOOR, KERNEL_NEW] }));
    const plan = join(mkTemp("o2b-raw-plan-"), "moves.json");
    writeFileSync(plan, JSON.stringify({ until: "the move is done", moves: [] }));
    const refused = [
      ["--measure", "--compare", DIR, "--raw", "--accept", accept],
      ["--measure", "--compare", DIR, "--raw", "--exact", "--plan", plan],
      ["--measure", "--module", "core/d", "--raw"],
      ["--measure", "--save", join(mkTemp("o2b-raw-save-"), "saved"), "--raw"],
    ];
    for (const argv of refused) {
      const result = run(BASE, argv);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
    }
  });
});
