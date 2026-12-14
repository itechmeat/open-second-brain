import { describe, expect, test } from "bun:test";

import type { ModuleLevel } from "../../scripts/boundaries/declared.ts";
import type { ModuleReport } from "../../scripts/boundaries/report.ts";
import {
  catalogue,
  declaration,
  F,
  FS_ROW,
  SESSIONS_ROW,
  shim,
} from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, run, update } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf } = gateFixtures(tempDirs());

const FS_JSON = "src/core/fs/module.json";
const READ = "src/core/fs/read.ts";
const FS_PAGE = "docs/modules/core/fs.md";
const SESSIONS_PAGE = "docs/modules/core/sessions.md";
const MANIFEST = "package-files.txt";

/** The text of a contract page of `name`, with `exceptions` under `## Exceptions` when given. */
function page(name: string, exceptions: ReadonlyArray<string> | null = null): string {
  const lines = [`# Module \`${name}\``, "", "## State", "", "The module owns no state."];
  if (exceptions !== null) lines.push("", "## Exceptions", "", ...exceptions);
  return `${lines.join("\n")}\n`;
}

/** The text of a package file list that ships `paths`. */
function manifest(...paths: ReadonlyArray<string>): string {
  return `# Maximum packed size: 1 bytes\n# Maximum unpacked size: 1 bytes\n${paths.join("\n")}\n`;
}

/** F with both contract pages: every condition of G2 holds for `core/fs`. */
const G: Readonly<Record<string, string>> = {
  ...F,
  [FS_PAGE]: page("core/fs"),
  [SESSIONS_PAGE]: page("core/sessions"),
};

/** A tree of `files`, recorded by its first update. */
function recorded(files: Readonly<Record<string, string>>): string {
  const root = treeOf(files);
  expect(update(root).code).toBe(0);
  return root;
}

function reportOf(root: string): ModuleReport {
  const result = run(root, ["--report", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as ModuleReport;
}

/** The level and the unmet conditions of `core/fs` in the report of `files`. */
function fsLevel(files: Readonly<Record<string, string>>) {
  return reportOf(recorded(files)).modules.levels["core/fs"];
}

const GRADUATED: ModuleLevel = { level: "graduated", unmet: {} };

describe("the level of a declared module (rule G2)", () => {
  test("a module that meets the five conditions is graduated", () => {
    const report = reportOf(recorded(G));
    expect(report.modules.levels).toEqual({
      "core/fs": GRADUATED,
      "core/sessions": GRADUATED,
    });
    expect(report.modules.graduated).toBe(2);
    expect(report.modules.invalid).toBe(0);
    expect(report.modules.declared).toBe(2);
  });

  test("condition 1: a file the row plans outside the root", () => {
    const files = {
      ...G,
      "docs/module-catalogue.json": catalogue({ ...FS_ROW, units: ["core/loose"] }, SESSIONS_ROW),
      "src/core/loose/b.ts": `export const b = 2;\n`,
    };
    expect(fsLevel(files)).toEqual({ level: "declared", unmet: { "1": 2 } });
  });

  test("condition 2: an exception", () => {
    const files = {
      ...G,
      [FS_JSON]: declaration("kernel", [], {
        exceptions: [
          {
            imports: "core/flat.ts",
            until: "a module claims this file and the import uses its door",
          },
        ],
      }),
      [READ]: `import { flat } from "../flat.ts";\nexport function read(): number {\n  return flat;\n}\n`,
    };
    expect(fsLevel(files)).toEqual({ level: "declared", unmet: { "2": 1 } });
  });

  test("condition 3: a recorded breach in a file of the module", () => {
    const files = {
      ...G,
      [READ]: `export function read(): number {\n  return Number(process.env.N);\n}\n`,
    };
    expect(fsLevel(files)).toEqual({ level: "declared", unmet: { "3": 1 } });
  });

  test("condition 3: a recorded edge from a top-level hook the package ships", () => {
    const files = {
      ...G,
      "hooks/inner.ts": `import { read } from "../src/core/fs/read.ts";\nexport const hook = read;\n`,
      [MANIFEST]: manifest("hooks/inner.ts"),
    };
    expect(fsLevel(files)).toEqual({ level: "declared", unmet: { "3": 1 } });
  });

  test("condition 3: recorded edges from a test and an unshipped script leave it graduated", () => {
    const files = {
      ...G,
      "tests/inner.test.ts": `import { read } from "../src/core/fs/read.ts";\nexport const t = read;\n`,
      "scripts/inner.ts": `import { read } from "../src/core/fs/read.ts";\nexport const s = read;\n`,
      [MANIFEST]: manifest("bin/o2b.js"),
    };
    expect(fsLevel(files)).toEqual(GRADUATED);
  });

  test("condition 3: an edge from outside src/ with no package file list is an error", () => {
    const root = recorded({
      ...G,
      "hooks/inner.ts": `import { read } from "../src/core/fs/read.ts";\nexport const hook = read;\n`,
    });
    const result = run(root, ["--report", "--json"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.findings).toEqual([`error - ${MANIFEST}: the file cannot be read`]);
  });

  test("condition 4: a shim under the root, and a shim elsewhere that targets the module", () => {
    expect(fsLevel({ ...G, "src/core/fs/old.ts": shim("./read.ts") })).toEqual({
      level: "declared",
      unmet: { "4": 1 },
    });
    expect(fsLevel({ ...G, "src/core/loose/old.ts": shim("../fs/read.ts") })).toEqual({
      level: "declared",
      unmet: { "4": 1 },
    });
  });

  test("condition 5: a missing contract page, and a recorded exception on the page", () => {
    const missing = { ...G };
    delete missing[FS_PAGE];
    expect(fsLevel(missing)).toEqual({ level: "declared", unmet: { "5": 1 } });
    const excepted = {
      ...G,
      [FS_PAGE]: page("core/fs", ["- C1 the shared cache: until a handle holds it"]),
    };
    expect(fsLevel(excepted)).toEqual({ level: "declared", unmet: { "5": 1 } });
    expect(fsLevel({ ...G, [FS_PAGE]: page("core/fs", []) })).toEqual(GRADUATED);
  });

  test("a declaration with a defect of form is invalid and still counts as declared", () => {
    const report = reportOf(recorded({ ...G, [FS_JSON]: "{}\n" }));
    expect(report.modules.levels["core/fs"]).toEqual({ level: "invalid", unmet: {} });
    expect(report.modules.invalid).toBe(1);
    expect(report.modules.declared).toBe(2);
    expect(report.modules.graduated).toBe(1);
  });

  test("the text form names the level and each unmet condition", () => {
    const missing = { ...G };
    delete missing[SESSIONS_PAGE];
    const text = run(recorded(missing), ["--report"]).stdout.split("\n");
    expect(text.filter((line) => line.startsWith("modules."))).toEqual([
      "modules.declared: 2",
      "modules.exceptions: 0",
      "modules.shims: 0",
      "modules.levels.core/fs.level: graduated",
      "modules.levels.core/fs.unmet: -",
      "modules.levels.core/sessions.level: declared",
      "modules.levels.core/sessions.unmet.5: 1",
      "modules.graduated: 1",
      "modules.invalid: 0",
    ]);
  });
});
