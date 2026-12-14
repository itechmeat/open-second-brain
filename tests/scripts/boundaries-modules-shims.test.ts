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
import { addEntryByHand, replaceLine } from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  read,
  remove,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

function recorded(files: Readonly<Record<string, string>>): string {
  const root = treeOf(files);
  expect(update(root).code).toBe(0);
  expect(check(root).findings).toEqual([]);
  return root;
}

const RECORDED_TXT = "boundaries/recorded.txt";
const ANY_CLAIMS = "a module claims this file and the import uses its door";
const OLD = "src/core/loose/a.ts";
const NEW = "src/core/kept/a.ts";

/** The base of case 16: F with a counted `require()` in an undeclared file and two importers of it. */
const BASE_16 = recorded(
  withF({
    [OLD]: `require("m");\nexport const loose = 1;\n`,
    "src/core/loose/user.ts": `import { loose } from "./a.ts";\nexport const user = loose;\n`,
    "tests/loose.test.ts": `import { loose } from "../src/core/loose/a.ts";\nexport const t = loose;\n`,
  }),
);

/** Move the file of case 16 and leave `shimText` at its old path. */
function moved16(shimText = shim("../kept/a.ts")): string {
  const root = copyOf(BASE_16);
  write(root, { [NEW]: read(root, OLD), [OLD]: shimText });
  return root;
}

/** The tree of case 16 after its update with the base. */
const TREE_16 = (() => {
  const root = moved16();
  expect(update(root, BASE_16).code).toBe(0);
  return root;
})();

