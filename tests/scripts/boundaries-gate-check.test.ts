import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import {
  addEntryByHand,
  EMPTY_CATALOGUE,
  GATE_BASELINE,
  GATE_TREE,
  replaceLine,
} from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  remove,
  run,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

const ENFORCED = ["C2", "C3", "D2", "L1", "L4", "L5", "Y2"];

/** The tree of case 2: the starting tree after its first recording. */
function recordedTree(): string {
  const root = treeOf(GATE_TREE);
  expect(update(root).code).toBe(0);
  return root;
}

const RECORDED = recordedTree();

/** A copy of the recorded tree with `files` written over it. */
function variant(files: Record<string, string> = {}): string {
  const root = copyOf(RECORDED);
  write(root, files);
  return root;
}

const D7_LINES = ["flat-roots", "units"].map(
  (scope) =>
    `unrecorded D7 boundaries/recorded.txt: no line "callers ${scope}"; run bun run boundaries:update -- --base origin/main`,
);
/** What the gate prints after its verdict: the callers of the tree take nothing of `src/core`. */
const CALLER_LINES =
  "callers cli: flat roots 0 files, 0 edges; units 0 files, 0 edges\n" +
  "callers mcp: flat roots 0 files, 0 edges; units 0 files, 0 edges\n";

describe("the first recording", () => {
  test("case 1: a tree without boundaries/ gives one unrecorded finding per enforced rule", () => {
    const result = check(treeOf(GATE_TREE));
    expect(result.code).toBe(1);
    expect(result.findings).toEqual([
      `unrecorded - boundaries/recorded.txt: no line "cuts"`,
      ...ENFORCED.map(
        (rule) => `unrecorded ${rule} boundaries/recorded.txt: no line "rule ${rule}"`,
      ).toSpliced(ENFORCED.indexOf("L1"), 0, ...D7_LINES),
    ]);
    expect(result.stdout).toBe("boundaries: 10 findings\n" + CALLER_LINES);
  });

  test("case 2: the update records every breach in the file of its unit, byte for byte", () => {
    const root = treeOf(GATE_TREE);
    const first = update(root);
    expect(first.code).toBe(0);
    expect(first.stdout).toBe("boundaries: updated 5 files\n");
    expect(boundariesOf(root)).toEqual(GATE_BASELINE);
    const result = check(root);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "boundaries: ok\n" +
        "callers cli: flat roots 0 files, 0 edges; units 0 files, 0 edges\n" +
        "callers mcp: flat roots 0 files, 0 edges; units 0 files, 0 edges\n",
    );
    expect(result.stderr).toBe("");
  });

  test("case 3: a second update changes no file", () => {
    const root = copyOf(RECORDED);
    const result = update(root);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("boundaries: updated 0 files\n");
    expect(boundariesOf(root)).toEqual(GATE_BASELINE);
  });
});

