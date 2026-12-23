/**
 * Reference forms that name a moved path relative to the file or to the
 * `src/` root: a relative string literal, a URL literal, a `join` over a
 * relative literal, and `posix.join` or `join` relative to `src/`.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { relocate } from "../../scripts/relocate.ts";
import {
  namedWholePathSpans,
  namesWholePath,
  wholePathFinder,
  wholePathSpans,
} from "../../scripts/relocation/references.ts";
import type { DirectPlan } from "../../scripts/relocation/types.ts";
import {
  relocationFixtures,
  readTree,
  snapshotTree,
  writeTreeFile,
} from "../helpers/relocation-tree.ts";

const { tree, repo, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";
const A = "src/core/old/a.ts";
const A_NEW = "src/core/new/a.ts";
const PROBE = "tests/core/brain/probe.test.ts";

/** The probe file with `value` as its one string literal. */
const literalFile = (value: string): string => `export const p = "${value}";\n`;

const FORMS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "a relative string literal",
    `export const p = "../../../src/core/old/a.ts";\n`,
    `export const p = "../../../src/core/new/a.ts";\n`,
  ],
  [
    "a URL literal",
    `export const u = new URL("../../../src/core/old/a.ts", import.meta.url);\n`,
    `export const u = new URL("../../../src/core/new/a.ts", import.meta.url);\n`,
  ],
  [
    "a join over a relative literal",
    `import { join } from "node:path";\nexport const p = join(import.meta.dir, "../../../src/core/old/a.ts");\n`,
    `import { join } from "node:path";\nexport const p = join(import.meta.dir, "../../../src/core/new/a.ts");\n`,
  ],
  [
    "a posix.join relative to src",
    `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "a.ts");\n`,
    `import { posix } from "node:path";\nexport const p = posix.join("core", "new", "a.ts");\n`,
  ],
  [
    "a join behind a src root",
    `import { join, resolve } from "node:path";\nconst SRC = resolve(import.meta.dir, "..", "..", "..", "src");\nexport const p = join(SRC, "core", "old", "a.ts");\n`,
    `import { join, resolve } from "node:path";\nconst SRC = resolve(import.meta.dir, "..", "..", "..", "src");\nexport const p = join(SRC, "core", "new", "a.ts");\n`,
  ],
];

/** A join of `core/old/a.ts` after the directory of the file, in each written form. */
const FILE_DIRECTORY_FORMS: ReadonlyArray<readonly [string, string]> = [
  [
    "import.meta.dir",
    `import { join } from "node:path";\nexport const p = join(import.meta.dir, "core", "old", "a.ts");\n`,
  ],
  [
    "import.meta.dirname",
    `import { join } from "node:path";\nexport const p = join(import.meta.dirname, "core", "old", "a.ts");\n`,
  ],
  [
    "__dirname",
    `import { join } from "node:path";\nexport const p = join(__dirname, "core", "old", "a.ts");\n`,
  ],
  [
    "a name bound to import.meta.dir",
    `import { join } from "node:path";\nconst HERE = import.meta.dir;\nexport const p = join(HERE, "core", "old", "a.ts");\n`,
  ],
  [
    "a name bound to the dirname of the file URL",
    `import { dirname, join } from "node:path";\nimport { fileURLToPath } from "node:url";\nconst HERE = dirname(fileURLToPath(import.meta.url));\nexport const p = join(HERE, "core", "old", "a.ts");\n`,
  ],
  [
    "a name bound to the dirname of the file path",
    `import { dirname, join } from "node:path";\nconst here = dirname(import.meta.path);\nexport const p = join(here, "core", "old", "a.ts");\n`,
  ],
];

function plan(manual: boolean): DirectPlan {
  return {
    moves: [{ from: A, to: A_NEW }],
    resources: [],
    located: [],
    manual: manual ? [{ file: PROBE, reason: "names the moved path relative to itself" }] : [],
  };
}

function runDirect(
  root: string,
  value: DirectPlan,
  extra: ReadonlyArray<string> = [],
): ReturnType<typeof relocate> {
  return relocate(["direct", "--plan", planFile(value), "--root", root, ...extra], root);
}

/**
 * A join after a `dirname` of the file path that the file may bind to
 * the path function, though not surely, written for the segments it
 * joins: each is read both relative to the file and from the root.
 */
const UNCERTAIN_DIRNAME_FORMS: ReadonlyArray<readonly [string, (tail: string) => string]> = [
  [
    "a dirname import beside an unrelated parameter of the same name",
    (tail) =>
      `import { dirname, join } from "node:path";\nexport function label(dirname: string): string {\n  return dirname;\n}\nconst base = dirname(__filename);\nexport const p = join(base, ${tail});\n`,
  ],
  [
    "a dirname import from the POSIX path module",
    (tail) =>
      `import { dirname, join } from "node:path/posix";\nconst base = dirname(__filename);\nexport const p = join(base, ${tail});\n`,
  ],
  [
    "a POSIX dirname of the file URL path",
    (tail) =>
      `import { dirname, join } from "node:path/posix";\nimport { fileURLToPath } from "node:url";\nconst base = dirname(fileURLToPath(import.meta.url));\nexport const p = join(base, ${tail});\n`,
  ],
  [
    "a path module bound by require",
    (tail) =>
      `const path = require("node:path");\nconst base = path.dirname(__filename);\nexport const p = path.join(base, ${tail});\n`,
  ],
  [
    "a dirname member of a path member",
    (tail) =>
      `import path from "node:path";\nconst base = path.posix.dirname(__filename);\nexport const p = path.join(base, ${tail});\n`,
  ],
  [
    "a dirname import from a local module",
    (tail) =>
      `import { dirname, join } from "./helper.ts";\nconst base = dirname(__filename);\nexport const p = join(base, ${tail});\n`,
  ],
  [
    "a renamed dirname import from the POSIX path module",
    (tail) =>
      `import { dirname as fileDirectory, join } from "node:path/posix";\nconst base = fileDirectory(__filename);\nexport const p = join(base, ${tail});\n`,
  ],
  [
    "a renamed fileURLToPath import from a local module",
    (tail) =>
      `import { dirname, join } from "node:path";\nimport { fileURLToPath as toPath } from "./helper.ts";\nconst base = dirname(toPath(import.meta.url));\nexport const p = join(base, ${tail});\n`,
  ],
  [
    "a renamed dirname import shadowed by a named function expression",
    (tail) =>
      `import { dirname as fileDirectory, join } from "node:path";\nexport const probe = function fileDirectory(value: string): string {\n  if (value === "") return value;\n  const base = fileDirectory(__filename);\n  return join(base, ${tail});\n};\n`,
  ],
  [
    "a path module import shadowed by a named class expression",
    (tail) =>
      `import path, { join } from "node:path";\nexport const Probe = class path {\n  static dirname(value: string): string {\n    return value;\n  }\n  static probe(): string {\n    const base = path.dirname(__filename);\n    return join(base, ${tail});\n  }\n};\n`,
  ],
];

/** The segments of a join that names the moved file beside it, and from the root. */
const SIBLING_TAIL = `"a.ts"`;
const ROOT_TAIL = `"src", "core", "old", "a.ts"`;

