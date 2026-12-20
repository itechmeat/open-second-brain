/**
 * The direct relocation (relocation-rules Decision 5) on synthetic
 * trees: both ends moving, every importer root and form, resources
 * with located files, references, re-keyed declarations, every refusal
 * writing nothing, the dry run, the directories a run empties and the
 * second run.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { formatReport, relocate } from "../../scripts/relocate.ts";
import type { DirectPlan, RefusalCode } from "../../scripts/relocation/types.ts";
import { Workspace } from "../../scripts/relocation/workspace.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import {
  readTree,
  relocationFixtures,
  snapshotTree,
  writeTreeFile,
} from "../helpers/relocation-tree.ts";

const { tree, repo, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";
const A = "src/core/old/a.ts";
const A_NEW = "src/core/new/a.ts";

function dplan(
  moves: ReadonlyArray<[string, string]>,
  extra: Partial<DirectPlan> = {},
): DirectPlan {
  return {
    moves: moves.map(([from, to]) => ({ from, to })),
    resources: extra.resources ?? [],
    located: extra.located ?? [],
    manual: extra.manual ?? [],
  };
}

function runDirect(
  root: string,
  plan: DirectPlan | unknown,
  extra: ReadonlyArray<string> = [],
): ReturnType<typeof relocate> {
  const file = typeof plan === "string" ? plan : planFile(plan);
  return relocate(["direct", "--plan", file, "--root", root, ...extra], root);
}

function refused(
  files: Record<string, string>,
  plan: DirectPlan,
  code: RefusalCode,
): ReturnType<typeof relocate> {
  const root = tree(files);
  const before = snapshotTree(root);
  const result = runDirect(root, plan);
  expect(result.exitCode).toBe(1);
  expect(result.report.refusals.map((r) => r.code)).toContain(code);
  expect(snapshotTree(root)).toEqual(before);
  return result;
}

describe("direct moves files and rewrites every importer", () => {
  test("two files that move apart still import each other", () => {
    const root = tree({
      "src/core/one/a.ts": `import { b } from "../two/b.ts";\nexport const a = b;\n`,
      "src/core/two/b.ts": `export const b = 1;\n`,
    });
    const result = runDirect(
      root,
      dplan([
        ["src/core/one/a.ts", "src/core/three/a.ts"],
        ["src/core/two/b.ts", "src/core/four/b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/three/a.ts")).toContain(`from "../four/b.ts"`);
    expect(readTree(root, "src/core/one/a.ts")).toBeNull();
    expect(readTree(root, "src/core/two/b.ts")).toBeNull();
  });

  test("an importer in each root, in every form", () => {
    const root = tree({
      [A]: BODY,
      "src/cli/forms.ts": [
        `import { x } from "../core/old/a.ts";`,
        `import "../core/old/a.ts";`,
        `export { x as y } from "../core/old/a.ts";`,
        `export type { x as t } from "../core/old/a.ts";`,
        `export const load = () => import("../core/old/a.ts");`,
        `export type T = import("../core/old/a.ts").x;`,
        `export const v = x;`,
      ].join("\n"),
      "tests/forms.test.ts": `import type { x } from "../src/core/old/a.ts";\nexport type { x as z } from "../src/core/old/a.ts";\n`,
      "scripts/s.ts": `import { x } from "../src/core/old/a.ts";\nexport const s = x;\n`,
      "hooks/h.ts": `export const load = () => import("../src/core/old/a.ts");\n`,
      "plugins/p.ts": `import { x } from "../src/core/old/a.ts";\nexport const p = x;\n`,
    });
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(0);
    const forms = readTree(root, "src/cli/forms.ts") ?? "";
    expect(forms.match(/\.\.\/core\/new\/a\.ts/g)).toHaveLength(6);
    expect(forms).toContain(`import "../core/new/a.ts";`);
    expect(forms).toContain(`export type { x as t } from "../core/new/a.ts";`);
    expect(forms).toContain(`() => import("../core/new/a.ts")`);
    expect(forms).toContain(`import("../core/new/a.ts").x`);
    expect(readTree(root, "tests/forms.test.ts")).toContain(`from "../src/core/new/a.ts"`);
    expect(readTree(root, "scripts/s.ts")).toContain(`from "../src/core/new/a.ts"`);
    expect(readTree(root, "hooks/h.ts")).toContain(`import("../src/core/new/a.ts")`);
    expect(readTree(root, "plugins/p.ts")).toContain(`from "../src/core/new/a.ts"`);
    expect(readTree(root, A)).toBeNull();
    expect(result.report.followUp.length).toBeGreaterThan(0);
  });

  test("literal require calls keep their place and change their specifier", () => {
    const root = tree({
      [A]: BODY,
      "src/core/old/b.ts": BODY,
      "src/core/old/c.ts": BODY,
      "src/core/old/d.ts": BODY,
      "src/core/old/e.ts": BODY,
      "src/cli/r.ts": [
        `import { createRequire as makeRequire } from "node:module";`,
        `export function load() { return require("../core/old/a.ts"); }`,
        `export function load2() { return module.require("../core/old/b.ts"); }`,
        `export const load3 = () => createRequire(import.meta.url)("../core/old/c.ts");`,
        `export function load4() { return module["require"]("../core/old/d.ts"); }`,
        `export const load5 = () => makeRequire(import.meta.url)("../core/old/e.ts");`,
      ].join("\n"),
    });
    const result = runDirect(
      root,
      dplan([
        [A, A_NEW],
        ["src/core/old/b.ts", "src/core/new/b.ts"],
        ["src/core/old/c.ts", "src/core/new/c.ts"],
        ["src/core/old/d.ts", "src/core/new/d.ts"],
        ["src/core/old/e.ts", "src/core/new/e.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    const text = readTree(root, "src/cli/r.ts") ?? "";
    expect(text).toContain(`require("../core/new/a.ts")`);
    expect(text).toContain(`module.require("../core/new/b.ts")`);
    expect(text).toContain(`createRequire(import.meta.url)("../core/new/c.ts")`);
    expect(text).toContain(`module["require"]("../core/new/d.ts")`);
    expect(text).toContain(`makeRequire(import.meta.url)("../core/new/e.ts")`);
  });

  test("mock.module paths, as a literal and as a constant", () => {
    const root = tree({
      [A]: BODY,
      "src/core/old/b.ts": BODY,
      "tests/m.test.ts": [
        `mock.module("../src/core/old/a.ts", () => ({}));`,
        `const P = "../src/core/old/b.ts";`,
        `mock.module(P, () => ({}));`,
      ].join("\n"),
    });
    const result = runDirect(
      root,
      dplan([
        [A, A_NEW],
        ["src/core/old/b.ts", "src/core/new/b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    const text = readTree(root, "tests/m.test.ts") ?? "";
    expect(text).toContain(`mock.module("../src/core/new/a.ts"`);
    expect(text).toContain(`const P = "../src/core/new/b.ts";`);
  });

  test("an extensionless mock.module path to a moved file", () => {
    const root = tree({
      [A]: BODY,
      "tests/m.test.ts": `mock.module("../src/core/old/a", () => ({}));\n`,
    });
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "tests/m.test.ts")).toContain(`mock.module("../src/core/new/a.ts"`);
  });

  test("an extensionless mock.module path keeps the file it loads when only the index beside it moves", () => {
    const mocked = `mock.module("../src/core/old/a", () => ({}));\n`;
    const index = "src/core/old/a/index.ts";
    const root = tree({ [A]: BODY, [index]: BODY, "tests/m.test.ts": mocked });
    const result = runDirect(root, dplan([[index, "src/core/new/a/index.ts"]]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "tests/m.test.ts")).toBe(mocked);
  });

  test("references in a document, a verification patch and a workflow file", () => {
    const root = tree({
      [A]: BODY,
      "docs/guide.md": `See ${A} for details.\n`,
      "verification/pulse/faults/x.patch": `--- a/${A}\n+++ b/${A}\n@@ -1 +1 @@\n-old\n+new\n`,
      ".github/workflows/ci.yml": `run: bun ${A}\n`,
    });
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "docs/guide.md")).toContain(A_NEW);
    const patch = readTree(root, "verification/pulse/faults/x.patch") ?? "";
    expect(patch).toContain(`--- a/${A_NEW}`);
    expect(patch).toContain(`+++ b/${A_NEW}`);
    const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    expect(workflow).toContain(A_NEW);
  });
});

describe("direct carries resources and refuses by their rules", () => {
  const page = (resource: string): string =>
    `import { resolve, dirname } from "node:path";\nimport { fileURLToPath } from "node:url";\nexport const dir = resolve(dirname(fileURLToPath(import.meta.url)), "${resource}");\n`;

  test("a located bundle moves byte for byte with its file", () => {
    const root = tree({
      "src/core/fixture-pulse/web-page.ts": page("web"),
      "src/core/fixture-pulse/web/shell.html": "<html>shell</html>\n",
      "src/core/fixture-pulse/web/icon.svg": "<svg/>\n",
    });
    const result = runDirect(
      root,
      dplan([["src/core/fixture-pulse/web-page.ts", "src/core/fixture-pages/web-page.ts"]], {
        resources: [
          {
            from: "src/core/fixture-pulse/web/icon.svg",
            to: "src/core/fixture-pages/web/icon.svg",
          },
          {
            from: "src/core/fixture-pulse/web/shell.html",
            to: "src/core/fixture-pages/web/shell.html",
          },
        ],
        located: [
          {
            file: "src/core/fixture-pulse/web-page.ts",
            reads: ["src/core/fixture-pulse/web"],
            adjusts: false,
          },
        ],
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/fixture-pages/web/icon.svg")).toBe("<svg/>\n");
    expect(readTree(root, "src/core/fixture-pages/web/shell.html")).toBe("<html>shell</html>\n");
    expect(readTree(root, "src/core/fixture-pulse/web/icon.svg")).toBeNull();
    expect(result.report.resources).toEqual([
      "src/core/fixture-pulse/web/icon.svg -> src/core/fixture-pages/web/icon.svg",
      "src/core/fixture-pulse/web/shell.html -> src/core/fixture-pages/web/shell.html",
    ]);
  });

  test("a resource that names a moved path keeps its bytes", () => {
    const text = `See ${A}.\n`;
    const root = tree({ [A]: BODY, "docs/old.txt": text });
    const result = runDirect(
      root,
      dplan([[A, A_NEW]], { resources: [{ from: "docs/old.txt", to: "docs/new.txt" }] }),
    );
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "docs/new.txt")).toBe(text);
  });

  test("a resource destination below a regular file is refused", () => {
    refused(
      { [A]: BODY, "src/core/old/data.txt": "payload\n", "src/core/blocked": "file\n" },
      dplan([[A, A_NEW]], {
        resources: [{ from: "src/core/old/data.txt", to: "src/core/blocked/data.txt" }],
      }),
      "inconsistent",
    );
  });

  test("a file that reads its location without a listing is path-sensitive", () => {
    refused(
      {
        "src/core/fixture-pulse/web-page.ts": page("web"),
        "src/core/fixture-pulse/web/shell.html": "x\n",
      },
      dplan([["src/core/fixture-pulse/web-page.ts", "src/core/fixture-pages/web-page.ts"]]),
      "path-sensitive",
    );
  });

  test("a located move that changes the relative path to a staying read is path-sensitive", () => {
    refused(
      {
        "src/core/fixture-pulse/web-page.ts": page("web"),
        "src/core/fixture-pulse/web/shell.html": "x\n",
      },
      dplan([["src/core/fixture-pulse/web-page.ts", "src/core/fixture-pages/web-page.ts"]], {
        located: [
          {
            file: "src/core/fixture-pulse/web-page.ts",
            reads: ["src/core/fixture-pulse/web"],
            adjusts: false,
          },
        ],
      }),
      "path-sensitive",
    );
  });

  test("a listed read that exists neither on disk nor as a resource is resource", () => {
    refused(
      {
        "src/core/fixture-pulse/sub/page.ts": page("../web/missing.svg"),
        "src/core/fixture-pulse/web/shell.html": "x\n",
      },
      dplan([["src/core/fixture-pulse/sub/page.ts", "src/core/fixture-pulse/other/page.ts"]], {
        located: [
          {
            file: "src/core/fixture-pulse/sub/page.ts",
            reads: ["src/core/fixture-pulse/web/missing.svg"],
            adjusts: false,
          },
        ],
      }),
      "resource",
    );
  });
});

describe("direct re-keys declarations", () => {
  test("exceptions follow their files, sorted, with the forms of M1", () => {
    const catalogue = `${JSON.stringify({
      modules: [
        {
          name: "core/beta",
          layer: "domain",
          tier: 1,
          units: ["core/beta"],
          groups: ["core/brain/shared-b.ts"],
          allow: [],
        },
        {
          name: "core/alpha",
          layer: "domain",
          tier: 1,
          units: ["core/alpha"],
          groups: ["core/brain/shared-a.ts"],
          allow: [],
        },
      ],
    })}\n`;
    const declaration = {
      layer: "domain",
      tier: 1,
      allow: [] as string[],
      exceptions: [
        { imports: "core/brain/shared-b.ts", until: "stale b" },
        { imports: "core/brain/shared-a.ts", until: "stale a" },
      ],
    };
    const root = tree({
      "docs/module-catalogue.json": catalogue,
      "src/core/alpha/module.json": `${JSON.stringify(declaration, null, 2)}\n`,
      "src/core/brain/shared-a.ts": BODY,
      "src/core/brain/shared-b.ts": BODY,
      "src/core/alpha/main.ts": `import { x as a } from "../brain/shared-a.ts";\nimport { x as b } from "../brain/shared-b.ts";\nexport const m = [a, b];\n`,
    });
    const result = runDirect(
      root,
      dplan([
        ["src/core/brain/shared-a.ts", "src/core/alpha/shared-a.ts"],
        ["src/core/brain/shared-b.ts", "src/core/beta/shared-b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    const edited = JSON.parse(
      readTree(root, "src/core/alpha/module.json") ?? "{}",
    ) as typeof declaration;
    expect(edited.layer).toBe("domain");
    expect(edited.tier).toBe(1);
    expect(edited.allow).toEqual([]);
    expect(edited.exceptions).toEqual([
      { imports: "core/alpha/shared-a.ts", until: "this file is claimed into this module" },
      {
        imports: "core/beta/shared-b.ts",
        until: "core/beta claims this file and the import uses its door",
      },
    ]);
    expect(result.report.edited.map((entry) => entry.path)).toContain("src/core/alpha/module.json");
  });

  test("other fields stay byte for byte the same", () => {
    const catalogue = `${JSON.stringify({
      modules: [
        {
          name: "core/beta",
          layer: "domain",
          tier: 1,
          units: ["core/beta"],
          groups: ["core/brain/shared-b.ts"],
          allow: [],
        },
        {
          name: "core/alpha",
          layer: "domain",
          tier: 1,
          units: ["core/alpha"],
          groups: ["core/brain/shared-a.ts"],
          allow: [],
        },
      ],
    })}\n`;
    const prefix = `{"layer":"domain",   "tier":1,"allow":["core/beta"],\n "exceptions": `;
    const suffix = `}\n`;
    const declaration =
      prefix +
      `[{"imports": "core/brain/shared-b.ts", "until": "stale b"}, {"imports":"core/brain/shared-a.ts","until":"stale a"}]` +
      suffix;
    const root = tree({
      "docs/module-catalogue.json": catalogue,
      "src/core/alpha/module.json": declaration,
      "src/core/brain/shared-a.ts": BODY,
      "src/core/brain/shared-b.ts": BODY,
      "src/core/alpha/main.ts": `import { x as a } from "../brain/shared-a.ts";\nimport { x as b } from "../brain/shared-b.ts";\nexport const m = [a, b];\n`,
    });
    const result = runDirect(
      root,
      dplan([
        ["src/core/brain/shared-a.ts", "src/core/alpha/shared-a.ts"],
        ["src/core/brain/shared-b.ts", "src/core/beta/shared-b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    const editedText = readTree(root, "src/core/alpha/module.json") ?? "";
    expect(editedText.startsWith(prefix)).toBe(true);
    expect(editedText.endsWith(suffix)).toBe(true);
    const edited = JSON.parse(editedText) as {
      exceptions: Array<{ imports: string; until: string }>;
    };
    expect(edited.exceptions).toEqual([
      { imports: "core/alpha/shared-a.ts", until: "this file is claimed into this module" },
      {
        imports: "core/beta/shared-b.ts",
        until: "core/beta claims this file and the import uses its door",
      },
    ]);
  });

  test("an unscannable declaration naming a moved file is refused", () => {
    const result = refused(
      {
        "src/core/brain/shared-a.ts": BODY,
        "src/core/alpha/main.ts": `import { x } from "../brain/shared-a.ts";\nexport const m = x;\n`,
        "src/core/alpha/module.json": `{"layer":"domain","note":"core/brain/shared-a.ts"\n`,
      },
      dplan([["src/core/brain/shared-a.ts", "src/core/alpha/shared-a.ts"]]),
      "declared",
    );
    expect(result.report.refusals[0]?.detail).toContain("src/core/brain/shared-a.ts");
  });

  test("a declaration without exceptions is scanned and left as it is", () => {
    const declaration = `{"layer":"domain","tier":1,"allow":[]}\n`;
    const root = tree({
      "src/core/brain/shared-a.ts": BODY,
      "src/core/alpha/main.ts": `import { x } from "../brain/shared-a.ts";\nexport const m = x;\n`,
      "src/core/alpha/module.json": declaration,
    });
    const result = runDirect(
      root,
      dplan([["src/core/brain/shared-a.ts", "src/core/alpha/shared-a.ts"]]),
    );
    expect(result.exitCode).toBe(0);
    expect(result.report.notes).toEqual([]);
    expect(readTree(root, "src/core/alpha/module.json")).toBe(declaration);
  });

  test("an unscannable declaration naming no moved file leaves a note", () => {
    const root = tree({
      "src/core/brain/shared-a.ts": BODY,
      "src/core/alpha/main.ts": `import { x } from "../brain/shared-a.ts";\nexport const m = x;\n`,
      "src/core/alpha/module.json": `{"layer":"domain","tier":1\n`,
    });
    const result = runDirect(
      root,
      dplan([["src/core/brain/shared-a.ts", "src/core/alpha/shared-a.ts"]]),
    );
    expect(result.exitCode).toBe(0);
    expect(result.report.notes).toContain("src/core/alpha/module.json cannot be scanned");
    expect(formatReport(result.report).split("\n")).toContain(
      "note src/core/alpha/module.json cannot be scanned",
    );
    expect(readTree(root, "src/core/alpha/shared-a.ts")).toBe(BODY);
    expect(readTree(root, "src/core/alpha/module.json")).toBe(`{"layer":"domain","tier":1\n`);
  });
});

describe("direct refusals write nothing", () => {
  test("declared-destination: a test still imports the file", () => {
    const result = refused(
      {
        [A]: BODY,
        "src/core/alpha/index.ts": BODY,
        "src/core/alpha/module.json": "{}\n",
        "tests/t.test.ts": `import { x } from "../src/core/old/a.ts";\nexport const t = x;\n`,
      },
      dplan([[A, "src/core/alpha/a.ts"]]),
      "declared-destination",
    );
    expect(result.report.refusals[0]?.detail).toContain("tests/t.test.ts");
  });

  test("only the declared module imports the file: the move is accepted", () => {
    const root = tree({
      [A]: BODY,
      "src/core/alpha/index.ts": BODY,
      "src/core/alpha/module.json": "{}\n",
      "src/core/alpha/main.ts": `import { x } from "../old/a.ts";\nexport const m = x;\n`,
    });
    const result = runDirect(root, dplan([[A, "src/core/alpha/a.ts"]]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/alpha/a.ts")).toBe(BODY);
  });

  test("unresolved-reference: an unreadable mock argument not listed as manual", () => {
    refused(
      {
        [A]: BODY,
        "tests/m.test.ts": `import { x } from "../src/core/old/a.ts";\nmock.module(makePath(), () => ({}));\nexport const t = x;\n`,
      },
      dplan([[A, A_NEW]]),
      "unresolved-reference",
    );
  });

  test("unresolved-reference: a mock of a parameter whose moved target sits in a constant", () => {
    refused(
      {
        [A]: BODY,
        "tests/m.test.ts": [
          `const TARGET = "../src/core/old/a";`,
          `function swap(path: string): void {`,
          `  mock.module(path, () => ({}));`,
          `}`,
          `swap(TARGET);`,
        ].join("\n"),
      },
      dplan([[A, A_NEW]]),
      "unresolved-reference",
    );
  });

  test.each([
    ["concatenated", `mock.module("../src/core/old/" + "a.ts", () => ({}));\n`],
    ["completed by a computed name", `mock.module("../src/core/old/" + name(), () => ({}));\n`],
  ])("unresolved-reference: a mock argument %s from a moved file's directory", (_, text) => {
    refused({ [A]: BODY, "tests/m.test.ts": text }, dplan([[A, A_NEW]]), "unresolved-reference");
  });

  test("the same test listed as manual lets the run proceed", () => {
    const root = tree({
      [A]: BODY,
      "tests/m.test.ts": `mock.module(makePath(), () => ({}));\nimport { x } from "../src/core/old/a.ts";\nexport const t = x;\n`,
    });
    const result = runDirect(
      root,
      dplan([[A, A_NEW]], {
        manual: [{ file: "tests/m.test.ts", reason: "the mock path is assembled by hand" }],
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "tests/m.test.ts")).toContain(`from "../src/core/new/a.ts"`);
  });

  test("graph: an importer the graph cannot see leaves a staged-only edge", () => {
    const root = tree({
      [A]: BODY,
      "src/stray.ts": `import { x } from "./core/old/a.ts";\nexport const s = x;\n`,
    });
    const before = snapshotTree(root);
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("graph");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("stale-importer: an importer outside the candidate roots still imports the old path", () => {
    const root = tree({
      [A]: BODY,
      "tools/x.ts": `import { x } from "../src/core/old/a.ts";\nexport const s = x;\n`,
    });
    const before = snapshotTree(root);
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("stale-importer");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("entry: a protected entry file", () => {
    refused(
      { "src/cli/stdout-guard.ts": BODY },
      dplan([["src/cli/stdout-guard.ts", "src/core/new/stdout-guard.ts"]]),
      "entry",
    );
  });

  test("not-source: a move that names no source file", () => {
    refused(
      { "tests/x.test.ts": BODY },
      dplan([["tests/x.test.ts", "src/core/new/x.ts"]]),
      "not-source",
    );
  });

  test("inconsistent: one move applied and one fresh", () => {
    const root = tree({
      "src/core/new/a.ts": BODY,
      "src/core/old/b.ts": BODY,
    });
    const before = snapshotTree(root);
    const result = runDirect(
      root,
      dplan([
        [A, A_NEW],
        ["src/core/old/b.ts", "src/core/new/b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("inconsistent");
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a shim plan given to direct is plan-invalid with exit 2", () => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const result = relocate(
      [
        "direct",
        "--plan",
        planFile({ until: "done", moves: [{ from: A, to: A_NEW }] }),
        "--root",
        root,
      ],
      root,
    );
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("an unsorted direct plan is plan-invalid with exit 2", () => {
    const root = tree({ [A]: BODY, "src/core/old/b.ts": BODY });
    const before = snapshotTree(root);
    const result = runDirect(root, {
      moves: [
        { from: "src/core/old/b.ts", to: "src/core/new/b.ts" },
        { from: A, to: A_NEW },
      ],
      resources: [],
      located: [],
      manual: [],
    });
    expect(result.exitCode).toBe(2);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    expect(snapshotTree(root)).toEqual(before);
  });
});

describe("direct previews and repeats", () => {
  test("a dry run reports the edits and writes nothing", () => {
    const root = tree({
      [A]: BODY,
      "src/cli/u.ts": `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
    });
    const before = snapshotTree(root);
    const result = runDirect(root, dplan([[A, A_NEW]]), ["--dry-run"]);
    expect(result.exitCode).toBe(0);
    expect(result.report.dryRun).toBe(true);
    expect(result.report.created).toEqual([A_NEW]);
    expect(result.report.removed).toEqual([A]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("a second run on the applied plan changes nothing and exits 0", () => {
    const root = tree({
      [A]: BODY,
      "src/cli/u.ts": `import { x } from "../core/old/a.ts";\nexport const u = x;\n`,
    });
    const plan = dplan([[A, A_NEW]]);
    expect(runDirect(root, plan).exitCode).toBe(0);
    const applied = snapshotTree(root);
    const second = runDirect(root, plan);
    expect(second.exitCode).toBe(0);
    expect(second.report.created).toEqual([]);
    expect(second.report.removed).toEqual([]);
    expect(second.report.edited).toEqual([]);
    expect(snapshotTree(root)).toEqual(applied);
  });

  test("a directory the run empties is removed with its emptied parents, and the dry run names them", () => {
    const root = tree({
      "src/core/old/deep/a.ts": BODY,
      "src/core/old/deep/b.ts": BODY,
      "src/core/old/only/c.ts": BODY,
      "src/core/stays/d.ts": BODY,
    });
    const plan = dplan([
      ["src/core/old/deep/a.ts", "src/core/new/deep/a.ts"],
      ["src/core/old/deep/b.ts", "src/core/new/deep/b.ts"],
      ["src/core/old/only/c.ts", "src/core/new/only/c.ts"],
    ]);
    const before = snapshotTree(root);
    const dry = runDirect(root, plan, ["--dry-run"]);
    expect(dry.exitCode).toBe(0);
    expect(dry.report.removedDirectories).toEqual([
      "src/core/old",
      "src/core/old/deep",
      "src/core/old/only",
    ]);
    expect(formatReport(dry.report).split("\n")).toContain("removed directory src/core/old");
    expect(snapshotTree(root)).toEqual(before);
    const applied = runDirect(root, plan);
    expect(applied.exitCode).toBe(0);
    expect(applied.report.removedDirectories).toEqual(dry.report.removedDirectories);
    expect(existsSync(join(root, "src", "core", "old"))).toBe(false);
    expect(existsSync(join(root, "src", "core", "new", "deep", "a.ts"))).toBe(true);
    expect(existsSync(join(root, "src", "core", "stays", "d.ts"))).toBe(true);
    const snapshot = snapshotTree(root);
    expect([...snapshot.keys()].filter((path) => path.endsWith("/")).toSorted()).toEqual([
      "src/",
      "src/core/",
      "src/core/new/",
      "src/core/new/deep/",
      "src/core/new/only/",
      "src/core/stays/",
    ]);
    const second = runDirect(root, plan);
    expect(second.exitCode).toBe(0);
    expect(second.report.removedDirectories).toEqual([]);
    expect(snapshotTree(root)).toEqual(snapshot);
  });

  test("a directory that still holds a file, tracked or not, is kept with its parents", () => {
    const root = repo({
      "src/core/old/deep/a.ts": BODY,
      "src/core/old/kept/notes.txt": "tracked\n",
    });
    writeTreeFile(root, "src/core/old/scratch/scratch.txt", "not tracked\n");
    const plan = dplan([["src/core/old/deep/a.ts", "src/core/new/deep/a.ts"]]);
    const dry = runDirect(root, plan, ["--dry-run"]);
    expect(dry.exitCode).toBe(0);
    expect(dry.report.removedDirectories).toEqual(["src/core/old/deep"]);
    const applied = runDirect(root, plan);
    expect(applied.exitCode).toBe(0);
    expect(existsSync(join(root, "src/core/old/deep"))).toBe(false);
    expect(readTree(root, "src/core/old/kept/notes.txt")).toBe("tracked\n");
    expect(readTree(root, "src/core/old/scratch/scratch.txt")).toBe("not tracked\n");
    expect(existsSync(join(root, "src/core/old"))).toBe(true);
  });

  test("a directory that was empty before the run, the one that holds it and one outside stay", () => {
    const root = tree({ [A]: BODY });
    mkdirSync(join(root, "src/core/old/empty/nested"), { recursive: true });
    mkdirSync(join(root, "docs/empty"), { recursive: true });
    const plan = dplan([[A, A_NEW]]);
    const dry = runDirect(root, plan, ["--dry-run"]);
    expect(dry.exitCode).toBe(0);
    expect(dry.report.removedDirectories).toEqual([]);
    const applied = runDirect(root, plan);
    expect(applied.exitCode).toBe(0);
    expect(applied.report.removedDirectories).toEqual([]);
    expect(readTree(root, A)).toBeNull();
    expect(existsSync(join(root, "src/core/old/empty/nested"))).toBe(true);
    expect(existsSync(join(root, "src/core/old/empty"))).toBe(true);
    expect(existsSync(join(root, "src/core/old"))).toBe(true);
    expect(existsSync(join(root, "docs/empty"))).toBe(true);
  });

  test("the top directory of a moved path is never removed, also for a resource", () => {
    const root = tree({
      [A]: BODY,
      "assets/img/icon.svg": "<svg/>\n",
      "assets/logo.svg": "<svg/>\n",
    });
    const plan = dplan([[A, A_NEW]], {
      resources: [
        { from: "assets/img/icon.svg", to: "src/core/new/icon.svg" },
        { from: "assets/logo.svg", to: "src/core/new/logo.svg" },
      ],
    });
    const dry = runDirect(root, plan, ["--dry-run"]);
    expect(dry.exitCode).toBe(0);
    expect(dry.report.removedDirectories).toEqual(["assets/img", "src/core/old"]);
    const applied = runDirect(root, plan);
    expect(applied.exitCode).toBe(0);
    expect(existsSync(join(root, "assets/img"))).toBe(false);
    expect(existsSync(join(root, "assets"))).toBe(true);
    expect(existsSync(join(root, "src/core/old"))).toBe(false);
    expect(existsSync(join(root, "src"))).toBe(true);
  });

  test("a refused run removes no directory it would have emptied", () => {
    const root = tree({
      [A]: BODY,
      "tests/m.test.ts": `mock.module(makePath(), () => ({}));\nimport { x } from "../src/core/old/a.ts";\nexport const t = x;\n`,
    });
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("unresolved-reference");
    expect(result.report.removedDirectories).toEqual([]);
    expect(readTree(root, A)).toBe(BODY);
    expect(existsSync(join(root, "src/core/old"))).toBe(true);
  });

  test("a directory that still holds an entry or no longer stands is kept without an error", () => {
    const root = tree({ "src/core/full/a.ts": BODY });
    mkdirSync(join(root, "src/core/empty"), { recursive: true });
    const removed = new Workspace(root).removeDirectories([
      "src/core/full",
      "src/core/gone",
      "src/core/empty",
    ]);
    expect(removed).toEqual(["src/core/empty"]);
    expect(readTree(root, "src/core/full/a.ts")).toBe(BODY);
    expect(existsSync(join(root, "src/core/empty"))).toBe(false);
  });

  // A read-only parent refuses the removal only where permissions bind the user.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a directory the run cannot remove surfaces its error instead of a shorter report",
    () => {
      const root = tree({ [A]: BODY });
      const plan = dplan([[A, "src/fresh/a.ts"]]);
      expect(runDirect(root, plan, ["--dry-run"]).report.removedDirectories).toEqual([
        "src/core",
        "src/core/old",
      ]);
      const parent = join(root, "src", "core");
      chmodSync(parent, 0o555);
      try {
        expect(() => runDirect(root, plan)).toThrow(/EACCES/);
      } finally {
        chmodSync(parent, 0o755);
      }
      expect(existsSync(join(root, "src", "core", "old"))).toBe(true);
    },
  );

  test("prefix lines name the files that walk a vacated directory", () => {
    const root = tree({
      "src/core/brain/x.ts": BODY,
      "src/core/fixture-pulse/web/icon.svg": "<svg/>\n",
      "tests/walk.test.ts": `import { join } from "node:path";\nexport const dir = join("src", "core", "brain");\nexport const again = "src/core/brain/x.ts";\n`,
      "scripts/icons.ts": `import { join } from "node:path";\nexport const dir = join("src", "core", "fixture-pulse", "web");\n`,
    });
    const result = runDirect(
      root,
      dplan([["src/core/brain/x.ts", "src/core/claims/x.ts"]], {
        resources: [
          {
            from: "src/core/fixture-pulse/web/icon.svg",
            to: "src/core/fixture-pages/web/icon.svg",
          },
        ],
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(result.report.prefixes).toContain("tests/walk.test.ts src/core/brain");
    expect(result.report.prefixes).toContain("scripts/icons.ts src/core/fixture-pulse/web");
    const lines = formatReport(result.report).split("\n");
    expect(lines).toContain("prefix tests/walk.test.ts src/core/brain");
    expect(lines.some((line) => line.startsWith("prefix prefix"))).toBe(false);
    expect(
      (result.report.prefixes ?? []).filter((line) => line.startsWith("tests/walk.test.ts")),
    ).toEqual(["tests/walk.test.ts src/core/brain"]);
  });

  test("prefix lines name every sibling directory a file walks", () => {
    const root = tree({
      "src/core/alpha/a.ts": BODY,
      "src/core/beta/b.ts": BODY,
      "tests/walk.test.ts": `export const dirs = ["src/core/alpha", "src/core/beta"];\n`,
    });
    const result = runDirect(
      root,
      dplan([
        ["src/core/alpha/a.ts", "src/core/gamma/a.ts"],
        ["src/core/beta/b.ts", "src/core/gamma/b.ts"],
      ]),
    );
    expect(result.exitCode).toBe(0);
    expect(
      (result.report.prefixes ?? []).filter((line) => line.startsWith("tests/walk.test.ts")),
    ).toEqual(["tests/walk.test.ts src/core/alpha", "tests/walk.test.ts src/core/beta"]);
  });

  test("prefix lines see joins behind a non-literal root", () => {
    const root = tree({
      "src/core/brain/x.ts": BODY,
      "tests/walk.test.ts": `import { join } from "node:path";\nexport const a = join(REPO, "src", "core", "brain");\nexport const b = join(import.meta.dir, "..", "src", "core", "brain");\n`,
    });
    const result = runDirect(root, dplan([["src/core/brain/x.ts", "src/core/claims/x.ts"]]));
    expect(result.exitCode).toBe(0);
    expect(result.report.prefixes).toContain("tests/walk.test.ts src/core/brain");
  });

  test("a literal holding a line break stays on one report line", () => {
    const root = tree({
      "src/core/brain/x.ts": BODY,
      "tests/nl.test.ts": `export const s = "src/core/brain\\nzzz";\n`,
    });
    const result = runDirect(root, dplan([["src/core/brain/x.ts", "src/core/claims/x.ts"]]));
    expect(result.exitCode).toBe(0);
    const entry = (result.report.prefixes ?? []).find((line) =>
      line.startsWith("tests/nl.test.ts"),
    );
    expect(entry).toBe("tests/nl.test.ts src/core/brain\\nzzz");
    expect(entry).not.toContain("\n");
  });
});

describe("direct retargets an existing shim", () => {
  test("a shim whose target moves follows it and stays a shim", () => {
    const root = tree({
      [A]: BODY,
      "src/core/sh/a.ts":
        `// relocation-shim: remove when the importers are rewritten\n` +
        `export * from "../old/a.ts";\n` +
        `export { default } from "../old/a.ts";\n`,
      "src/cli/u.ts": `import { x } from "../core/sh/a.ts";\nexport const u = x;\n`,
    });
    const result = runDirect(root, dplan([[A, A_NEW]]));
    expect(result.exitCode).toBe(0);
    const shim = readTree(root, "src/core/sh/a.ts") ?? "";
    expect(shim).toContain(`export * from "../new/a.ts";`);
    expect(shim).toContain(`export { default } from "../new/a.ts";`);
    expect(readTree(root, A)).toBeNull();
  });
});

describe("direct overlap with another plan", () => {
  test("an endpoint shared with another open change is overlap", () => {
    const root = tree({ [A]: BODY });
    const before = snapshotTree(root);
    const other = planFile(dplan([[A, "src/core/other/a.ts"]]));
    const result = relocate(
      ["direct", "--plan", planFile(dplan([[A, A_NEW]])), "--other", other, "--root", root],
      root,
    );
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toContain("overlap");
    expect(snapshotTree(root)).toEqual(before);
  });

  const B = "src/core/old/b.ts";
  const B_NEW = "src/core/new/b.ts";
  const USER = "tests/use.test.ts";

  test("an importer both pending plans would edit is overlap", () => {
    const root = tree({
      [A]: BODY,
      [B]: BODY,
      [USER]: `import "../src/core/old/a.ts";\nimport "../src/core/old/b.ts";\n`,
    });
    const before = snapshotTree(root);
    const other = planFile(dplan([[B, B_NEW]]));
    const result = relocate(
      ["direct", "--plan", planFile(dplan([[A, A_NEW]])), "--other", other, "--root", root],
      root,
    );
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      { from: A, code: "overlap", detail: `${other}: ${USER}` },
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("an applied plan overlaps nothing, even with a shared endpoint", () => {
    const root = tree({ [A]: BODY });
    const applied = dplan([[A, A_NEW]]);
    expect(runDirect(root, applied).exitCode).toBe(0);
    const result = relocate(
      [
        "direct",
        "--plan",
        planFile(dplan([[A_NEW, "src/core/final/a.ts"]])),
        "--other",
        planFile(applied),
        "--root",
        root,
      ],
      root,
    );
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});