describe("new breaches", () => {
  for (const path of ["src/core/added.ts", "src/core/brain/added.ts"]) {
    test(`case 4: a new file ${path} directly in a flat root`, () => {
      const root = variant({ [path]: `export const added = 1;\n` });
      const result = check(root);
      expect(result.code).toBe(1);
      expect(result.findings).toEqual([`new L4 ${path}: no entry`]);
      expect(update(root).code).toBe(0);
      expect(boundariesOf(root)).toEqual(GATE_BASELINE);
      expect(check(root).findings).toEqual([`new L4 ${path}: no entry`]);
    });
  }

  const variants: ReadonlyArray<readonly [string, Record<string, string>, string[]]> = [
    [
      "Y2 from core into an entry unit",
      {
        "src/core/x/up2.ts": `import { tool } from "../../mcp/tool.ts";\nexport const u = tool;\n`,
      },
      ["new Y2 src/core/x/up2.ts -> src/mcp/tool.ts: no entry"],
    ],
    [
      "Y2 between two entry units",
      { "src/mcp/back.ts": `import { cli } from "../cli/main.ts";\nexport const b = cli;\n` },
      ["new Y2 src/mcp/back.ts -> src/cli/main.ts: no entry"],
    ],
    [
      "Y2 by a type-only edge",
      {
        "src/core/x/kind.ts": `import type { cli } from "../../cli/main.ts";\nexport type K = typeof cli;\n`,
      },
      ["new Y2 src/core/x/kind.ts -> src/cli/main.ts: no entry"],
    ],
    [
      "L1 require",
      { "src/core/x/l1.ts": `export const a = require("a");\n` },
      ["new L1 src/core/x/l1.ts: no entry"],
    ],
    [
      "L1 module.require",
      { "src/core/x/l1.ts": `export const a = module.require("a");\n` },
      ["new L1 src/core/x/l1.ts: no entry"],
    ],
    [
      "L1 createRequire",
      {
        "src/core/x/l1.ts": `import { createRequire } from "node:module";\nexport const r = createRequire(import.meta.url);\n`,
      },
      ["new L1 src/core/x/l1.ts: no entry"],
    ],
    [
      "L1 import.meta.require",
      { "src/core/x/l1.ts": `export const a = import.meta.require("a");\n` },
      ["new L1 src/core/x/l1.ts: no entry"],
    ],
    [
      "L1 import equals",
      { "src/core/x/l1.ts": `import a = require("a");\nexport const b = a;\n` },
      ["new L1 src/core/x/l1.ts: no entry"],
    ],
    [
      "an L1 count rising by one",
      {
        "src/core/x/loader.ts": `require("a");\nrequire("b");\nrequire("c");\nexport const loader = 1;\n`,
      },
      ["new L1 src/core/x/loader.ts: 3 breaches, the entry records 2"],
    ],
    [
      "D2 star",
      { "src/core/x/star2.ts": `export * from "./loader.ts";\n` },
      ["new D2 src/core/x/star2.ts -> src/core/x/loader.ts: no entry"],
    ],
    [
      "D2 namespace star",
      { "src/core/x/star2.ts": `export * as all from "./loader.ts";\n` },
      ["new D2 src/core/x/star2.ts -> src/core/x/loader.ts: no entry"],
    ],
    [
      "L5 nested module.json",
      { "src/cli/sub/module.json": `{}\n` },
      ["new L5 src/cli/sub/module.json: no entry"],
    ],
    [
      "L5 module.json in a flat root",
      { "src/core/brain/module.json": `{}\n` },
      [
        "new L4 src/core/brain/module.json: no entry",
        "new L5 src/core/brain/module.json: no entry",
      ],
    ],
    [
      "L5 test file",
      { "src/mcp/tool.test.ts": `export const t = 1;\n` },
      ["new L5 src/mcp/tool.test.ts: no entry"],
    ],
    [
      "a C2 count rising by one",
      {
        "src/core/x/state.ts": `import { argv } from "node:process";\nexport const state = [process.env.A, process.env.B, process.env.C, argv];\n`,
      },
      ["new C2 src/core/x/state.ts: 4 breaches, the entry records 3"],
    ],
    [
      "a C2 count in a new file",
      { "src/core/x/c2.ts": `export const c = process.env.C;\n` },
      ["new C2 src/core/x/c2.ts: no entry"],
    ],
    [
      "a C2 edge",
      { "src/core/x/c2.ts": `import "node:process";\nexport const c = 1;\n` },
      ["new C2 src/core/x/c2.ts -> node:process: no entry"],
    ],
    [
      "a C3 count",
      { "src/core/x/c3.ts": `export const r = Bun.spawn(["y"]);\n` },
      ["new C3 src/core/x/c3.ts: no entry"],
    ],
    [
      "a C3 run-time edge",
      { "src/core/x/c3.ts": `import "node:child_process";\nexport const c = 1;\n` },
      ["new C3 src/core/x/c3.ts -> node:child_process: no entry"],
    ],
  ];
  for (const [name, files, expected] of variants) {
    test(`case 5: ${name} fails as new, and the update records none`, () => {
      const root = variant(files);
      const result = check(root);
      expect(result.code).toBe(1);
      expect(result.findings).toEqual(expected);
      expect(update(root).code).toBe(0);
      expect(boundariesOf(root)).toEqual(GATE_BASELINE);
      expect(check(root).findings).toEqual(expected);
    });
  }

  test("case 5: a type-only edge to node:child_process passes", () => {
    const root = variant({
      "src/core/x/c3.ts": `import type { ChildProcess } from "node:child_process";\nexport type C = ChildProcess;\n`,
    });
    expect(check(root).code).toBe(0);
  });
});