describe("a relocation with a shim", () => {
  test("case 16: the shim is recorded with its importers, and the count follows the file", () => {
    expect(check(TREE_16, BASE_16).findings).toEqual([]);
    const files = boundariesOf(TREE_16);
    expect(files[RECORDED_TXT]).toContain(`shim ${OLD}\n`);
    expect(files["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"R4","file":"src/core/loose/user.ts","target":"src/core/loose/a.ts"}\n{"rule":"R4","file":"tests/loose.test.ts","target":"src/core/loose/a.ts"}\n`,
    );
    expect(files["boundaries/baseline/core/kept.jsonl"]).toBe(
      `{"rule":"L1","file":"src/core/kept/a.ts","count":1}\n`,
    );
  });

  test("case 17: a new import of the shim is new R4, and the update adds nothing", () => {
    const root = copyOf(TREE_16);
    write(root, {
      "src/core/loose/user2.ts": `import { loose } from "./a.ts";\nexport const u = loose;\n`,
    });
    const expected = ["new R4 src/core/loose/user2.ts -> src/core/loose/a.ts: no entry"];
    expect(check(root, TREE_16).findings).toEqual(expected);
    update(root, TREE_16);
    expect(boundariesOf(root)).toEqual(boundariesOf(TREE_16));
  });

  test("case 22: a removed shim leaves a stale line and stale entries until the update", () => {
    const root = copyOf(TREE_16);
    write(root, {
      "src/core/loose/user.ts": `import { loose } from "../kept/a.ts";\nexport const user = loose;\n`,
      "tests/loose.test.ts": `import { loose } from "../src/core/kept/a.ts";\nexport const t = loose;\n`,
    });
    remove(root, OLD);
    expect(check(root).findings).toEqual([
      `stale R4 boundaries/recorded.txt: the line "shim ${OLD}" names no declared module or validated shim`,
      `stale R4 src/core/loose/user.ts -> ${OLD}: no breach`,
      `stale R4 tests/loose.test.ts -> ${OLD}: no breach`,
    ]);
    update(root);
    expect(boundariesOf(root)[RECORDED_TXT]).not.toContain("shim ");
    expect(check(root).code).toBe(0);
  });

  test("case 23a: a second recording of a shim is grown", () => {
    const root = copyOf(TREE_16);
    replaceLine(root, RECORDED_TXT, `shim ${OLD}`, null);
    write(root, {
      "src/core/loose/user2.ts": `import { loose } from "./a.ts";\nexport const u = loose;\n`,
    });
    update(root);
    expect(findingsOf(check(root, TREE_16), "grown")).toEqual([
      "grown R4 src/core/loose/user2.ts -> src/core/loose/a.ts: the base holds no entry it follows from",
    ]);
  });

  test("case 23b: a shim pointed straight at a target moved again keeps its recording", () => {
    const root = copyOf(TREE_16);
    write(root, { "src/core/final/a.ts": read(root, NEW), [OLD]: shim("../final/a.ts") });
    remove(root, NEW);
    update(root, TREE_16);
    expect(check(root, TREE_16).findings).toEqual([]);
    expect(boundariesOf(root)["boundaries/baseline/core/final.jsonl"]).toBe(
      `{"rule":"L1","file":"src/core/final/a.ts","count":1}\n`,
    );
    const chained = copyOf(TREE_16);
    write(chained, {
      "src/core/final/a.ts": read(chained, NEW),
      [NEW]: shim("../final/a.ts"),
    });
    expect(findingsOf(check(chained, TREE_16), "forbidden", "R2")).toEqual([
      `forbidden R2 ${OLD}: the target src/core/kept/a.ts is a shim candidate`,
    ]);
  });

  test("case 16c: a shim in a flat root keeps the L4 entry until it is removed", () => {
    const base = recorded(F);
    const root = copyOf(base);
    write(root, {
      "src/core/kept/flat.ts": read(root, "src/core/flat.ts"),
      "src/core/flat.ts": shim("./kept/flat.ts"),
    });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    expect(boundariesOf(root)["boundaries/baseline/core.jsonl"]).toBe(
      `{"rule":"L4","file":"src/core/flat.ts","count":1}\n`,
    );
    remove(root, "src/core/flat.ts");
    expect(findingsOf(check(root), "stale", "L4")).toEqual([
      "stale L4 src/core/flat.ts: no breach",
    ]);
    update(root);
    expect(boundariesOf(root)["boundaries/baseline/core.jsonl"]).toBeUndefined();
    expect(check(root).code).toBe(0);
  });
});

describe("the exemptions of a validated shim", () => {
  test("case 16a: forwarding out of a module needs no exception and passes M2, Y1 and D1", () => {
    const base = recorded(
      withF({
        "src/core/fs/index.ts": `export type { Handle } from "./handle.ts";\n`,
        "src/core/sessions/open.ts": `import type { Handle } from "../fs/index.ts";\nexport const open = (h: Handle): number => h.id;\n`,
      }),
    );
    const root = copyOf(base);
    write(root, {
      "src/core/loose/read.ts": read(root, "src/core/fs/read.ts"),
      "src/core/fs/read.ts": shim("../loose/read.ts"),
    });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);

    const excepted = copyOf(root);
    write(excepted, {
      "src/core/fs/module.json": declaration("kernel", [], {
        exceptions: [{ imports: "core/loose/read.ts", until: ANY_CLAIMS }],
      }),
    });
    expect(check(excepted, base).findings).toEqual([
      "forbidden M2 src/core/fs/module.json -> core/loose/read.ts: no file of the module imports the exception",
    ]);

    const ordinary = copyOf(root);
    write(ordinary, {
      "src/core/fs/other.ts": `import { read } from "../loose/read.ts";\nexport const other = read;\n`,
    });
    expect(check(ordinary, base).findings).toEqual([
      "forbidden M2 src/core/fs/other.ts -> src/core/loose/read.ts: no entry of exceptions covers the import",
    ]);
  });

  test("case 16a: forwarding into a module of a layer Y1 would refuse", () => {
    const web = { name: "core/web", layer: "host" };
    const base = recorded(
      withF({
        "docs/module-catalogue.json": catalogue(FS_ROW, SESSIONS_ROW, web),
        "src/core/web/module.json": declaration("host"),
        "src/core/web/index.ts": `export { web } from "./web.ts";\n`,
        "src/core/web/web.ts": `export const web = 1;\n`,
        "src/core/fs/index.ts": `export type { Handle } from "./handle.ts";\n`,
        "src/core/sessions/open.ts": `import type { Handle } from "../fs/index.ts";\nexport const open = (h: Handle): number => h.id;\n`,
      }),
    );
    const root = copyOf(base);
    write(root, {
      "src/core/web/read.ts": read(root, "src/core/fs/read.ts"),
      "src/core/fs/read.ts": shim("../web/read.ts"),
    });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    write(root, {
      "src/core/fs/other.ts": `import { read } from "../web/read.ts";\nexport const other = read;\n`,
    });
    expect(check(root, base).findings).toEqual([
      "forbidden D1 src/core/fs/other.ts -> src/core/web/read.ts: a file of core/fs reaches past the door of core/web",
      "forbidden M2 src/core/fs/module.json -> core/web: the module imports it and allow does not list it",
    ]);
  });

  test("case 16b: a shim from core into an entry unit, then with its condition removed", () => {
    const base = recorded(withF({ "src/core/loose/cmd.ts": `export const cmd = 1;\n` }));
    const root = copyOf(base);
    write(root, {
      "src/cli/cmd.ts": read(root, "src/core/loose/cmd.ts"),
      "src/core/loose/cmd.ts": shim("../../cli/cmd.ts"),
    });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    write(root, {
      "src/core/loose/cmd.ts": `// relocation-shim: remove when \nexport * from "../../cli/cmd.ts";\n`,
    });
    const result = check(root, base);
    expect(findingsOf(result, "forbidden", "R2")).toEqual([
      "forbidden R2 src/core/loose/cmd.ts: the first line states no condition of removal",
    ]);
    expect(findingsOf(result, "new", "Y2")).toEqual([
      "new Y2 src/core/loose/cmd.ts -> src/cli/cmd.ts: no entry",
    ]);
  });

  test("case 16d: gate case 27 with a real shim", () => {
    const base = recorded(
      withF({
        "src/core/p/a.ts": `import "node:process";\nrequire("x");\nrequire("y");\nexport const a = 1;\n`,
        "src/core/p/b.ts": `import "node:process";\nrequire("x");\nexport const b = 1;\n`,
      }),
    );
    const root = copyOf(base);
    write(root, {
      "src/core/z/a.ts": read(root, "src/core/p/a.ts"),
      "src/core/q/b.ts": read(root, "src/core/p/b.ts"),
      "src/core/p/b.ts": shim("../q/b.ts"),
    });
    remove(root, "src/core/p/a.ts");
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    const files = boundariesOf(root);
    expect(files["boundaries/baseline/core/z.jsonl"]).toBe(
      `{"rule":"C2","file":"src/core/z/a.ts","external":"node:process"}\n{"rule":"L1","file":"src/core/z/a.ts","count":2}\n`,
    );
    expect(files["boundaries/baseline/core/q.jsonl"]).toBe(
      `{"rule":"C2","file":"src/core/q/b.ts","external":"node:process"}\n{"rule":"L1","file":"src/core/q/b.ts","count":1}\n`,
    );
    write(root, { "src/core/z/c.ts": `require("z");\nexport const c = 1;\n` });
    update(root, base);
    expect(check(root, base).findings).toEqual(["new L1 src/core/z/c.ts: no entry"]);
  });

  test("case 16d: gate case 28 with a real shim", () => {
    const base = recorded(
      withF({
        "src/cli/x.ts": `export const x = 1;\n`,
        "src/cli/y.ts": `export const y = 1;\n`,
        "src/core/p/a.ts": `import { x } from "../../cli/x.ts";\nexport const a = x;\n`,
        "src/core/p/b.ts": `import { y } from "../../cli/y.ts";\nexport const b = y;\n`,
      }),
    );
    const root = copyOf(base);
    for (const path of ["src/core/p/a.ts", "src/cli/x.ts", "src/cli/y.ts"]) remove(root, path);
    write(root, {
      "src/core/p/b.ts": shim("../r/c.ts"),
      "src/core/r/c.ts": `import { z } from "../../cli/z.ts";\nexport const b = z;\n`,
      "src/core/r/d.ts": `import { w } from "../../cli/w.ts";\nexport const d = w;\n`,
      "src/cli/z.ts": `export const z = 1;\n`,
      "src/cli/w.ts": `export const w = 1;\n`,
    });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    expect(boundariesOf(root)["boundaries/baseline/core/r.jsonl"]).toBe(
      `{"rule":"Y2","file":"src/core/r/c.ts","target":"src/cli/z.ts"}\n{"rule":"Y2","file":"src/core/r/d.ts","target":"src/cli/w.ts"}\n`,
    );
    write(root, {
      "src/core/r/e.ts": `import { v } from "../../cli/v.ts";\nexport const e = v;\n`,
      "src/cli/v.ts": `export const v = 1;\n`,
    });
    update(root, base);
    expect(check(root, base).findings).toEqual([
      "new Y2 src/core/r/e.ts -> src/cli/v.ts: no entry",
    ]);
  });
});

