import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, remove, run, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const { treeOf, copyOf } = gateFixtures(mkTemp);

const LOW = "src/core/low/l.ts";
const HIGH = "src/core/high/h.ts";
const LOW_ROW = { name: "core/low", layer: "domain" };
const HIGH_ROW = { name: "core/high", layer: "domain" };

/** `core/low` before `core/high` in planned order; `core/high` imports `core/low`. */
const TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
  "src/cli/main.ts": `import { h } from "../core/high/h.ts";\nexport const main = h;\n`,
  [LOW]: `export const l = 1;\n`,
  [HIGH]: `import { l } from "../low/l.ts";\nexport const h = l;\n`,
};

/** Save `base`, apply `change` to a copy, and compare the copy with the saved base. */
function compared(
  base: Readonly<Record<string, string>>,
  change: (head: string) => void,
  ...argv: ReadonlyArray<string>
) {
  const baseRoot = treeOf({ ...base });
  const dir = join(mkTemp("o2b-measure-figures-"), "saved");
  const save = run(baseRoot, ["--measure", "--save", dir]);
  expect(save.code).toBe(0);
  const head = copyOf(baseRoot);
  change(head);
  const result = run(head, ["--measure", "--compare", dir, ...argv]);
  return { ...result, head, lines: result.stdout.split("\n").filter((line) => line !== "") };
}

const findingLines = (lines: ReadonlyArray<string>): string[] =>
  lines.filter((line) => /^(added|surplus|unknown|declared|grown|new) /.test(line));

const CLOSING = `import { h } from "../high/h.ts";\nexport const l = 1;\nexport const lh = (): number => h;\n`;
const CLOSING_TYPE = `import type { h } from "../high/h.ts";\nexport const l = 1;\nexport type Lh = typeof h;\n`;
const PROPOSAL = `{"level":"module","set":"value","from":"${LOW}","to":"${HIGH}"}\n`;

describe("the declared figure", () => {
  test("one more declared module than --declared allows is a finding", () => {
    const declare = (head: string): void =>
      write(head, {
        "src/core/low/module.json": declaration("domain"),
        "src/core/low/index.ts": `export { l } from "./l.ts";\n`,
      });
    const result = compared(TREE, declare);
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toEqual(["declared changed by 1, expected 0"]);
    expect(compared(TREE, declare, "--declared", "1").code).toBe(0);
  });
});

describe("the cycle figures", () => {
  test("an import that closes a module cycle names the new proposal and the new members", () => {
    const result = compared(TREE, (head) => write(head, { [LOW]: CLOSING }));
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toEqual([
      "grown proposals 0 1",
      "grown unlisted 0 1",
      `new proposal module value ${LOW} ${HIGH}`,
      "new cycle member all core/high",
      "new cycle member all core/low",
      "new cycle member runTime core/high",
      "new cycle member runTime core/low",
      "new cycle member value core/high",
      "new cycle member value core/low",
    ]);
    expect(run(result.head, ["--report"]).code).toBe(0);
    expect(run(result.head, ["--cycles"]).code).toBe(0);
  });

  test("a listed proposal is a finding of the proposal figure, not of the unlisted one", () => {
    const result = compared(TREE, (head) =>
      write(head, { [LOW]: CLOSING, "boundaries/cycle-cuts.jsonl": PROPOSAL }),
    );
    expect(result.code).toBe(1);
    expect(findingLines(result.lines).slice(0, 2)).toEqual([
      "grown proposals 0 1",
      `new proposal module value ${LOW} ${HIGH}`,
    ]);
  });

  test("a new cycle member is found in each edge set separately", () => {
    const result = compared(TREE, (head) => write(head, { [LOW]: CLOSING_TYPE }));
    expect(findingLines(result.lines).filter((line) => line.startsWith("new cycle"))).toEqual([
      "new cycle member all core/high",
      "new cycle member all core/low",
    ]);
  });

  test("a catalogue change is measured with the head catalogue for both trees", () => {
    const base = {
      ...TREE,
      "docs/module-catalogue.json": catalogue(LOW_ROW),
      [LOW]: CLOSING,
    };
    const result = compared(base, (head) =>
      write(head, { "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW) }),
    );
    expect(result.code).toBe(0);
    expect(result.lines.at(-1)).toBe("load points 1 added 0 removed 0 findings 0");
  });
});

describe("a shim the saved tree already holds", () => {
  test("is no move: its forwarding edge is in both trees", () => {
    const base = {
      ...TREE,
      "docs/module-catalogue.json": catalogue({ ...LOW_ROW, units: ["core/lowold"] }, HIGH_ROW),
      "src/core/lowold/f.ts": shim("../high/h.ts"),
      [LOW]: `import { h } from "../high/h.ts";\nimport { h as old } from "../lowold/f.ts";\nexport const l = 1;\nexport const lh = (): number => h + old;\n`,
    };
    const result = compared(base, () => {});
    expect(findingLines(result.lines)).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("a relocation into the root of a row in a module cycle", () => {
  test("the files of a feeder unit, with the unit dropped from the row", () => {
    const FEED = "src/core/lowfeed/f.ts";
    const MOVED = "src/core/low/f.ts";
    const base = {
      ...TREE,
      "docs/module-catalogue.json": catalogue({ ...LOW_ROW, units: ["core/lowfeed"] }, HIGH_ROW),
      [FEED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
      [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../lowfeed/f.ts";\nexport const h = l + f;\n`,
    };
    const result = compared(base, (head) =>
      write(head, {
        "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
        [MOVED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
        [FEED]: shim("../low/f.ts"),
        [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../low/f.ts";\nexport const h = l + f;\n`,
      }),
    );
    expect(findingLines(result.lines)).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("the files of a flat-root group, with the group dropped from the row", () => {
    const FLAT = "src/core/lowflat.ts";
    const MOVED = "src/core/low/lowflat.ts";
    const base = {
      ...TREE,
      "docs/module-catalogue.json": catalogue(
        { ...LOW_ROW, groups: ["core/lowflat.ts"] },
        HIGH_ROW,
      ),
      [FLAT]: `import { h } from "./high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
      [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../lowflat.ts";\nexport const h = l + f;\n`,
    };
    const result = compared(base, (head) => {
      write(head, {
        "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
        [MOVED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
        [FLAT]: shim("./low/lowflat.ts"),
        [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../low/lowflat.ts";\nexport const h = l + f;\n`,
      });
    });
    expect(findingLines(result.lines)).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("the same move without the shim shows the members as new", () => {
    const FEED = "src/core/lowfeed/f.ts";
    const base = {
      ...TREE,
      "docs/module-catalogue.json": catalogue({ ...LOW_ROW, units: ["core/lowfeed"] }, HIGH_ROW),
      [FEED]: `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
      [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../lowfeed/f.ts";\nexport const h = l + f;\n`,
    };
    const result = compared(base, (head) => {
      remove(head, FEED);
      write(head, {
        "docs/module-catalogue.json": catalogue(LOW_ROW, HIGH_ROW),
        "src/core/low/f.ts": `import { h } from "../high/h.ts";\nexport const f = 1;\nexport const fh = (): number => h;\n`,
        [HIGH]: `import { l } from "../low/l.ts";\nimport { f } from "../low/f.ts";\nexport const h = l + f;\n`,
      });
    });
    expect(result.code).toBe(1);
    expect(findingLines(result.lines)).toContain("new cycle member value core/low");
  });
});