describe("stale entries", () => {
  test("case 6: a removed breach leaves a stale entry the update removes", () => {
    const root = variant({ "src/core/x/up.ts": `export const up = 1;\n` });
    const result = check(root);
    expect(result.findings).toEqual(["stale Y2 src/core/x/up.ts -> src/cli/main.ts: no breach"]);
    expect(result.code).toBe(1);
    expect(update(root).stdout).toBe("boundaries: updated 1 files\n");
    expect(boundariesOf(root)["boundaries/baseline/core/x.jsonl"]).toBe(
      GATE_BASELINE["boundaries/baseline/core/x.jsonl"]!.replace(
        `{"rule":"Y2","file":"src/core/x/up.ts","target":"src/cli/main.ts"}\n`,
        "",
      ),
    );
    expect(check(root).code).toBe(0);
  });

  test("case 6: removing the last breach of a unit removes its file", () => {
    const root = copyOf(RECORDED);
    remove(root, "src/core/flat.ts");
    expect(check(root).findings).toEqual(["stale L4 src/core/flat.ts: no breach"]);
    expect(update(root).code).toBe(0);
    expect(Object.keys(boundariesOf(root))).not.toContain("boundaries/baseline/core.jsonl");
    expect(check(root).code).toBe(0);
  });

  test("case 7: a count lowered from 2 to 1 is stale until the entry records 1", () => {
    const root = variant({ "src/core/x/loader.ts": `require("a");\nexport const loader = 1;\n` });
    expect(check(root).findings).toEqual([
      "stale L1 src/core/x/loader.ts: records 2, the file holds 1",
    ]);
    update(root);
    expect(boundariesOf(root)["boundaries/baseline/core/x.jsonl"]).toContain(
      `{"rule":"L1","file":"src/core/x/loader.ts","count":1}\n`,
    );
    expect(check(root).code).toBe(0);
  });

  test("case 7: a count falls also in a file that stays aliased", () => {
    const root = variant({
      "src/core/x/state.ts": `import { argv } from "node:process";\nconst e = process.env;\nexport const state = [e.A, argv];\n`,
    });
    expect(check(root).findings).toEqual([
      "stale C2 src/core/x/state.ts: records 3, the file holds 2",
    ]);
    update(root);
    expect(boundariesOf(root)["boundaries/baseline/core/x.jsonl"]).toContain(
      `{"rule":"C2","file":"src/core/x/state.ts","count":2}\n`,
    );
    expect(check(root).code).toBe(0);
  });

  test("case 25: deleting the last file of a unit gives stale only, then the file and directory go", () => {
    const root = copyOf(RECORDED);
    remove(root, "src/core/brain/deep.ts");
    const result = check(root);
    expect(result.findings).toEqual(["stale L4 src/core/brain/deep.ts: no breach"]);
    update(root);
    const files = Object.keys(boundariesOf(root));
    expect(files).not.toContain("boundaries/baseline/core/brain.jsonl");
    expect(check(root).code).toBe(0);
  });

  test("case 25: a vanished unit filed under another letter case still fails as malformed", () => {
    const root = copyOf(RECORDED);
    remove(root, "src/core/brain/deep.ts");
    remove(root, "boundaries/baseline/core/brain.jsonl");
    write(root, {
      "boundaries/baseline/core/Brain.jsonl":
        GATE_BASELINE["boundaries/baseline/core/brain.jsonl"]!,
    });
    const result = check(root);
    expect(findingsOf(result, "malformed")).toEqual([
      "malformed - boundaries/baseline/core/Brain.jsonl: holds an entry of the unit core/brain",
    ]);
    expect(findingsOf(result, "stale")).toEqual(["stale L4 src/core/brain/deep.ts: no breach"]);
  });
});