describe("direct refuses relative old paths it cannot rewrite", () => {
  test.each(FORMS)("%s without a manual entry", (_, old) => {
    const root = tree({ [A]: BODY, [PROBE]: old });
    const before = snapshotTree(root);
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((entry) => entry.code)).toContain("unresolved-reference");
    expect(result.report.refusals[0]?.detail).toContain(PROBE);
    expect(snapshotTree(root)).toEqual(before);
  });

  test.each(FORMS)("%s with a manual entry lets the run proceed", (_, old) => {
    const root = tree({ [A]: BODY, [PROBE]: old });
    const result = runDirect(root, plan(true));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, PROBE)).toBe(old);
  });

  test("a relative path to a file outside the plan is no finding", () => {
    const root = tree({
      [A]: BODY,
      "docs/guide.md": "# Guide\n",
      [PROBE]: `export const p = "../../../docs/guide.md";\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("an array joined with an empty separator is no assembled path", () => {
    const INDEX = "src/core/old/index.ts";
    const DECK = "tests/core/brain/deck.test.ts";
    const value: DirectPlan = {
      moves: [{ from: INDEX, to: "src/core/new/index.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      [INDEX]: BODY,
      "src/core/old/cards.ts": `export const text = ["a", "b"].join("");\n`,
      [PROBE]: `export const text = ["a", "b"].join("");\n`,
      [DECK]: `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "index.ts");\n`,
    });
    const result = runDirect(root, value);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toHaveLength(1);
    expect(result.report.refusals[0]?.detail).toContain(`${DECK} assembles ${INDEX} from segments`);
  });

  test("a join that climbs from a non-literal base with a parent segment", () => {
    const SUB = "src/core/old/sub/p.ts";
    const root = tree({
      [A]: BODY,
      [SUB]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "..", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SUB,
        code: "unresolved-reference",
        detail: `${SUB} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test.each(FILE_DIRECTORY_FORMS)(
    "a join from %s in a file outside src names no path under src",
    (_, text) => {
      const root = tree({ [A]: BODY, [PROBE]: text });
      const result = runDirect(root, plan(false));
      expect(result.report.refusals).toEqual([]);
      expect(result.exitCode).toBe(0);
    },
  );

  test("a join whose run starts at a ./ segment names the file beside it", () => {
    const NEAR = "src/core/p.ts";
    const root = tree({
      [A]: BODY,
      [NEAR]: `import { join } from "node:path";\nexport const p = (here: string): string => join(here, "./old", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: NEAR,
        code: "unresolved-reference",
        detail: `${NEAR} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join from the repository root through a . segment names the moved file", () => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({
      [A]: BODY,
      [SCRIPT]: `import { join, resolve } from "node:path";\nconst ROOT = resolve(import.meta.dir, "..");\nexport const p = join(ROOT, ".", "src", "core", "old", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test.each([
    [
      "a shadowed name",
      `import { join, resolve } from "node:path";\nfunction other(): string {\n  const HERE = import.meta.dir;\n  return HERE;\n}\nconst HERE = resolve(import.meta.dir, "..", "src");\nexport const p = join(HERE, "core", "old", "a.ts");\nexport const q = other();\n`,
    ],
    [
      "a reassigned name",
      `import { join, resolve } from "node:path";\nlet HERE = import.meta.dir;\nHERE = resolve(import.meta.dir, "..", "src");\nexport const p = join(HERE, "core", "old", "a.ts");\n`,
    ],
  ])("a join after %s that once held the file directory still names the moved file", (_, text) => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({ [A]: BODY, [SCRIPT]: text });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test.each([
    [
      "a let",
      `import { join } from "node:path";\nlet HERE = import.meta.dir;\nexport const p = join(HERE, "a.ts");\nexport const reset = (): void => {\n  HERE = "";\n};\n`,
    ],
    [
      "two scoped consts",
      `import { join } from "node:path";\nexport function p(): string {\n  const HERE = import.meta.dir;\n  return join(HERE, "a.ts");\n}\nexport function q(): string {\n  const HERE = import.meta.dir;\n  return HERE;\n}\n`,
    ],
    [
      "a name assigned it after its declaration",
      `import { join } from "node:path";\nlet HERE: string;\nHERE = import.meta.dir;\nexport const p = join(HERE, "a.ts");\n`,
    ],
    [
      "a name a parameter also declares",
      `import { join } from "node:path";\nconst HERE = import.meta.dir;\nexport const p = join(HERE, "a.ts");\nexport interface Probe {\n  run(HERE: string): void;\n}\n`,
    ],
  ])("a join after the file directory held in %s names the file beside it", (_, text) => {
    const NEAR = "src/core/old/probe.ts";
    const root = tree({ [A]: BODY, [NEAR]: text });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: NEAR,
        code: "unresolved-reference",
        detail: `${NEAR} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join after a name that may hold the file directory names what each reading names", () => {
    const NEAR = "src/core/old/probe.ts";
    const BESIDE = "src/core/old/core/old/a.ts";
    const both: DirectPlan = {
      moves: [
        { from: A, to: A_NEW },
        { from: BESIDE, to: "src/core/new/core/old/a.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      [A]: BODY,
      [BESIDE]: BODY,
      [NEAR]: `import { join } from "node:path";\nlet HERE = import.meta.dir;\nexport const p = join(HERE, "core", "old", "a.ts");\nexport const reset = (): void => {\n  HERE = "";\n};\n`,
    });
    const result = runDirect(root, both);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((refusal) => refusal.detail).toSorted()).toEqual(
      [BESIDE, A]
        .map((target) => `${NEAR} assembles ${target} from segments and is not listed as manual`)
        .toSorted(),
    );
  });

  test("a directory reached through a parent segment is no assembled file", () => {
    const SUB = "src/core/old/sub/p.ts";
    const beside: DirectPlan = {
      moves: [
        { from: "src/core/old/doctor.ts", to: "src/core/new/doctor.ts" },
        { from: "src/core/old/doctor/x.ts", to: "src/core/new/doctor/x.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      "src/core/old/doctor.ts": BODY,
      "src/core/old/doctor/x.ts": BODY,
      [SUB]: `import { join } from "node:path";\nexport const d = join(import.meta.dir, "..", "doctor");\n`,
    });
    const result = runDirect(root, beside);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a join reads a string constant declared beside it despite a later same name", () => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({
      [A]: BODY,
      [SCRIPT]: `import { join } from "node:path";\nexport function first(): string {\n  const DIR = "src";\n  return join(DIR, "core", "old", "a.ts");\n}\nexport function second(): string {\n  const DIR = "other";\n  return join(DIR, "core", "old", "a.ts");\n}\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join after a file directory assigned in a function declared before its constant", () => {
    const SCRIPT = "src/core/old/probe.ts";
    const root = tree({
      [A]: BODY,
      [SCRIPT]: `import { join } from "node:path";\nlet base: string;\nfunction setBase(): void {\n  base = HERE;\n}\nconst HERE = import.meta.dir;\nsetBase();\nexport const p = join(base, "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join after a local binding named __dirname keeps the repository reading", () => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({
      [A]: BODY,
      [SCRIPT]: `import { join, resolve } from "node:path";\nexport function probe(__dirname = resolve(import.meta.dir, "..")): string {\n  return join(__dirname, "src", "core", "old", "a.ts");\n}\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  const SHADOWED_FILENAME_FORMS: ReadonlyArray<readonly [string, string]> = [
    [
      "a parameter named __filename",
      `import { dirname, join, resolve } from "node:path";\nexport function probe(__filename = resolve(import.meta.dir, "..")): string {\n  return join(dirname(__filename), "src", "core", "old", "a.ts");\n}\n`,
    ],
    [
      "a const alias of dirname of a local __filename",
      `import { dirname, join, resolve } from "node:path";\nexport function probe(__filename = resolve(import.meta.dir, "..")): string {\n  const base = dirname(__filename);\n  return join(base, "src", "core", "old", "a.ts");\n}\n`,
    ],
    [
      "an assigned __filename",
      `import { dirname, join, resolve } from "node:path";\nconst root = (): string => resolve(import.meta.dir, "..");\n__filename = root();\nexport const p = join(dirname(__filename), "src", "core", "old", "a.ts");\n`,
    ],
  ];

  test.each(SHADOWED_FILENAME_FORMS)(
    "a join after dirname of %s keeps the repository reading",
    (_, text) => {
      const SCRIPT = "scripts/probe.ts";
      const root = tree({ [A]: BODY, [SCRIPT]: text });
      const result = runDirect(root, plan(false));
      expect(result.exitCode).toBe(1);
      expect(result.report.refusals).toEqual([
        {
          from: SCRIPT,
          code: "unresolved-reference",
          detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
        },
      ]);
    },
  );

  const LOCAL_LOCATION_CALLEE_FORMS: ReadonlyArray<readonly [string, string]> = [
    [
      "a local dirname function",
      `import { join, resolve } from "node:path";\nconst ROOT = resolve(import.meta.dir, "..");\nfunction dirname(p: string): string {\n  return p.length > 0 ? ROOT : p;\n}\nconst base = dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a dirname import from another module",
      `import { join, resolve } from "node:path";\nimport { dirname } from "node:fs";\nconst ROOT = resolve(import.meta.dir, "..");\nconst base = dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a member dirname of another module",
      `import { join, resolve } from "node:path";\nimport paths from "node:fs";\nconst ROOT = resolve(import.meta.dir, "..");\nconst base = paths.dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a local fileURLToPath function",
      `import { dirname, join, resolve } from "node:path";\nfunction fileURLToPath(u: string): string {\n  return u.length > 0 ? resolve(import.meta.dir, "..", "file") : u;\n}\nconst base = dirname(fileURLToPath(import.meta.url));\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a fileURLToPath import from another module",
      `import { dirname, join, resolve } from "node:path";\nimport { fileURLToPath } from "node:fs";\nconst ROOT = resolve(import.meta.dir, "..");\nconst base = dirname(fileURLToPath(import.meta.url));\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
  ];

  test.each(LOCAL_LOCATION_CALLEE_FORMS)("a join after %s names the moved file", (_, text) => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({ [A]: BODY, [SCRIPT]: text });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test.each([
    [
      "a named dirname import",
      `import { dirname, join } from "node:path";\nconst base = dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a path namespace import",
      `import * as path from "node:path";\nimport { join } from "node:path";\nconst base = path.dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a path default import",
      `import path, { join } from "node:path";\nconst base = path.dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a path named default import",
      `import { default as path, join } from "node:path";\nconst base = path.dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a renamed named dirname import",
      `import { dirname as fileDirectory, join } from "node:path";\nconst base = fileDirectory(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
    [
      "a renamed url fileURLToPath import",
      `import { dirname, join } from "node:path";\nimport { fileURLToPath as toPath } from "node:url";\nconst base = dirname(toPath(import.meta.url));\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    ],
  ])(
    "a join after dirname of the global __filename through %s keeps the file reading",
    (_, text) => {
      const SCRIPT = "scripts/probe.ts";
      const root = tree({ [A]: BODY, [SCRIPT]: text });
      const result = runDirect(root, plan(false));
      expect(result.report.refusals).toEqual([]);
      expect(result.exitCode).toBe(0);
    },
  );

  test.each(UNCERTAIN_DIRNAME_FORMS)("a join after %s names the moved sibling", (_, form) => {
    const NEAR = "src/core/old/probe.ts";
    const root = tree({ [A]: BODY, [NEAR]: form(SIBLING_TAIL) });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: NEAR,
        code: "unresolved-reference",
        detail: `${NEAR} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test.each(UNCERTAIN_DIRNAME_FORMS)("a join after %s keeps the repository reading", (_, form) => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({ [A]: BODY, [SCRIPT]: form(ROOT_TAIL) });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join after a dirname renamed from another path member keeps the repository reading", () => {
    const SCRIPT = "scripts/probe.ts";
    const root = tree({
      [A]: BODY,
      [SCRIPT]: `import { join as dirname, join } from "node:path";\nconst base = dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join that climbs from an unknown base with a parent segment names the moved file", () => {
    const SCRIPT = "scripts/tools/probe.ts";
    const root = tree({
      [A]: BODY,
      [SCRIPT]: `import { join, resolve } from "node:path";\nconst BASE = resolve(import.meta.dir, "..");\nexport const p = join(BASE, "..", "src", "core", "old", "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: SCRIPT,
        code: "unresolved-reference",
        detail: `${SCRIPT} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join with an unknown base names both matching root and src targets", () => {
    const SCRIPT = "scripts/probe.ts";
    const both: DirectPlan = {
      moves: [{ from: A, to: A_NEW }],
      resources: [
        { from: "assets/data.txt", to: "assets/new-data.txt" },
        { from: "src/assets/data.txt", to: "src/assets/new-data.txt" },
      ],
      located: [],
      manual: [],
    };
    const root = tree({
      [A]: BODY,
      "assets/data.txt": "data\n",
      "src/assets/data.txt": "data\n",
      [SCRIPT]: `import { join, resolve } from "node:path";\nconst ROOT = resolve(import.meta.dir, "..");\nexport const p = join(ROOT, "assets", "data.txt");\n`,
    });
    const result = runDirect(root, both);
    expect(result.exitCode).toBe(1);
    const details = result.report.refusals.map((refusal) => refusal.detail);
    expect(details).toContain(
      `${SCRIPT} assembles assets/data.txt from segments and is not listed as manual`,
    );
    expect(details).toContain(
      `${SCRIPT} assembles src/assets/data.txt from segments and is not listed as manual`,
    );
  });

  test("a name declared empty and later given the file directory keeps both readings", () => {
    const NEAR = "src/core/old/probe.ts";
    const root = tree({
      [A]: BODY,
      [NEAR]: `import { join } from "node:path";\nlet dir = "";\ndir = import.meta.dir;\nexport const p = join(dir, "a.ts");\n`,
    });
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: NEAR,
        code: "unresolved-reference",
        detail: `${NEAR} assembles ${A} from segments and is not listed as manual`,
      },
    ]);
  });

  test("a join repeated over a name with two values keeps each value paired with itself", () => {
    const SCRIPT = "scripts/probe.ts";
    const MIXED = "src/red/blue/a.ts";
    const value: DirectPlan = {
      moves: [{ from: MIXED, to: A_NEW }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      [MIXED]: BODY,
      [SCRIPT]: `import { join } from "node:path";\nexport function first(): string {\n  const part = "red";\n  return join(part, part, "a.ts");\n}\nexport function second(): string {\n  const part = "blue";\n  return join(part, part, "a.ts");\n}\n`,
    });
    const result = runDirect(root, value);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  const SEVEN_VALUED_JOIN = `import { join } from "node:path";
export function first(): string {
  const a = "a1";
  const b = "b1";
  const c = "c1";
  const d = "d1";
  const e = "e1";
  const f = "f1";
  const g = "g1";
  return join(a, b, c, d, e, f, g);
}
export function second(): string {
  const a = "a2";
  const b = "b2";
  const c = "c2";
  const d = "d2";
  const e = "e2";
  const f = "f2";
  const g = "g2";
  return join(a, b, c, d, e, f, g);
}
`;

  test("a join past the run limit is a structured refusal that writes nothing", () => {
    const LIMIT = "tests/join-limit.test.ts";
    const root = tree({ [A]: BODY, [LIMIT]: SEVEN_VALUED_JOIN });
    const before = snapshotTree(root);
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toHaveLength(1);
    expect(result.report.refusals[0]?.from).toBe(LIMIT);
    expect(result.report.refusals[0]?.code).toBe("unresolved-reference");
    expect(result.report.refusals[0]?.detail).toContain(`${LIMIT}:`);
    expect(result.report.refusals[0]?.detail).toContain("64");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a join past the run limit in another plan is a structured refusal too", () => {
    const LIMIT = "tests/join-limit.test.ts";
    const root = tree({ [A]: BODY, [LIMIT]: SEVEN_VALUED_JOIN });
    const before = snapshotTree(root);
    const missing: DirectPlan = {
      moves: [{ from: "src/core/old/missing.ts", to: "src/core/new/missing.ts" }],
      resources: [],
      located: [],
      manual: [],
    };
    const result = runDirect(root, missing, ["--other", planFile(plan(false))]);
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toContainEqual(
      expect.objectContaining({ from: LIMIT, code: "unresolved-reference" }),
    );
    expect(snapshotTree(root)).toEqual(before);
  });
});

describe("verify reports a stale relative form until it is rewritten", () => {
  test.each(FORMS)("%s", (_, old, fresh) => {
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [PROBE]: old,
    });
    const value = plan(true);
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual(
      expect.objectContaining({ from: PROBE, code: "stale" }),
    );
    expect(stale.exitCode).toBe(1);
    writeTreeFile(root, PROBE, fresh);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });

  test("an array joined with an empty separator beside a moved index", () => {
    const INDEX = "src/core/old/index.ts";
    const CARDS = "src/core/old/cards.ts";
    const root = repo({
      [INDEX]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [CARDS]: `export const text = ["a", "b"].join("");\n`,
      [PROBE]: `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "index.ts");\n`,
    });
    const value: DirectPlan = {
      moves: [{ from: INDEX, to: "src/core/new/index.ts" }],
      resources: [],
      located: [],
      manual: [{ file: PROBE, reason: "names the moved path relative to src" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals.map((entry) => entry.from)).toEqual([PROBE]);
    expect(stale.report.refusals[0]?.code).toBe("stale");
    expect(stale.exitCode).toBe(1);
  });

  test("a join that climbs from a non-literal base with a parent segment", () => {
    const SUB = "src/core/old/sub/p.ts";
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SUB]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "..", "a.ts");\n`,
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: SUB, reason: "names the moved path through a parent segment" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: SUB,
      code: "stale",
      detail: `${SUB} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });

  test("a join from the directory of a file outside src is no stale name", () => {
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [PROBE]: FILE_DIRECTORY_FORMS[0]![1],
    });
    const file = planFile(plan(false));
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });

  test("a join after the file directory held in a let is a stale name", () => {
    const NEAR = "src/core/old/probe.ts";
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [NEAR]: `import { join } from "node:path";\nlet HERE = import.meta.dir;\nexport const p = join(HERE, "a.ts");\nexport const reset = (): void => {\n  HERE = "";\n};\n`,
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: NEAR, reason: "names the moved file through a directory name" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: NEAR,
      code: "stale",
      detail: `${NEAR} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });

  const [parameterLabel, parameterForm] = UNCERTAIN_DIRNAME_FORMS[0]!;
  const [posixLabel, posixForm] = UNCERTAIN_DIRNAME_FORMS[1]!;
  test.each([
    ["src/core/old/probe.ts", parameterLabel, parameterForm, SIBLING_TAIL],
    ["scripts/probe.ts", posixLabel, posixForm, ROOT_TAIL],
  ] as const)("a join from %s after %s is a stale name", (near, _, form, tail) => {
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [near]: form(tail),
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: near, reason: "names the moved file through a directory name" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: near,
      code: "stale",
      detail: `${near} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });

  test("a directory reached through a parent segment is no stale name", () => {
    const SUB = "src/core/old/sub/p.ts";
    const beside: DirectPlan = {
      moves: [
        { from: "src/core/old/doctor.ts", to: "src/core/new/doctor.ts" },
        { from: "src/core/old/doctor/x.ts", to: "src/core/new/doctor/x.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      "src/core/old/doctor.ts": BODY,
      "src/core/old/doctor/x.ts": BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SUB]: `import { join } from "node:path";\nexport const d = join(import.meta.dir, "..", "doctor");\n`,
    });
    const file = planFile(beside);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });

  test("a join that climbs from an unknown base with a parent segment is stale", () => {
    const SCRIPT = "scripts/tools/probe.ts";
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SCRIPT]: `import { join, resolve } from "node:path";\nconst BASE = resolve(import.meta.dir, "..");\nexport const p = join(BASE, "..", "src", "core", "old", "a.ts");\n`,
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: SCRIPT, reason: "names the moved path through a parent segment" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: SCRIPT,
      code: "stale",
      detail: `${SCRIPT} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });

  test("a free relative literal naming a directory is no stale name beside its moved file", () => {
    const SUB = "src/core/old/sub/p.ts";
    const beside: DirectPlan = {
      moves: [
        { from: "src/core/old/doctor.ts", to: "src/core/new/doctor.ts" },
        { from: "src/core/old/doctor/x.ts", to: "src/core/new/doctor/x.ts" },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = repo({
      "src/core/old/doctor.ts": BODY,
      "src/core/old/doctor/x.ts": BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SUB]: `export const d = "../doctor";\n`,
    });
    const file = planFile(beside);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const clean = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(clean.report.refusals).toEqual([]);
    expect(clean.exitCode).toBe(0);
  });

  test("a join literal and its assembled target report one stale finding", () => {
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [PROBE]: `import { join } from "node:path";\nexport const p = join(import.meta.dir, "../../../src/core/old/a.ts");\n`,
    });
    const file = planFile(plan(true));
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    const findings = stale.report.refusals.filter(
      (refusal) => refusal.from === PROBE && refusal.code === "stale",
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.detail).toContain("../../../src/core/old/a.ts");
    expect(stale.exitCode).toBe(1);
  });

  test("a join after dirname of a shadowed __filename is stale until rewritten", () => {
    const SCRIPT = "scripts/probe.ts";
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SCRIPT]: `import { dirname, join, resolve } from "node:path";\nexport function probe(__filename = resolve(import.meta.dir, "..")): string {\n  return join(dirname(__filename), "src", "core", "old", "a.ts");\n}\n`,
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: SCRIPT, reason: "names the moved path through a local __filename" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: SCRIPT,
      code: "stale",
      detail: `${SCRIPT} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });

  test("a join after a local dirname function is stale until rewritten", () => {
    const SCRIPT = "scripts/probe.ts";
    const root = repo({
      [A]: BODY,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      [SCRIPT]: `import { join, resolve } from "node:path";\nconst ROOT = resolve(import.meta.dir, "..");\nfunction dirname(p: string): string {\n  return p.length > 0 ? ROOT : p;\n}\nconst base = dirname(__filename);\nexport const p = join(base, "src", "core", "old", "a.ts");\n`,
    });
    const value: DirectPlan = {
      ...plan(false),
      manual: [{ file: SCRIPT, reason: "names the moved path through a local dirname" }],
    };
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.exitCode).toBe(0);
    const stale = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(stale.report.refusals).toContainEqual({
      from: SCRIPT,
      code: "stale",
      detail: `${SCRIPT} still names ${A}`,
    });
    expect(stale.exitCode).toBe(1);
  });
});

describe("direct refuses a moved path that a literal holds with more than the path", () => {
  const RELATIVE = "../../../src/core/old/a.ts";
  const TS_EXTENSION = ".ts";
  const SOURCE_ROOT =
    'import { join, resolve } from "node:path";\nconst SRC = resolve(import.meta.dir, "..", "..", "..", "src");\n';

  /** What may stand after a path of a literal and leaves it whole, as in a reference file. */
  const AFTER: ReadonlyArray<readonly [string, string]> = [
    ["", ""],
    [" and a name after #", "#fn"],
    [" and a line after :", ":12"],
    [" and a query after ?", "?raw"],
    [" and more text after a space", " holds the value"],
  ];

  /** What may stand before a path of a literal and leaves it whole, as in a reference file. */
  const BEFORE: ReadonlyArray<readonly [string, string]> = [
    ["", ""],
    [" after other text", "see "],
    [" after ./", "./"],
  ];

  /** The moved path from the root in a literal, before and after the move. */
  const ROOT_LITERALS: ReadonlyArray<readonly [string, string, string]> = BEFORE.flatMap(
    ([beforeLabel, before]) =>
      AFTER.map(([afterLabel, after]): readonly [string, string, string] => [
        `the path from the root${beforeLabel}${afterLabel}`,
        literalFile(`${before}${A}${after}`),
        literalFile(`${before}${A_NEW}${after}`),
      ]),
  );

  /** A literal no rewrite reads, in each spelling the refusal reads. */
  const LITERALS: ReadonlyArray<readonly [string, string]> = [
    ...BEFORE.flatMap(([beforeLabel, before]) =>
      AFTER.map(([afterLabel, after]): readonly [string, string] => [
        `the path relative to src${beforeLabel}${afterLabel}`,
        literalFile(`${before}core/old/a.ts${after}`),
      ]),
    ),
    ...AFTER.map(([afterLabel, after]): readonly [string, string] => [
      `the path relative to the file${afterLabel}`,
      literalFile(`${RELATIVE}${after}`),
    ]),
  ];

  /** A join that names the moved path, in each form the refusal reads. */
  const JOINS: ReadonlyArray<readonly [string, (tail: string) => string]> = [
    [
      "a join from the src root",
      (tail) => `${SOURCE_ROOT}export const p = join(SRC, "core", "old", "a.ts${tail}");\n`,
    ],
    [
      "a posix.join relative to src",
      (tail) =>
        `import { posix } from "node:path";\nexport const p = posix.join("core", "old", "a.ts${tail}");\n`,
    ],
    [
      "a join from the file directory",
      (tail) =>
        `import { join } from "node:path";\nexport const p = join(import.meta.dir, "${RELATIVE}${tail}");\n`,
    ],
  ];

  /** The text of a join for each spelling that may follow the path in its last segment. */
  const JOINED: ReadonlyArray<readonly [string, string]> = JOINS.flatMap(([label, form]) =>
    AFTER.map(([afterLabel, after]): readonly [string, string] => [
      `${label}${afterLabel}`,
      form(after),
    ]),
  );

  test.each([...LITERALS, ...JOINED])(
    "a literal with %s is refused without a manual entry",
    (_, text) => {
      const root = tree({ [A]: BODY, [PROBE]: text });
      const before = snapshotTree(root);
      const result = runDirect(root, plan(false));
      expect(result.exitCode).toBe(1);
      expect(result.report.refusals.map((entry) => entry.code)).toContain("unresolved-reference");
      expect(result.report.refusals[0]?.detail).toContain(PROBE);
      expect(snapshotTree(root)).toEqual(before);
    },
  );

  test.each([...LITERALS, ...JOINED])(
    "a literal with %s lets the run pass with a manual entry",
    (_, text) => {
      const root = tree({ [A]: BODY, [PROBE]: text });
      const result = runDirect(root, plan(true));
      expect(result.report.refusals).toEqual([]);
      expect(result.exitCode).toBe(0);
      expect(readTree(root, PROBE)).toBe(text);
    },
  );

  test.each(ROOT_LITERALS)(
    "a literal with %s is rewritten as in a reference file",
    (_, old, fresh) => {
      const root = tree({ [A]: BODY, [PROBE]: old });
      const result = runDirect(root, plan(false));
      expect(result.report.refusals).toEqual([]);
      expect(result.exitCode).toBe(0);
      expect(readTree(root, PROBE)).toBe(fresh);
    },
  );

  /** A literal that only looks like the path: the path is not whole in it. */
  const LOOK_ALIKES: ReadonlyArray<readonly [string, string]> = [
    ["a letter before the path relative to src", literalFile("xcore/old/a.ts")],
    ["a hyphen before the path relative to src", literalFile("-core/old/a.ts")],
    ["another extension after the path relative to src", literalFile("core/old/a.ts.bak")],
    ["a hyphen and a name after the path relative to src", literalFile("core/old/a.ts-x")],
    ["a directory below the path relative to src", literalFile("core/old/a.ts/other")],
    ["a longer name that starts with the path relative to src", literalFile("core/old/a.tsx")],
    ["a parent segment above the path relative to src", literalFile("old/../core/old/a.ts")],
    ["another extension after the path relative to the file", literalFile(`${RELATIVE}.bak`)],
    ["a directory below the path relative to the file", literalFile(`${RELATIVE}/other`)],
    ["a longer name that starts with the path relative to the file", literalFile(`${RELATIVE}x`)],
    [
      "the path relative to the file without its extension and more text",
      literalFile(`${RELATIVE.slice(0, -TS_EXTENSION.length)} holds the value`),
    ],
    ["a letter before the path from the root", literalFile(`x${A}`)],
    ["a hyphen and a name after the path from the root", literalFile(`${A}-x`)],
  ];

  test.each(LOOK_ALIKES)("a literal with %s is no reference", (_, text) => {
    const root = tree({ [A]: BODY, [PROBE]: text });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, PROBE)).toBe(text);
  });

  test("a complete destination relative to src is no unresolved reference", () => {
    const COPY = `${A} copy.ts`;
    const value: DirectPlan = {
      moves: [{ from: A, to: COPY }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({ [A]: BODY, [PROBE]: literalFile(COPY.slice("src/".length)) });
    const file = planFile(value);
    const result = relocate(["direct", "--plan", file, "--root", root], root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a complete destination in a reference file stays as written", () => {
    const COPY = `${A} copy.ts`;
    const GUIDE = "docs/guide.md";
    const value: DirectPlan = {
      moves: [{ from: A, to: COPY }],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({
      [A]: BODY,
      [GUIDE]: `Read ${COPY} and ${A}.\n`,
    });
    const file = planFile(value);
    const result = relocate(["direct", "--plan", file, "--root", root], root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, GUIDE)).toBe(`Read ${COPY} and ${COPY}.\n`);
  });
});

describe("a relative specifier of a sibling that spells the tail of a moved path", () => {
  const OWNERS = "src/cli/fixture-registrations/owners.ts";
  const SIBLING = "src/cli/fixture-registrations/core/old/a.ts";
  const SIBLING_NEW = "src/cli/fixture-registrations/core/new/a.ts";
  const LONE = "src/cli/lone/probe.ts";
  const SIBLING_IMPORT = `import { x } from "./core/old/a.ts";\nexport const y = x;\n`;
  const MOVED_IMPORT = `import { x as z } from "../../core/old/a.ts";\nexport const w = z;\n`;

  test("an import of the sibling is neither refused nor rewritten", () => {
    const root = tree({ [A]: BODY, [SIBLING]: BODY, [OWNERS]: SIBLING_IMPORT });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, OWNERS)).toBe(SIBLING_IMPORT);
    expect(readTree(root, SIBLING)).toBe(BODY);
  });

  test("verify finds no stale name in the import of the sibling", () => {
    const root = repo({
      [A]: BODY,
      [SIBLING]: BODY,
      [OWNERS]: SIBLING_IMPORT,
      "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
    });
    const file = planFile(plan(false));
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.report.refusals).toEqual([]);
    expect(directResult.exitCode).toBe(0);
    const verified = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(verified.report.refusals).toEqual([]);
    expect(verified.exitCode).toBe(0);
  });

  /** A load of the sibling through each alternate loading form of rule L1. */
  const SIBLING_LOADS: ReadonlyArray<readonly [string, string]> = [
    ["require", `export const y = require("./core/old/a.ts");\n`],
    ["module.require", `export const y = module.require("./core/old/a.ts");\n`],
    ["import.meta.require", `export const y = import.meta.require("./core/old/a.ts");\n`],
    [
      "a function createRequire returns",
      `import { createRequire } from "node:module";\nexport const y = createRequire(import.meta.url)("./core/old/a.ts");\n`,
    ],
    [
      "createRequire over fileURLToPath",
      `import { createRequire } from "node:module";\nimport { fileURLToPath } from "node:url";\nexport const y = createRequire(fileURLToPath(import.meta.url))("./core/old/a.ts");\n`,
    ],
    [
      "createRequire over pathToFileURL",
      `import { createRequire } from "node:module";\nimport { pathToFileURL } from "node:url";\nexport const y = createRequire(pathToFileURL(__filename))("./core/old/a.ts");\n`,
    ],
    [
      "createRequire over a URL of the file location",
      `import { createRequire } from "node:module";\nexport const y = createRequire(new URL(import.meta.url))("./core/old/a.ts");\n`,
    ],
  ];

  test.each(SIBLING_LOADS)(
    "a load of the sibling through %s passes direct and verify unchanged",
    (_, text) => {
      const root = repo({
        [A]: BODY,
        [SIBLING]: BODY,
        [OWNERS]: text,
        "docs/module-catalogue.json": `${JSON.stringify({ modules: [] })}\n`,
      });
      const file = planFile(plan(false));
      const directResult = relocate(["direct", "--plan", file, "--root", root], root);
      expect(directResult.report.refusals).toEqual([]);
      expect(directResult.exitCode).toBe(0);
      expect(readTree(root, OWNERS)).toBe(text);
      const verified = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
      expect(verified.report.refusals).toEqual([]);
      expect(verified.exitCode).toBe(0);
    },
  );

  test("a createRequire base other than the importing file does not suppress the moved path", () => {
    const text = `import { createRequire } from "node:module";\nexport const y = createRequire(new URL("../../entry.ts", import.meta.url))("./core/old/a.ts");\n`;
    const root = tree({ [A]: BODY, [SIBLING]: BODY, [OWNERS]: text });
    const before = snapshotTree(root);
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: OWNERS,
        code: "unresolved-reference",
        detail: `${OWNERS} names ${A} relative to src/ and is not listed as manual`,
      },
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });

  /** A genuine name of the moved path relative to src, beside the sibling import or apart from it. */
  const GENUINE: ReadonlyArray<readonly [string, string, string]> = [
    [
      "a longer literal beside the sibling import",
      OWNERS,
      `${SIBLING_IMPORT}export const p = "see core/old/a.ts#fn";\n`,
    ],
    [
      "a literal after ./ that is no import specifier, beside the sibling import",
      OWNERS,
      `${SIBLING_IMPORT}export const p = "./core/old/a.ts";\n`,
    ],
    ["a literal after ./ in a directory without the sibling", LONE, literalFile("./core/old/a.ts")],
    [
      "a longer literal after ./ in a directory without the sibling",
      LONE,
      literalFile("see ./core/old/a.ts:12"),
    ],
  ];

  test.each(GENUINE)("%s is still refused without a manual entry", (_, path, text) => {
    const root = tree({ [A]: BODY, [SIBLING]: BODY, [OWNERS]: SIBLING_IMPORT, [path]: text });
    const before = snapshotTree(root);
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: path,
        code: "unresolved-reference",
        detail: `${path} names ${A} relative to src/ and is not listed as manual`,
      },
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("an import of the moved file beside the sibling import is rewritten", () => {
    const text = `${SIBLING_IMPORT}${MOVED_IMPORT}`;
    const root = tree({ [A]: BODY, [SIBLING]: BODY, [OWNERS]: text });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, OWNERS)).toBe(
      `${SIBLING_IMPORT}${MOVED_IMPORT.replace("core/old/a.ts", "core/new/a.ts")}`,
    );
  });

  test("the same relative specifier is rewritten when the sibling moves too", () => {
    const value: DirectPlan = {
      moves: [
        { from: SIBLING, to: SIBLING_NEW },
        { from: A, to: A_NEW },
      ],
      resources: [],
      located: [],
      manual: [],
    };
    const root = tree({ [A]: BODY, [SIBLING]: BODY, [OWNERS]: SIBLING_IMPORT });
    const result = runDirect(root, value);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, OWNERS)).toBe(
      SIBLING_IMPORT.replace("./core/old/a.ts", "./core/new/a.ts"),
    );
    expect(readTree(root, SIBLING_NEW)).toBe(BODY);
  });
});

