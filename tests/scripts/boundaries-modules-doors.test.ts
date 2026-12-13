import { describe, expect, test } from "bun:test";

import {
  catalogue,
  declaration,
  F,
  FS_ROW,
  SESSIONS_ROW,
  shim,
  withF,
} from "../helpers/boundaries-modules-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

function recorded(files: Readonly<Record<string, string>>): string {
  const root = treeOf(files);
  expect(update(root).code).toBe(0);
  return root;
}

const RECORDED_F = recorded(F);

function variant(files: Record<string, string>): string {
  const root = copyOf(RECORDED_F);
  write(root, files);
  return root;
}

const DOOR = "src/core/fs/index.ts";
const READ_INNER = `import { read } from "../fs/read.ts";\nexport const open = (): number => read();\n`;

describe("the door is the only way in", () => {
  test("case 3: a declared module without a door is forbidden D1", () => {
    const root = treeOf(
      withF({
        [DOOR]: null,
        "tests/fs.test.ts": null,
        "docs/module-catalogue.json": catalogue(FS_ROW, { ...SESSIONS_ROW, allow: [] }),
        "src/core/sessions/module.json": declaration("domain"),
        "src/core/sessions/open.ts": `export const open = (): number => 1;\n`,
      }),
    );
    update(root);
    expect(check(root).findings).toEqual([
      "forbidden D1 src/core/fs/module.json: the module has no door",
    ]);
  });

  test("case 4: a file of another declared module past the door is forbidden, and nothing is recorded", () => {
    const root = variant({ "src/core/sessions/open.ts": READ_INNER });
    const before = boundariesOf(root);
    const expected = [
      "forbidden D1 src/core/sessions/open.ts -> src/core/fs/read.ts: a file of core/sessions reaches past the door of core/fs",
    ];
    expect(check(root).findings).toEqual(expected);
    update(root);
    expect(boundariesOf(root)).toEqual(before);
    expect(check(root).findings).toEqual(expected);
  });

  const OUTSIDE = {
    "src/core/loose/a.ts": `import { read } from "../fs/read.ts";\nexport const loose = read;\n`,
    "tests/fs.test.ts": `import { read } from "../src/core/fs/read.ts";\nexport const t = read;\n`,
  };

  test("case 5: the declaration records the edges from undeclared code and tests", () => {
    const root = recorded(withF(OUTSIDE));
    const files = boundariesOf(root);
    expect(files["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"D1","file":"src/core/loose/a.ts","target":"src/core/fs/read.ts"}\n`,
    );
    expect(files["boundaries/baseline/core/fs.jsonl"]).toBe(
      `{"rule":"D1","file":"tests/fs.test.ts","target":"src/core/fs/read.ts"}\n`,
    );
    expect(check(root).code).toBe(0);
  });

  test("case 6: the same edges after the declaration are new, and the update adds none", () => {
    const root = variant(OUTSIDE);
    const before = boundariesOf(root);
    const expected = [
      "new D1 src/core/loose/a.ts -> src/core/fs/read.ts: no entry",
      "new D1 tests/fs.test.ts -> src/core/fs/read.ts: no entry",
    ];
    expect(check(root).findings).toEqual(expected);
    update(root);
    expect(boundariesOf(root)).toEqual(before);
    expect(check(root).findings).toEqual(expected);
  });

  test("a test that imports the door has no finding", () => {
    expect(check(RECORDED_F).findings).toEqual([]);
  });
});

describe("what a door holds", () => {
  const READ = `export { read } from "./read.ts";\n`;
  const doors: ReadonlyArray<readonly [string, string, string[]]> = [
    [
      "a local declaration",
      `${READ}export const extra = 1;\n`,
      ["forbidden D3 src/core/fs/index.ts: statement 2 is no re-export by name"],
    ],
    [
      "an import",
      `import { read } from "./read.ts";\nexport { read };\n`,
      [
        "forbidden D3 src/core/fs/index.ts: statement 1 is no re-export by name",
        "forbidden D3 src/core/fs/index.ts: statement 2 is no re-export by name",
      ],
    ],
    [
      "an expression",
      `${READ}console.log(1);\n`,
      ["forbidden D3 src/core/fs/index.ts: statement 2 is no re-export by name"],
    ],
    [
      "a default export",
      `${READ}export default 1;\n`,
      ["forbidden D3 src/core/fs/index.ts: statement 2 is no re-export by name"],
    ],
    [
      "a star",
      `export * from "./read.ts";\n`,
      ["forbidden D2 src/core/fs/index.ts: statement 1 is a star export"],
    ],
    [
      "a namespace star",
      `${READ}export * as all from "./handle.ts";\n`,
      ["forbidden D2 src/core/fs/index.ts: statement 2 is a star export"],
    ],
    [
      "export { default }",
      `${READ}export { default } from "./handle.ts";\n`,
      ["forbidden D3 src/core/fs/index.ts: statement 2 makes default a name of the door"],
    ],
    [
      "a name renamed to default",
      `export { read as default } from "./read.ts";\n`,
      ["forbidden D3 src/core/fs/index.ts: statement 1 makes default a name of the door"],
    ],
    [
      "an inline type modifier",
      `${READ}export { type Handle } from "./handle.ts";\n`,
      [
        "forbidden D3 src/core/fs/index.ts: statement 2 marks a single name with an inline type modifier",
      ],
    ],
    [
      "a file of another unit",
      `${READ}export { loose } from "../loose/a.ts";\n`,
      [
        "forbidden D3 src/core/fs/index.ts: statement 2 forwards src/core/loose/a.ts, which lies outside the module",
        "forbidden M2 src/core/fs/index.ts -> src/core/loose/a.ts: no entry of exceptions covers the import",
      ],
    ],
    [
      "an external package",
      `${READ}export { join } from "node:path";\n`,
      [
        "forbidden D3 src/core/fs/index.ts: statement 2 forwards node:path, which is no source file of the module",
      ],
    ],
    [
      "the door itself",
      `${READ}export { read as again } from "./index.ts";\n`,
      ["forbidden D3 src/core/fs/index.ts: statement 2 forwards the door itself"],
    ],
  ];
  for (const [name, text, expected] of doors) {
    test(`case 7: ${name} in a door`, () => {
      const result = check(variant({ [DOOR]: text }));
      expect(result.findings).toEqual(expected);
    });
  }

  test("case 7: a star in a door is only forbidden, even beside an entry of its D2 record", () => {
    const root = recorded(withF({ [DOOR]: `export * from "./read.ts";\n` }));
    const result = check(root);
    expect(result.findings).toEqual([
      "forbidden D2 src/core/fs/index.ts: statement 1 is a star export",
    ]);
    const handWritten = copyOf(root);
    write(handWritten, {
      "boundaries/baseline/core/fs.jsonl": `{"rule":"D2","file":"src/core/fs/index.ts","target":"src/core/fs/read.ts"}\n`,
    });
    expect(check(handWritten).findings).toEqual([
      "forbidden D2 src/core/fs/index.ts: statement 1 is a star export",
      "stale D2 src/core/fs/index.ts -> src/core/fs/read.ts: no breach",
    ]);
  });

  test("case 7: an inner file that imports its own door is forbidden D4", () => {
    const result = check(
      variant({
        "src/core/fs/extra.ts": `import { read } from "./index.ts";\nexport const extra = read;\n`,
      }),
    );
    expect(result.findings).toEqual([
      "forbidden D4 src/core/fs/extra.ts -> src/core/fs/index.ts: a file of core/fs imports its own door",
    ]);
  });

  test("case 7a: an empty door and a door of comments pass", () => {
    expect(check(variant({ [DOOR]: "" })).code).toBe(0);
    expect(check(variant({ [DOOR]: "// The door of core/fs.\n/* Nothing yet. */\n" })).code).toBe(
      0,
    );
  });

  test("case 7a: a validated shim in place of a door is a star in a door", () => {
    const root = variant({ [DOOR]: shim("./read.ts") });
    update(root);
    expect(findingsOf(check(root), "forbidden")).toEqual([
      "forbidden D2 src/core/fs/index.ts: statement 1 is a star export",
    ]);
  });

  test("case 7a: a door that forwards names from a shim is forbidden D3", () => {
    const root = variant({
      "src/core/fs/old.ts": shim("./read.ts"),
      [DOOR]: `export { read } from "./old.ts";\n`,
    });
    update(root);
    expect(findingsOf(check(root), "forbidden")).toEqual([
      "forbidden D3 src/core/fs/index.ts: statement 1 forwards src/core/fs/old.ts, which is a shim",
    ]);
  });
});