describe("files that are not in the written form", () => {
  const X = "boundaries/baseline/core/x.jsonl";
  const CLI = "boundaries/baseline/cli.jsonl";
  const CORE = "boundaries/baseline/core.jsonl";
  const RECORDED_TXT = "boundaries/recorded.txt";
  const xLines = GATE_BASELINE[X]!.split("\n").slice(0, -1);

  interface Defect {
    readonly name: string;
    readonly apply: (root: string) => void;
    readonly path: string;
    readonly repaired: boolean;
  }

  const defects: ReadonlyArray<Defect> = [
    {
      name: "a file named in another letter case",
      apply: (root) => {
        remove(root, CLI);
        write(root, { "boundaries/baseline/CLI.jsonl": GATE_BASELINE[CLI]! });
      },
      path: "boundaries/baseline/CLI.jsonl",
      repaired: true,
    },
    {
      name: "a file at a depth rule L3 does not give",
      apply: (root) => {
        remove(root, X);
        write(root, { "boundaries/baseline/cli/x.jsonl": GATE_BASELINE[X]! });
      },
      path: "boundaries/baseline/cli/x.jsonl",
      repaired: true,
    },
    {
      name: "lines out of order",
      apply: (root) => write(root, { [X]: `${xLines.toReversed().join("\n")}\n` }),
      path: X,
      repaired: true,
    },
    {
      name: "a repeated identity",
      apply: (root) => write(root, { [X]: `${[xLines[0], ...xLines].join("\n")}\n` }),
      path: X,
      repaired: true,
    },
    {
      name: "an entry in the file of another unit",
      apply: (root) => {
        remove(root, CORE);
        write(root, {
          [CLI]: `${GATE_BASELINE[CLI]!.split("\n")[0]}\n{"rule":"L4","file":"src/core/flat.ts","count":1}\n${GATE_BASELINE[CLI]!.split("\n")[1]}\n`,
        });
      },
      path: CLI,
      repaired: true,
    },
    {
      name: "an empty file",
      apply: (root) => write(root, { "boundaries/baseline/mcp.jsonl": "" }),
      path: "boundaries/baseline/mcp.jsonl",
      repaired: true,
    },
    {
      name: "no final line feed in a baseline file",
      apply: (root) => write(root, { [CORE]: GATE_BASELINE[CORE]!.slice(0, -1) }),
      path: CORE,
      repaired: true,
    },
    {
      name: "a rule and shape that do not go together",
      apply: (root) =>
        write(root, {
          [CORE]: `${GATE_BASELINE[CORE]}{"rule":"Y2","file":"src/core/flat.ts","count":1}\n`,
        }),
      path: CORE,
      repaired: false,
    },
    {
      name: "a count of zero",
      apply: (root) =>
        write(root, { [CORE]: `{"rule":"L4","file":"src/core/flat.ts","count":0}\n` }),
      path: CORE,
      repaired: false,
    },
    {
      name: "an unknown key",
      apply: (root) =>
        write(root, { [CORE]: `{"rule":"L4","file":"src/core/flat.ts","count":1,"note":"x"}\n` }),
      path: CORE,
      repaired: false,
    },
    {
      name: "a repeated key",
      apply: (root) =>
        write(root, { [CORE]: `{"rule":"L4","file":"src/core/flat.ts","count":1,"count":1}\n` }),
      path: CORE,
      repaired: false,
    },
    {
      name: "white space inside an entry",
      apply: (root) =>
        write(root, { [CORE]: `{"rule": "L4","file":"src/core/flat.ts","count":1}\n` }),
      path: CORE,
      repaired: false,
    },
    {
      name: "an unsupported rule",
      apply: (root) =>
        write(root, {
          [CORE]: `${GATE_BASELINE[CORE]}{"rule":"L3","file":"src/core/flat.ts","count":1}\n`,
        }),
      path: CORE,
      repaired: false,
    },
    {
      name: "an entry whose file has no unit",
      apply: (root) => write(root, { [CORE]: `{"rule":"L4","file":"src/x.ts","count":1}\n` }),
      path: CORE,
      repaired: false,
    },
    {
      name: "a bare carriage return",
      apply: (root) => write(root, { [CORE]: GATE_BASELINE[CORE]!.replace(",", ",\r") }),
      path: CORE,
      repaired: false,
    },
    {
      name: "a file under boundaries/ that no capability defines",
      apply: (root) => write(root, { "boundaries/notes.txt": "a note\n" }),
      path: "boundaries/notes.txt",
      repaired: false,
    },
    {
      name: "recorded.txt out of order",
      apply: (root) =>
        write(root, {
          [RECORDED_TXT]: `${ENFORCED.toReversed()
            .map((rule) => `rule ${rule}`)
            .join("\n")}\ncuts\n`,
        }),
      path: RECORDED_TXT,
      repaired: true,
    },
    {
      name: "recorded.txt with a repeated line",
      apply: (root) => write(root, { [RECORDED_TXT]: `rule C2\n${GATE_BASELINE[RECORDED_TXT]}` }),
      path: RECORDED_TXT,
      repaired: true,
    },
    {
      name: "recorded.txt with no final line feed",
      apply: (root) => write(root, { [RECORDED_TXT]: GATE_BASELINE[RECORDED_TXT]!.slice(0, -1) }),
      path: RECORDED_TXT,
      repaired: true,
    },
    {
      name: "recorded.txt with an unknown line",
      apply: (root) => write(root, { [RECORDED_TXT]: `${GATE_BASELINE[RECORDED_TXT]}rule L3\n` }),
      path: RECORDED_TXT,
      repaired: false,
    },
    {
      name: "recorded.txt with a blank line",
      apply: (root) => write(root, { [RECORDED_TXT]: `${GATE_BASELINE[RECORDED_TXT]}\n` }),
      path: RECORDED_TXT,
      repaired: false,
    },
  ];

  for (const defect of defects) {
    test(`case 8: ${defect.name} is malformed`, () => {
      const root = copyOf(RECORDED);
      defect.apply(root);
      const result = check(root);
      expect(result.code).toBe(1);
      expect(findingsOf(result, "malformed").length).toBeGreaterThan(0);
      expect(
        findingsOf(result, "malformed").every((line) =>
          line.startsWith(`malformed - ${defect.path}: `),
        ),
      ).toBe(true);
      const before = boundariesOf(root);
      const updated = update(root);
      if (defect.repaired) {
        expect(updated.code).toBe(0);
        expect(boundariesOf(root)).toEqual(GATE_BASELINE);
        expect(check(root).code).toBe(0);
      } else {
        expect(updated.code).toBe(1);
        expect(boundariesOf(root)).toEqual(before);
      }
    });
  }

  test("case 8: a directory named in another letter case is malformed and repaired", () => {
    const BRAIN = "boundaries/baseline/core/brain.jsonl";
    const WRONG = "boundaries/baseline/Core/";
    const root = copyOf(RECORDED);
    rmSync(join(root, "boundaries", "baseline", "core"), { recursive: true });
    write(root, {
      [`${WRONG}brain.jsonl`]: GATE_BASELINE[BRAIN]!,
      [`${WRONG}x.jsonl`]: GATE_BASELINE[X]!,
    });
    const malformed = findingsOf(check(root), "malformed");
    expect(malformed.length).toBeGreaterThan(0);
    expect(malformed.every((line) => line.startsWith(`malformed - ${WRONG}`))).toBe(true);
    expect(update(root).code).toBe(0);
    expect(boundariesOf(root)).toEqual(GATE_BASELINE);
    expect(check(root).code).toBe(0);
  });

  for (const [name, apply] of [
    [
      "a conflict marker",
      (root: string) =>
        write(root, { [CORE]: `<<<<<<< HEAD\n${GATE_BASELINE[CORE]}=======\n>>>>>>> other\n` }),
    ],
    [
      "a unitless entry",
      (root: string) =>
        write(root, {
          [CLI]: `${GATE_BASELINE[CLI]}{"rule":"Y2","file":"tests/a.ts","target":"node:fs"}\n`,
        }),
    ],
    [
      "an unknown recording line",
      (root: string) => write(root, { [RECORDED_TXT]: `cutz\n${GATE_BASELINE[RECORDED_TXT]}` }),
    ],
  ] as const) {
    test(`case 9: the update refuses ${name} and writes nothing`, () => {
      const root = copyOf(RECORDED);
      apply(root);
      const before = boundariesOf(root);
      const result = update(root);
      expect(result.code).toBe(1);
      expect(findingsOf(result, "malformed").length).toBeGreaterThan(0);
      expect(boundariesOf(root)).toEqual(before);
    });
  }

  test("case 9: the update refuses a link under boundaries/ and writes through no link", () => {
    const outside = treeOf({ "kept.txt": "kept\n" });
    const root = copyOf(RECORDED);
    // A junction on Windows needs no privilege; a symbolic link elsewhere.
    symlinkSync(outside, join(root, "boundaries", "linked"), LINK_TYPE);
    const result = update(root);
    expect(result.code).toBe(1);
    expect(findingsOf(result, "malformed")).toEqual([
      "malformed - boundaries/linked: is no regular file or directory",
    ]);
    expect(findingsOf(check(root), "malformed")).toEqual([
      "malformed - boundaries/linked: is no regular file or directory",
    ]);
    expect(readFileSync(join(outside, "kept.txt"), "utf8")).toBe("kept\n");
  });

  test("a resolved conflict: the union of both sides in any order is written sorted, each once", () => {
    const root = copyOf(RECORDED);
    write(root, { [X]: `${[...xLines, ...xLines.toReversed()].join("\n")}\n` });
    expect(update(root).code).toBe(0);
    expect(boundariesOf(root)).toEqual(GATE_BASELINE);
  });

  test("case 24: carriage returns before every line feed read like line feeds", () => {
    const root = copyOf(RECORDED);
    const crlf = Object.fromEntries(
      Object.entries(GATE_BASELINE).map(([path, text]) => [path, text.split("\n").join("\r\n")]),
    );
    write(root, crlf);
    expect(check(root).code).toBe(0);
    write(root, { "src/core/added.ts": `export const added = 1;\n` });
    expect(check(root).findings).toEqual(["new L4 src/core/added.ts: no entry"]);
    expect(update(root).code).toBe(0);
    expect(boundariesOf(root)).toEqual(GATE_BASELINE);
  });

  test("a hand-written entry for a new breach passes the gate without a base", () => {
    const root = variant({ "src/core/added.ts": `export const added = 1;\n` });
    addEntryByHand(root, `{"rule":"L4","file":"src/core/added.ts","count":1}`);
    expect(check(root).code).toBe(0);
    replaceLine(root, CORE, `{"rule":"L4","file":"src/core/added.ts","count":1}`, null);
    expect(check(root).code).toBe(1);
  });
});