const calls = (path: string): string =>
  `import { bar } from "${path}";\nexport const caller = bar;\n`;

describe("rewritten imports", () => {
  test("case 18: a Y2 entry follows an import rewritten from a shim to its target", () => {
    const base = recorded(
      withF({
        "src/mcp/bar.ts": `export const bar = 1;\n`,
        "src/core/loose/caller.ts": `import { bar } from "../../mcp/bar.ts";\nexport const caller = bar;\n`,
      }),
    );
    const shimmed = copyOf(base);
    write(shimmed, {
      "src/mcp/sub/bar.ts": read(shimmed, "src/mcp/bar.ts"),
      "src/mcp/bar.ts": shim("./sub/bar.ts"),
    });
    update(shimmed, base);
    expect(check(shimmed, base).findings).toEqual([]);
    expect(boundariesOf(shimmed)["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"R4","file":"src/core/loose/caller.ts","target":"src/mcp/bar.ts"}\n{"rule":"Y2","file":"src/core/loose/caller.ts","target":"src/mcp/bar.ts"}\n`,
    );
    const root = copyOf(shimmed);
    write(root, {
      "src/core/loose/caller.ts": `import { bar } from "../../mcp/sub/bar.ts";\nexport const caller = bar;\n`,
    });
    update(root, shimmed);
    expect(check(root, shimmed).findings).toEqual([]);
    expect(boundariesOf(root)["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"Y2","file":"src/core/loose/caller.ts","target":"src/mcp/sub/bar.ts"}\n`,
    );
  });

  const DECLARED_MCP = {
    "docs/module-catalogue.json": catalogue(
      FS_ROW,
      SESSIONS_ROW,
      { name: "mcp", layer: "host" },
      { name: "openclaw", layer: "host" },
    ),
    "src/mcp/module.json": declaration("host"),
    "src/mcp/index.ts": `export { bar } from "./bar.ts";\n`,
    "src/mcp/bar.ts": `export const bar = 1;\n`,
    "src/openclaw/module.json": declaration("host"),
    "src/openclaw/index.ts": `export { claw } from "./claw.ts";\n`,
    "src/openclaw/claw.ts": `export const claw = 1;\n`,
  };
  const CALLER = "src/core/loose/caller.ts";

  test("case 18a: an import of an inner file rewritten to the door", () => {
    const base = recorded(withF({ ...DECLARED_MCP, [CALLER]: calls("../../mcp/bar.ts") }));
    expect(boundariesOf(base)["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"D1","file":"${CALLER}","target":"src/mcp/bar.ts"}\n{"rule":"Y2","file":"${CALLER}","target":"src/mcp/bar.ts"}\n`,
    );
    const root = copyOf(base);
    write(root, { [CALLER]: calls("../../mcp/index.ts") });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    expect(boundariesOf(root)["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"Y2","file":"${CALLER}","target":"src/mcp/index.ts"}\n`,
    );

    const unrelated = copyOf(base);
    write(unrelated, { [CALLER]: calls("../../openclaw/index.ts") });
    update(unrelated, base);
    expect(check(unrelated, base).findings).toEqual([
      `new Y2 ${CALLER} -> src/openclaw/index.ts: no entry`,
    ]);
    addEntryByHand(unrelated, `{"rule":"Y2","file":"${CALLER}","target":"src/openclaw/index.ts"}`);
    expect(findingsOf(check(unrelated, base), "grown")).toEqual([
      `grown Y2 ${CALLER} -> src/openclaw/index.ts: the base holds no entry it follows from`,
    ]);

    const second = copyOf(root);
    write(second, { "src/core/loose/caller2.ts": calls("../../mcp/index.ts") });
    update(second, base);
    expect(check(second, base).findings).toEqual([
      "new Y2 src/core/loose/caller2.ts -> src/mcp/index.ts: no entry",
    ]);
  });

  test("case 18a: an import of a shim in another entry unit rewritten to the door of its target", () => {
    const base = recorded(
      withF({
        ...DECLARED_MCP,
        "src/openclaw/bar.ts": shim("../mcp/bar.ts"),
        [CALLER]: calls("../../openclaw/bar.ts"),
      }),
    );
    expect(boundariesOf(base)["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"D1","file":"${CALLER}","target":"src/openclaw/bar.ts"}\n{"rule":"R4","file":"${CALLER}","target":"src/openclaw/bar.ts"}\n{"rule":"Y2","file":"${CALLER}","target":"src/openclaw/bar.ts"}\n`,
    );
    const root = copyOf(base);
    write(root, { [CALLER]: calls("../../mcp/index.ts") });
    update(root, base);
    expect(check(root, base).findings).toEqual([]);
    expect(boundariesOf(root)["boundaries/baseline/core/loose.jsonl"]).toBe(
      `{"rule":"Y2","file":"${CALLER}","target":"src/mcp/index.ts"}\n`,
    );
  });
});

describe("the form of a shim", () => {
  const TARGET = "../kept/a.ts";
  const marker = "// relocation-shim: remove when every importer imports the new path";
  const variants: ReadonlyArray<readonly [string, string, boolean]> = [
    ["a syntax error", `${marker}\nexport * from "${TARGET}"\nexport {\n`, false],
    ["no star", `${marker}\nexport { loose } from "${TARGET}";\n`, false],
    ["no condition", `// relocation-shim: remove when\nexport * from "${TARGET}";\n`, true],
    [
      "a condition of white space",
      `// relocation-shim: remove when    \nexport * from "${TARGET}";\n`,
      true,
    ],
    [
      "another marker suffix",
      `// relocation-shim: drop when moved\nexport * from "${TARGET}";\n`,
      true,
    ],
    [
      "an extra statement",
      `${marker}\nexport * from "${TARGET}";\nexport const extra = 1;\n`,
      true,
    ],
    ["a trailing comment", `${marker}\nexport * from "${TARGET}"; // forwarding\n`, true],
    ["an embedded comment", `${marker}\nexport /* x */ * from "${TARGET}";\n`, true],
    ["a type-only star", `${marker}\nexport type * from "${TARGET}";\n`, false],
    ["a namespace star", `${marker}\nexport * as all from "${TARGET}";\n`, true],
    [
      "a type-only default clause",
      `${marker}\nexport * from "${TARGET}";\nexport type { default } from "${TARGET}";\n`,
      true,
    ],
    [
      "a type-only default specifier",
      `${marker}\nexport * from "${TARGET}";\nexport { type default } from "${TARGET}";\n`,
      true,
    ],
    [
      "default as default",
      `${marker}\nexport * from "${TARGET}";\nexport { default as default } from "${TARGET}";\n`,
      true,
    ],
    [
      "reversed statements",
      `${marker}\nexport { default } from "${TARGET}";\nexport * from "${TARGET}";\n`,
      true,
    ],
    ["export attributes", `${marker}\nexport * from "${TARGET}" with { type: "json" };\n`, true],
    [
      "differing specifiers",
      `${marker}\nexport * from "${TARGET}";\nexport { default } from "../kept/b.ts";\n`,
      true,
    ],
  ];
  for (const [name, text, star] of variants) {
    test(`case 19: ${name} is forbidden R2 and earns no exemption`, () => {
      const root = moved16(text);
      write(root, { "src/core/kept/b.ts": `export default 1;\n` });
      update(root, BASE_16);
      const result = check(root, BASE_16);
      expect(findingsOf(result, "forbidden", "R2").length).toBeGreaterThan(0);
      expect(
        findingsOf(result, "forbidden").every((line) => line.startsWith(`forbidden R2 ${OLD}: `)),
      ).toBe(true);
      expect(findingsOf(result, "new", "L1")).toEqual([`new L1 ${NEW}: no entry`]);
      expect(boundariesOf(root)[RECORDED_TXT]).not.toContain("shim ");
      if (star) expect(findingsOf(result, "new", "D2").length).toBeGreaterThan(0);
    });
  }

  for (const [name, text, extra] of [
    ["the shim itself", shim("./a.ts"), "the target is the shim itself"],
    [
      "a shim candidate",
      shim("./other.ts"),
      "the target src/core/loose/other.ts is a shim candidate",
    ],
    ["an external target", shim("node:path"), "the target node:path is no source file under src/"],
    [
      "a missing file",
      shim("./missing.ts"),
      "the target ./missing.ts is no source file under src/",
    ],
  ] as const) {
    test(`case 19a: a target that is ${name}`, () => {
      const root = moved16(text);
      write(root, { "src/core/loose/other.ts": shim("../kept/a.ts") });
      const result = check(root, BASE_16);
      expect(findingsOf(result, "forbidden", "R2")).toContain(`forbidden R2 ${OLD}: ${extra}`);
      if (name === "a missing file") {
        expect(findingsOf(result, "error")).toEqual([`error - ${OLD}: unresolved ./missing.ts`]);
      }
    });
  }

  const KEPT = "src/core/kept/t.ts";
  /** A tree of F with a target and a shim of it, recorded, then checked. */
  function shimOf(target: string, withDefault: boolean): string[] {
    const root = treeOf(
      withF({
        "src/core/kept/other.ts": `export default 2;\nexport const other = 1;\n`,
        [KEPT]: target,
        "src/core/loose/t.ts": shim("../kept/t.ts", withDefault),
      }),
    );
    update(root);
    return check(root).findings as string[];
  }
  const defaults: ReadonlyArray<readonly [string, string]> = [
    ["a default expression", `export default 1;\n`],
    ["a default function", `export default function f(): number {\n  return 1;\n}\n`],
    ["a default class", `export default class C {}\n`],
    ["a local name exported as default", `const x = 1;\nexport { x as default };\n`],
    ["a forwarded default", `export { default } from "./other.ts";\n`],
    ["a namespace exported as default", `export * as default from "./other.ts";\n`],
  ];
  for (const [name, target] of defaults) {
    test(`case 19b: ${name} must be forwarded`, () => {
      expect(shimOf(target, true)).toEqual([]);
      expect(shimOf(target, false)).toEqual([
        "forbidden R2 src/core/loose/t.ts: the target has a run-time default that the shim does not forward",
      ]);
    });
  }
  const noDefaults: ReadonlyArray<readonly [string, string]> = [
    ["no default", `export const t = 1;\n`],
    ["export =", `const t = 1;\nexport = t;\n`],
    ["a default interface", `export default interface I {\n  readonly id: number;\n}\n`],
    ["an ambient default", `export default function f(): number;\n`],
    ["a type-only default clause", `type X = number;\nexport type { X as default };\n`],
    ["a type-only default specifier", `type X = number;\nexport { type X as default };\n`],
  ];
  for (const [name, target] of noDefaults) {
    test(`case 19c: ${name} is forwarded by the star alone`, () => {
      expect(shimOf(target, false)).toEqual([]);
      expect(shimOf(target, true)).toEqual([
        "forbidden R2 src/core/loose/t.ts: the shim forwards a default that the target has not",
      ]);
    });
  }

  test("case 20: a shim at a path the base did not hold", () => {
    const root = copyOf(BASE_16);
    write(root, { "src/core/loose/new.ts": shim("./a.ts") });
    update(root);
    expect(findingsOf(check(root), "forbidden")).toEqual([]);
    expect(findingsOf(check(root, BASE_16), "forbidden", "R2")).toEqual([
      "forbidden R2 src/core/loose/new.ts: the base held no source file at this path",
    ]);
  });

  test("case 21: a star without the marker is a new D2 and no shim", () => {
    const root = copyOf(BASE_16);
    write(root, { "src/core/loose/star.ts": `export * from "./a.ts";\n` });
    expect(check(root, BASE_16).findings).toEqual([
      "new D2 src/core/loose/star.ts -> src/core/loose/a.ts: no entry",
    ]);
  });

  test("case 25: a marker line that ends in a carriage return", () => {
    const [markerLine, ...rest] = shim("../kept/a.ts").split("\n");
    const root = moved16([`${markerLine}\r`, ...rest].join("\n"));
    update(root, BASE_16);
    expect(check(root, BASE_16).findings).toEqual([]);
  });
});

describe("the recording moments", () => {
  test("case 23: a second recording of a module is grown", () => {
    const base = recorded(F);
    const root = copyOf(base);
    replaceLine(root, RECORDED_TXT, "module core/fs", null);
    write(root, {
      "src/core/loose/a.ts": `import { read } from "../fs/read.ts";\nexport const loose = read;\n`,
    });
    update(root);
    expect(check(root, base).findings).toEqual([
      "grown D1 src/core/loose/a.ts -> src/core/fs/read.ts: the base holds no entry it follows from",
    ]);
  });

  test("case 23c: a missing line is unrecorded, an obsolete one stale, and the update repairs both", () => {
    const extra = recorded(
      withF({
        "docs/module-catalogue.json": catalogue(FS_ROW, SESSIONS_ROW, {
          name: "core/extra",
          layer: "kernel",
        }),
        "src/core/extra/module.json": declaration("kernel"),
        "src/core/extra/index.ts": "",
      }),
    );
    const missing = copyOf(extra);
    replaceLine(missing, RECORDED_TXT, "module core/extra", null);
    expect(check(missing).findings).toEqual([
      `unrecorded D1 boundaries/recorded.txt: no line "module core/extra"`,
    ]);
    update(missing);
    expect(check(missing).code).toBe(0);

    const missingShim = copyOf(TREE_16);
    replaceLine(missingShim, RECORDED_TXT, `shim ${OLD}`, null);
    expect(check(missingShim).findings).toEqual([
      `unrecorded R4 boundaries/recorded.txt: no line "shim ${OLD}"`,
    ]);
    update(missingShim);
    expect(check(missingShim).code).toBe(0);

    const gone = copyOf(extra);
    remove(gone, "src/core/extra/module.json");
    expect(check(gone).findings).toEqual([
      `stale D1 boundaries/recorded.txt: the line "module core/extra" names no declared module or validated shim`,
    ]);
    update(gone);
    expect(check(gone).code).toBe(0);
  });

  test("case 23d: a test import and its inner target removed leave stale D1 only", () => {
    const root = recorded(
      withF({
        "tests/handle.test.ts": `import type { Handle } from "../src/core/fs/handle.ts";\nexport type H = Handle;\n`,
      }),
    );
    expect(boundariesOf(root)["boundaries/baseline/core/fs.jsonl"]).toBe(
      `{"rule":"D1","file":"tests/handle.test.ts","target":"src/core/fs/handle.ts"}\n`,
    );
    remove(root, "tests/handle.test.ts");
    remove(root, "src/core/fs/handle.ts");
    write(root, { "src/core/fs/index.ts": `export { read } from "./read.ts";\n` });
    expect(check(root).findings).toEqual([
      "stale D1 tests/handle.test.ts -> src/core/fs/handle.ts: no breach",
    ]);
    update(root);
    expect(check(root).code).toBe(0);
  });

  test("case 23d: deleting the last file of a module unit leaves stale findings without malformed", () => {
    const root = recorded(
      withF({
        "docs/module-catalogue.json": catalogue(FS_ROW, SESSIONS_ROW, {
          name: "core/solo",
          layer: "kernel",
        }),
        "src/core/solo/module.json": declaration("kernel"),
        "src/core/solo/index.ts": `export { x } from "./x.ts";\n`,
        "src/core/solo/x.ts": `export const x = 1;\n`,
        "tests/solo.test.ts": `import { x } from "../src/core/solo/x.ts";\nexport const t = x;\n`,
      }),
    );
    for (const path of [
      "src/core/solo/module.json",
      "src/core/solo/index.ts",
      "src/core/solo/x.ts",
      "tests/solo.test.ts",
    ]) {
      remove(root, path);
    }
    expect(check(root).findings).toEqual([
      `stale D1 boundaries/recorded.txt: the line "module core/solo" names no declared module or validated shim`,
      "stale D1 tests/solo.test.ts -> src/core/solo/x.ts: no breach",
    ]);
    update(root);
    expect(check(root).code).toBe(0);
  });
});