/** The plan with `file` listed as edited by hand. */
const manualPlan = (file: string): DirectPlan => ({
  ...plan(false),
  manual: [{ file, reason: "names the vacated directory, edited by hand" }],
});

describe("a reference file that names a directory the move empties", () => {
  const VACATED = "src/core/old";
  const AREA = "docs/area.json";
  const GUIDE = "docs/guide.md";
  const STAYING = "src/core/old/b.ts";
  const CATALOGUE = "docs/module-catalogue.json";
  const EMPTY_CATALOGUE = `${JSON.stringify({ modules: [] })}\n`;

  /** A reference file that names the directory, in each spelling a reference file uses. */
  const ESCAPED_VACATED = VACATED.replaceAll("/", "\\/");
  const NAMING: ReadonlyArray<readonly [string, string, string]> = [
    ["a JSON string", AREA, `${JSON.stringify({ code: [VACATED] })}\n`],
    ["a JSON string with a trailing slash", AREA, `${JSON.stringify({ code: [`${VACATED}/`] })}\n`],
    ["a JSON string with escaped separators", AREA, `{"code":["${ESCAPED_VACATED}"]}\n`],
    ["a JSON comment", AREA, `// see ${VACATED}\n{"code":[]}\n`],
    ["a JSON comment with no space", AREA, `//${VACATED}\n{"code":[]}\n`],
    ["a JSON block comment with no space", AREA, `/*${VACATED}*/{"code":[]}\n`],
    ["a JSON5 unquoted value", AREA, `{code: ${VACATED}}\n`],
    ["a JSON file after a stray backtick", AREA, "` stray\n" + `{"code":["${VACATED}"]}\n`],
    ["a JSON comment after a stray backtick", AREA, "` stray\n//" + `${VACATED}\n`],
    [
      "an escaped JSON string after a stray backtick",
      AREA,
      `\` stray\n{"code":["${ESCAPED_VACATED}"]}\n`,
    ],
    ["a Markdown sentence", GUIDE, `The code lives in ${VACATED} for now.\n`],
    ["a Markdown path after ./", GUIDE, `Read ./${VACATED}/ first.\n`],
  ];

  test.each(NAMING)("%s is refused without a manual entry", (_, path, text) => {
    const root = tree({ [A]: BODY, [path]: text });
    const before = snapshotTree(root);
    const result = runDirect(root, plan(false));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: path,
        code: "unresolved-reference",
        detail: `${path} names the vacated directory ${VACATED} and is not listed as manual`,
      },
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test.each(NAMING)("%s lets the run pass with a manual entry", (_, path, text) => {
    const root = tree({ [A]: BODY, [path]: text });
    const result = runDirect(root, manualPlan(path));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, path)).toBe(text);
    expect(result.report.removedDirectories).toEqual([VACATED]);
  });

  test.each(NAMING)("%s is no reference while the directory keeps a file", (_, path, text) => {
    const root = tree({ [A]: BODY, [STAYING]: BODY, [path]: text });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, path)).toBe(text);
    expect(result.report.removedDirectories).toEqual([]);
  });

  /** Text that only looks like the directory: a longer name, another suffix, or a path below it. */
  const LOOK_ALIKES: ReadonlyArray<readonly [string, string]> = [
    ["a path below it", `${JSON.stringify({ code: [`${VACATED}/notes.md`] })}\n`],
    ["a path below it with an escaped separator", `{"code":["${VACATED}\\u002fnotes.md"]}\n`],
    [
      "a path below it with an escaped separator after a stray backtick",
      `\` stray\n{"code":["${VACATED}\\u002fnotes.md"]}\n`,
    ],
    ["a longer directory name", `${JSON.stringify({ code: [`${VACATED}er`] })}\n`],
    ["a hyphen and a name after it", `${JSON.stringify({ code: [`${VACATED}-x`] })}\n`],
    ["another extension after it", `${JSON.stringify({ code: [`${VACATED}.bak`] })}\n`],
  ];

  test.each(LOOK_ALIKES)("%s is no reference", (_, text) => {
    const root = tree({ [A]: BODY, [AREA]: text });
    const result = runDirect(root, plan(false));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, AREA)).toBe(text);
  });

  test("verify reports an unchanged reference file that names the vacated directory", () => {
    const text = `${JSON.stringify({ code: [VACATED] })}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const withManual = planFile(manualPlan(AREA));
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    const plain = planFile(plan(false));
    const result = relocate(["verify", "--plan", plain, "--base", "HEAD", "--root", root], root);
    expect(result.report.refusals).toEqual([
      {
        from: AREA,
        code: "reference",
        detail: `${AREA} still names the vacated directory ${VACATED}`,
      },
    ]);
    expect(result.exitCode).toBe(1);
    const listed = relocate(
      ["verify", "--plan", withManual, "--base", "HEAD", "--root", root],
      root,
    );
    expect(listed.report.refusals).toEqual([]);
    expect(listed.exitCode).toBe(0);
  });

  test("verify reports a rewritten reference file that still names the vacated directory", () => {
    const text = `${JSON.stringify({ code: [`${VACATED}/`, A] })}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const withManual = planFile(manualPlan(AREA));
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    expect(readTree(root, AREA)).toBe(`${JSON.stringify({ code: [`${VACATED}/`, A_NEW] })}\n`);
    const plain = planFile(plan(false));
    const result = relocate(["verify", "--plan", plain, "--base", "HEAD", "--root", root], root);
    expect(result.report.refusals).toEqual([
      {
        from: AREA,
        code: "reference",
        detail: `${AREA} still names the vacated directory ${VACATED}`,
      },
    ]);
    expect(result.exitCode).toBe(1);
  });

  test("verify passes a reference file once it names the new directory", () => {
    const text = `${JSON.stringify({ code: [VACATED] })}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const withManual = planFile(manualPlan(AREA));
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    writeTreeFile(root, AREA, `${JSON.stringify({ code: ["src/core/new"] })}\n`);
    const result = relocate(
      ["verify", "--plan", withManual, "--base", "HEAD", "--root", root],
      root,
    );
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("verify passes a code file that names the vacated directory, as direct does with a prefix line", () => {
    const walker = "tests/walk.test.ts";
    const text = `export const dir = "${VACATED}";\n`;
    const root = repo({ [A]: BODY, [walker]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const file = planFile(plan(false));
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.report.refusals).toEqual([]);
    expect(directResult.exitCode).toBe(0);
    expect(directResult.report.prefixes).toContain(`${walker} ${VACATED}`);
    const verified = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(verified.report.refusals).toEqual([]);
    expect(verified.exitCode).toBe(0);
  });

  test("verify passes a reference file whose directory keeps a file", () => {
    const text = `${JSON.stringify({ code: [VACATED] })}\n`;
    const root = repo({
      [A]: BODY,
      [STAYING]: BODY,
      [AREA]: text,
      [CATALOGUE]: EMPTY_CATALOGUE,
    });
    const plain = planFile(plan(false));
    expect(relocate(["direct", "--plan", plain, "--root", root], root).exitCode).toBe(0);
    const result = relocate(["verify", "--plan", plain, "--base", "HEAD", "--root", root], root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("verify treats a surviving empty directory as vacated", () => {
    const text = `${JSON.stringify({ code: [VACATED] })}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const withManual = planFile(manualPlan(AREA));
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    mkdirSync(join(root, ...VACATED.split("/")), { recursive: true });
    const result = relocate(
      ["verify", "--plan", planFile(plan(false)), "--base", "HEAD", "--root", root],
      root,
    );
    expect(result.report.refusals).toEqual([
      {
        from: AREA,
        code: "reference",
        detail: `${AREA} still names the vacated directory ${VACATED}`,
      },
    ]);
    expect(result.report.classes?.find((entry) => entry.name === "reference")?.count).toBe(1);
    expect(result.exitCode).toBe(1);
  });

  test("verify treats a surviving hierarchy of vacated subdirectories as vacated", () => {
    const DEEP = "src/core/old/nested/a.ts";
    const text = `${JSON.stringify({ code: [VACATED] })}\n`;
    const root = repo({ [DEEP]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const deepPlan: DirectPlan = {
      ...plan(false),
      moves: [{ from: DEEP, to: A_NEW }],
    };
    const withManual = planFile({ ...deepPlan, manual: manualPlan(AREA).manual });
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    mkdirSync(join(root, ...VACATED.split("/"), "nested"), { recursive: true });
    const result = relocate(
      ["verify", "--plan", planFile(deepPlan), "--base", "HEAD", "--root", root],
      root,
    );
    expect(result.report.refusals).toEqual([
      {
        from: AREA,
        code: "reference",
        detail: `${AREA} still names the vacated directory ${VACATED}`,
      },
    ]);
    expect(result.exitCode).toBe(1);
  });

  test("verify keeps a directory that holds a subdirectory the plan never vacated", () => {
    const DEEP = "src/core/old/nested/a.ts";
    const text = `${JSON.stringify({ code: [VACATED] })}\n`;
    const root = repo({ [DEEP]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const deepPlan: DirectPlan = {
      ...plan(false),
      moves: [{ from: DEEP, to: A_NEW }],
      manual: manualPlan(AREA).manual,
    };
    expect(relocate(["direct", "--plan", planFile(deepPlan), "--root", root], root).exitCode).toBe(
      0,
    );
    mkdirSync(join(root, ...VACATED.split("/"), "nested"), { recursive: true });
    mkdirSync(join(root, ...VACATED.split("/"), "other"), { recursive: true });
    const plain: DirectPlan = { ...deepPlan, manual: [] };
    const result = relocate(
      ["verify", "--plan", planFile(plain), "--base", "HEAD", "--root", root],
      root,
    );
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });

  test("a moved resource listed as manual by its old path lets the run pass", () => {
    const resource = "src/core/old/data.txt";
    const movedResource = "src/core/new/data.txt";
    const text = `See ${VACATED}.\n`;
    const edited = `See src/core/new.\n`;
    const value: DirectPlan = {
      ...plan(false),
      resources: [{ from: resource, to: movedResource }],
      manual: [{ file: resource, reason: "names the vacated directory" }],
    };
    const root = repo({ [A]: BODY, [resource]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const file = planFile(value);
    const directResult = relocate(["direct", "--plan", file, "--root", root], root);
    expect(directResult.report.refusals).toEqual([]);
    expect(directResult.exitCode).toBe(0);
    expect(readTree(root, movedResource)).toBe(text);
    writeTreeFile(root, movedResource, edited);
    const verified = relocate(["verify", "--plan", file, "--base", "HEAD", "--root", root], root);
    expect(verified.report.refusals).toEqual([]);
    expect(verified.exitCode).toBe(0);
    expect(verified.report.classes?.find((entry) => entry.name === "manual")?.count).toBe(1);
    expect(verified.report.manualDiffs?.join("\n") ?? "").toContain(movedResource);
  });

  test("verify reports an escaped JSON directory reference", () => {
    const text = `{"code":["${ESCAPED_VACATED}"]}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const withManual = planFile(manualPlan(AREA));
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    const result = relocate(
      ["verify", "--plan", planFile(plan(false)), "--base", "HEAD", "--root", root],
      root,
    );
    expect(result.report.refusals).toEqual([
      {
        from: AREA,
        code: "reference",
        detail: `${AREA} still names the vacated directory ${VACATED}`,
      },
    ]);
    expect(result.exitCode).toBe(1);
  });

  test("verify reports a vacated directory named only in a JSON comment", () => {
    const text = `//${VACATED}\n{"code":[]}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const withManual = planFile(manualPlan(AREA));
    expect(relocate(["direct", "--plan", withManual, "--root", root], root).exitCode).toBe(0);
    const result = relocate(
      ["verify", "--plan", planFile(plan(false)), "--base", "HEAD", "--root", root],
      root,
    );
    expect(result.report.refusals).toEqual([
      {
        from: AREA,
        code: "reference",
        detail: `${AREA} still names the vacated directory ${VACATED}`,
      },
    ]);
    expect(result.exitCode).toBe(1);
  });

  test("verify passes a JSON path below the vacated directory with an escaped separator", () => {
    const text = `{"code":["${VACATED}\\u002fnotes.md"]}\n`;
    const root = repo({ [A]: BODY, [AREA]: text, [CATALOGUE]: EMPTY_CATALOGUE });
    const plain = planFile(plan(false));
    expect(relocate(["direct", "--plan", plain, "--root", root], root).exitCode).toBe(0);
    const result = relocate(["verify", "--plan", plain, "--base", "HEAD", "--root", root], root);
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});

describe("whole-path spans", () => {
  test("the end-position scan stays inside the longest path", () => {
    const text = " ".repeat(50_000);
    const spans = wholePathSpans(text, 1);
    expect(spans).toHaveLength(50_000);
  }, 1000);

  test("a destination enclosing an old path is found without rescanning earlier spans", () => {
    const old = A.slice("src/".length);
    const complete = `${old} copy.ts`;
    const text = `${complete} `.repeat(40_000);
    const spans = namedWholePathSpans(text, complete.length, new Set([old]), new Set([complete]));
    expect(spans).toEqual([]);
  }, 1500);
});

describe("the finder of many whole paths", () => {
  const PATHS = [
    "src/core/old/a.ts",
    "core/old/a.ts",
    "src/core/old/a",
    "src/core/old",
    ".env/a.ts",
    "src/core/old/a b.ts",
    "src/core/old/a$b.ts",
  ];
  /** What stands around a path: the ends of a text, each character class and each joined form. */
  const BEFORE = ["", " ", "./", "../", "x./", "/", "-", "`", "\n", "(", ".", " ./", "é"];
  const AFTER = [
    "",
    " ",
    ".",
    "..",
    "./",
    ".md",
    "/",
    "\\/",
    "\\",
    "-",
    "`",
    "\n",
    ")",
    ". Next",
    "é",
  ];

  test("answers for each path what the pattern of that path answers", () => {
    const find = wholePathFinder(PATHS);
    let named = 0;
    const differing: string[] = [];
    for (const path of PATHS) {
      for (const before of BEFORE) {
        for (const after of AFTER) {
          for (const text of [`${before}${path}${after}`, `${path} ${before}${path}${after}x`]) {
            const expected = PATHS.filter((entry) => namesWholePath(text, entry));
            named += expected.length;
            const found = find(text);
            if (PATHS.filter((entry) => found.has(entry)).join() !== expected.join()) {
              differing.push(text);
            }
          }
        }
      }
    }
    expect(differing).toEqual([]);
    expect(named).toBeGreaterThan(PATHS.length * AFTER.length);
  });

  test("finds nothing when no path is asked for", () => {
    expect([...wholePathFinder([])("src/core/old/a.ts")]).toEqual([]);
  });
});