describe("errors", () => {
  for (const [name, files, code] of [
    ["an unresolved import", { "src/cli/broken.ts": `import "./missing.ts";\n` }, "unresolved"],
    [
      "an import above the repository",
      { "src/cli/broken.ts": `import "../../../outside.ts";\n` },
      "outside-repository",
    ],
    ["a file directly in src/", { "src/x.ts": `export const x = 1;\n` }, "no-unit"],
  ] as const) {
    test(`case 18a: ${name} fails check and update and leaves every file`, () => {
      const root = variant(files);
      const before = boundariesOf(root);
      const checked = check(root);
      expect(checked.code).toBe(1);
      expect(findingsOf(checked, "error").some((line) => line.includes(`: ${code} `))).toBe(true);
      const updated = update(root);
      expect(updated.code).toBe(1);
      expect(findingsOf(updated, "error").length).toBe(1);
      expect(boundariesOf(root)).toEqual(before);
      const report = run(root, ["--report", "--json"]);
      expect(report.code).toBe(1);
      expect(JSON.parse(report.stdout).errors).toBe(1);
    });
  }
});

describe("arguments", () => {
  const root = treeOf({ "docs/module-catalogue.json": EMPTY_CATALOGUE, "src/cli/a.ts": "" });
  for (const argv of [
    ["--check", "--update"],
    ["--check", "--base"],
    ["--update", "--base", "--check"],
    ["--report", "--base", "main"],
    ["--check", "--json"],
    ["--check", "--base", "a", "--base", "b"],
  ]) {
    test(`case 21: ${JSON.stringify(argv)} is a usage error`, () => {
      const result = run(root, argv);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.findings).toHaveLength(1);
    });
  }
});
