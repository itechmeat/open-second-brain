import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BASELINE_DIR } from "../../scripts/boundaries/entries.ts";
import {
  disjointEdits,
  EXCLUDED_DIRECTORIES,
  EXCLUDED_FILES,
  isReferenceLocation,
} from "../../scripts/relocation/references.ts";
import { FOLLOW_UP } from "../../scripts/relocation/run.ts";
import {
  literalContent,
  parseSource,
  shimText,
  specifierSites,
} from "../../scripts/relocation/syntax.ts";
import { SHIM_PREFIX } from "../../scripts/relocation/types.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { readTree, relocationFixtures, snapshotTree, UNTIL } from "../helpers/relocation-tree.ts";

const { tree, plan, run } = relocationFixtures();

const A = "src/cli/a.ts";
const A_NEW = "src/core/moved/a.ts";
const BODY = `export const a = 1;\n`;
const SHIM_LINE = `${SHIM_PREFIX}${UNTIL}\n`;

function moveOk(root: string, ...moves: Array<[string, string]>) {
  const result = run(root, "move", plan(...moves));
  expect(result.report.refusals).toEqual([]);
  expect(result.exitCode).toBe(0);
  return result.report;
}

describe("the moved file and the exact shim", () => {
  test("a file without a default export leaves a two-line shim", () => {
    const root = tree({ [A]: BODY });
    const report = moveOk(root, [A, A_NEW]);
    expect(readTree(root, A)).toBe(`${SHIM_LINE}export * from "../core/moved/a.ts";\n`);
    expect(readTree(root, A_NEW)).toBe(BODY);
    expect(report.created).toEqual([A_NEW]);
    expect(report.edited).toEqual([{ path: A, replacements: 1 }]);
    expect(report.moves).toEqual([{ from: A, to: A_NEW, state: "fresh" }]);
    expect(report.followUp).toEqual([FOLLOW_UP.manifest, FOLLOW_UP.format].toSorted());
  });

  test.each([
    ["a default declaration", `export default function run(): void {}\n`],
    ["a default expression", `const a = 1;\nexport default a;\n`],
    ["an export specifier named default", `const a = 1;\nexport { a as default };\n`],
  ])("%s adds the third line", (_name, body) => {
    const root = tree({ [A]: body });
    moveOk(root, [A, A_NEW]);
    expect(readTree(root, A)).toBe(
      `${SHIM_LINE}export * from "../core/moved/a.ts";\nexport { default } from "../core/moved/a.ts";\n`,
    );
  });

  test("downward and upward moves adjust relative specifiers and keep extensions", () => {
    const root = tree({
      [A]: `import { b } from "./b.ts";\nimport data from "./data.json" with { type: "json" };\nexport const a = [b, data];\n`,
      "src/cli/b.ts": `export const b = 2;\n`,
      "src/cli/data.json": `{}\n`,
      "src/core/x/deep/c.ts": `export { b } from "../../../cli/b.ts";\nexport type T = import("../../../cli/b.ts").B;\n`,
    });
    moveOk(root, [A, "src/cli/deep/er/a.ts"], ["src/core/x/deep/c.ts", "src/core/y/c.ts"]);
    expect(readTree(root, "src/cli/deep/er/a.ts")).toBe(
      `import { b } from "../../b.ts";\nimport data from "../../data.json" with { type: "json" };\nexport const a = [b, data];\n`,
    );
    expect(readTree(root, "src/core/y/c.ts")).toBe(
      `export { b } from "../../cli/b.ts";\nexport type T = import("../../cli/b.ts").B;\n`,
    );
  });

  test("two files that import each other point at their new paths", () => {
    const root = tree({
      [A]: `import { b } from "./b.ts";\nexport const a = () => b;\n`,
      "src/cli/b.ts": `import { a } from "./a.ts";\nexport const b = () => a;\n`,
    });
    moveOk(root, [A, A_NEW], ["src/cli/b.ts", "src/core/other/b.ts"]);
    expect(readTree(root, A_NEW)).toBe(
      `import { b } from "../other/b.ts";\nexport const a = () => b;\n`,
    );
    expect(readTree(root, "src/core/other/b.ts")).toBe(
      `import { a } from "../moved/a.ts";\nexport const b = () => a;\n`,
    );
  });

  test("carriage returns survive and importers stay as they are", () => {
    const body = `import { b } from "./b.ts";\r\nexport const a = b;\r\n`;
    const user = `import { a } from "./a.ts";\nexport const u = a;\n`;
    const testFile = `import { a } from "../src/cli/a.ts";\nconst m = await import("../src/cli/a.ts");\n`;
    const root = tree({
      [A]: body,
      "src/cli/b.ts": BODY,
      "src/cli/user.ts": user,
      "tests/a.test.ts": testFile,
    });
    moveOk(root, [A, A_NEW]);
    expect(readTree(root, A_NEW)).toBe(
      `import { b } from "../../cli/b.ts";\r\nexport const a = b;\r\n`,
    );
    expect(readTree(root, "src/cli/user.ts")).toBe(user);
    expect(readTree(root, "tests/a.test.ts")).toBe(testFile);
  });

  test.each([
    ["a missing relative target", `import { x } from "./missing.ts";\nexport { x };\n`],
    [
      "a missing resource",
      `import d from "./missing.json" with { type: "json" };\nexport { d };\n`,
    ],
    [
      "a target outside the repository",
      `import d from "../../../x.json" with { type: "json" };\nexport { d };\n`,
    ],
  ])("%s is refused before any file is created", (_name, body) => {
    const root = tree({ [A]: body });
    const before = snapshotTree(root);
    const result = run(root, "move", plan([A, A_NEW]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["unresolved"]);
    expect(snapshotTree(root)).toEqual(before);
  });
});

describe("references that are not imports", () => {
  test("whole paths only, in the reference set only", () => {
    const mention = `See ${A} and ${A}.bak, x${A}, ${A}x, ${A}/y, (${A}). Done: ${A}.\n`;
    const changed = `See ${A_NEW} and ${A}.bak, x${A}, ${A}x, ${A}/y, (${A_NEW}). Done: ${A_NEW}.\n`;
    const included = [
      "README.md",
      "docs/guide.md",
      "skills/s/SKILL.md",
      "hooks/hooks.json",
      "openspec/specs/x/spec.md",
      ".github/workflows/ci.yml",
      "install/setup.sh",
      "scripts/tool.ts",
      "plugins/hermes/notes.md",
      "src/cli/note.md",
      "tests/notes.md",
    ];
    const excluded = [
      "CHANGELOG.md",
      "docs/brainstorm/x.md",
      "docs/plans/x.md",
      "docs/legacy-skills/x.md",
      "openspec/changes/c/design.md",
      "tests/fixtures/released-stores/x.txt",
      "scripts/node_modules/pkg/x.md",
      "src/core/m/module.json",
      "package-files.txt",
      "openclaw/index.js",
      "docs/catalog/INDEX.md",
      "plugins/codex/skills/s/SKILL.md",
      "plugins/codex/.codexignore",
      "plugins/codex/LICENSE",
      "plugins/codex/README.md",
      "plugins/codex/SECURITY.md",
      "plugins/codex/hooks/hooks.json",
      "notes/outside.md",
      "openspec/project.md",
    ];
    const files: Record<string, string> = { [A]: BODY };
    for (const path of [...included, ...excluded]) files[path] = mention;
    files["src/core/z/old.ts"] = `${SHIM_PREFIX}${A} is gone\nexport * from "../q/r.ts";\n`;
    files["src/core/q/r.ts"] = BODY;
    const root = tree(files);
    const report = moveOk(root, [A, A_NEW]);
    for (const path of included) expect([path, readTree(root, path)]).toEqual([path, changed]);
    for (const path of excluded) expect([path, readTree(root, path)]).toEqual([path, mention]);
    expect(readTree(root, "src/core/z/old.ts")).toBe(files["src/core/z/old.ts"]!);
    expect(report.edited).toContainEqual({ path: "docs/guide.md", replacements: 3 });
    expect(report.notes).toContain(`src/core/m/module.json names ${A}`);
    expect(report.followUp).toEqual(
      [FOLLOW_UP.manifest, FOLLOW_UP.format, FOLLOW_UP.mirrors].toSorted(),
    );
  });

  test("NUL data and invalid UTF-8 are left alone", () => {
    const root = tree({ [A]: BODY });
    const nul = Buffer.concat([Buffer.from(`${A}\n`), Buffer.from([0])]);
    const invalid = Buffer.concat([Buffer.from(`${A}\n`), Buffer.from([0xff, 0xfe])]);
    writeFileSync(join(root, "docs-nul.md"), nul);
    writeFileSync(join(root, "README.md"), invalid);
    moveOk(root, [A, A_NEW]);
    expect(readFileSync(join(root, "docs-nul.md"))).toEqual(nul);
    expect(readFileSync(join(root, "README.md"))).toEqual(invalid);
  });

  test("mock paths as literals and same-file constants, and computed ones as notes", () => {
    const test1 = `import { mock } from "bun:test";\nmock.module("../src/cli/a.ts", () => ({}));\nmock.module("node:fs", () => ({}));\n`;
    const test2 = `const TARGET = "../../src/cli/a.ts";\nmock.module(TARGET, () => ({}));\n`;
    const test3 = `import { join } from "node:path";\nmock.module(join("..", "src"), () => ({}));\nfunction f(p: string) { mock.module(p, () => ({})); }\n`;
    const test4 = `const TARGET = "../src/cli/a.ts";\nfunction g(TARGET: string) { mock.module(TARGET, () => ({})); }\nmock /* spaced */ .module("../src/cli/a.ts", () => ({}));\n`;
    const root = tree({
      [A]: BODY,
      "tests/one.test.ts": test1,
      "tests/deep/two.test.ts": test2,
      "tests/three.test.ts": test3,
      "tests/four.test.ts": test4,
    });
    const report = moveOk(root, [A, A_NEW]);
    expect(readTree(root, "tests/one.test.ts")).toBe(
      test1.replace("../src/cli/a.ts", "../src/core/moved/a.ts"),
    );
    expect(readTree(root, "tests/deep/two.test.ts")).toBe(
      test2.replace("../../src/cli/a.ts", "../../src/core/moved/a.ts"),
    );
    expect(readTree(root, "tests/three.test.ts")).toBe(test3);
    expect(readTree(root, "tests/four.test.ts")).toBe(
      test4.replace('module("../src/cli/a.ts"', 'module("../src/core/moved/a.ts"'),
    );
    expect(report.notes).toEqual([
      "unreadable mock argument: tests/four.test.ts:2:42",
      "unreadable mock argument: tests/three.test.ts:2:13",
      "unreadable mock argument: tests/three.test.ts:3:37",
    ]);
  });

  test("an extensionless mock path keeps the file it loads when only the index beside it moves", () => {
    const mocked = `mock.module("../src/cli/a", () => ({}));\n`;
    const root = tree({ [A]: BODY, "src/cli/a/index.ts": BODY, "tests/m.test.ts": mocked });
    moveOk(root, ["src/cli/a/index.ts", "src/core/moved/a/index.ts"]);
    expect(readTree(root, "tests/m.test.ts")).toBe(mocked);
  });

  test("a declaration naming a plan path by its path relative to src", () => {
    const declaration = `{ "exceptions": [{ "imports": "cli/a.ts", "until": "later" }] }\n`;
    const root = tree({ [A]: BODY, "src/core/m/module.json": declaration });
    const report = moveOk(root, [A, A_NEW]);
    expect(report.notes).toEqual([`src/core/m/module.json names ${A}`]);
    expect(readTree(root, "src/core/m/module.json")).toBe(declaration);
  });
});

describe("regeneration commands", () => {
  test.each([
    ["docs/catalog/area.json", FOLLOW_UP.catalog],
    ["skills/s/SKILL.md", FOLLOW_UP.mirrors],
    ["hooks/hooks.json", FOLLOW_UP.mirrors],
    ["README.md", FOLLOW_UP.mirrors],
    ["SECURITY.md", FOLLOW_UP.mirrors],
  ])("an edit of %s", (path, command) => {
    const named = tree({ [A]: BODY, [path]: `"${A}"\n` });
    expect(moveOk(named, [A, A_NEW]).followUp).toContain(command);
    const without = tree({ [A]: BODY, [path]: `nothing\n` });
    expect(moveOk(without, [A, A_NEW]).followUp).not.toContain(command);
  });

  test("the OpenClaw bundle through every step, also through a shim", () => {
    const files = {
      "src/openclaw/index.ts": `import { x } from "./x.ts";\nimport { y } from "./y.ts";\nexport { x, y };\n`,
      "src/openclaw/y.ts": `import { a } from "../cli/a.ts";\nexport const y = a;\n`,
      "src/openclaw/x.ts": `import { a } from "../core/old/via.ts";\nexport const x = a;\n`,
      "src/core/old/via.ts": `// relocation-shim: remove when earlier\nexport * from "../../cli/a.ts";\n`,
      [A]: BODY,
    };
    const root = tree(files);
    const move = moveOk(root, [A, A_NEW]);
    expect(move.followUp).toContain(FOLLOW_UP.openclaw);
    expect(readTree(root, "src/core/old/via.ts")).toBe(
      `// relocation-shim: remove when earlier\nexport * from "../moved/a.ts";\n`,
    );
    const rewrite = run(root, "rewrite", plan([A, A_NEW]));
    expect(rewrite.exitCode).toBe(0);
    expect(rewrite.report.edited).toEqual([{ path: "src/openclaw/y.ts", replacements: 1 }]);
    expect(rewrite.report.followUp).toEqual([FOLLOW_UP.format, FOLLOW_UP.openclaw].toSorted());
    const remove = run(root, "remove", plan([A, A_NEW]));
    expect(remove.exitCode).toBe(0);
    expect(remove.report.followUp).toEqual([FOLLOW_UP.openclaw, FOLLOW_UP.manifest].toSorted());

    const apart = tree({
      ...files,
      "src/openclaw/x.ts": `export const x = 1;\n`,
      "src/openclaw/y.ts": `export const y = 1;\n`,
    });
    expect(moveOk(apart, [A, A_NEW]).followUp).not.toContain(FOLLOW_UP.openclaw);
  });
});

describe("overlapping reference edits", () => {
  test("at one start the longer edit is kept, in either order", () => {
    const short = { start: 4, end: 14, text: "src/b/x.ts" };
    const long = { start: 4, end: 21, text: "src/b/y.ts" };
    const later = { start: 30, end: 35, text: "z" };
    expect(disjointEdits([short, long, later])).toEqual([long, later]);
    expect(disjointEdits([long, short, later])).toEqual([long, later]);
  });
});

describe("the locations the reference set leaves out", () => {
  const REPO_ROOT = join(import.meta.dir, "..", "..");

  test("every excluded file and directory is a path of this repository", () => {
    const gone = [...EXCLUDED_FILES, ...EXCLUDED_DIRECTORIES].filter(
      (path) => !existsSync(join(REPO_ROOT, ...path.split("/"))),
    );
    expect(gone).toEqual([]);
  });

  test("the baseline of rule B1 is left out where the boundary gate keeps it", () => {
    expect(EXCLUDED_DIRECTORIES).toContain(BASELINE_DIR);
    expect(isReferenceLocation(`${BASELINE_DIR}/core.jsonl`)).toBe(false);
  });
});

describe.skipIf(CHMOD_CANNOT_DENY)("a reference directory that cannot be read", () => {
  test("refuses the run before any write instead of skipping its files", () => {
    const root = tree({ [A]: BODY, "docs/private/guide.md": `See ${A}.\n` });
    const locked = join(root, "docs", "private");
    chmodSync(locked, 0o000);
    try {
      const before = snapshotTree(join(root, "src"));
      const result = run(root, "move", plan([A, A_NEW]));
      expect(result.exitCode).toBe(2);
      expect(result.report.refusals.map((r) => r.code)).toEqual(["usage"]);
      expect(result.report.refusals[0]!.detail).toContain("cannot read the tree");
      expect(snapshotTree(join(root, "src"))).toEqual(before);
    } finally {
      chmodSync(locked, 0o755);
    }
    expect(readTree(root, "docs/private/guide.md")).toBe(`See ${A}.\n`);
  });

  test("a reference directory that is not there is still skipped", () => {
    const root = tree({ [A]: BODY });
    moveOk(root, [A, A_NEW]);
    expect(readTree(root, A_NEW)).toBe(BODY);
  });
});

/** The specifiers of `text` with the number of its parse diagnostics. */
function specifiersOf(text: string): { specifiers: string[]; diagnostics: number } {
  const source = parseSource("probe.ts", text);
  const diagnostics = (source as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics;
  return {
    specifiers: specifierSites(source).map((site) => site.specifier),
    diagnostics: diagnostics.length,
  };
}

describe("a specifier is written as a literal of its own quote", () => {
  test("a moved file's import of a name holding a single quote stays one literal", () => {
    const root = tree({
      [A]: `import { b } from './it\\'s.ts';\nexport const a = b;\n`,
      "src/cli/it's.ts": `export const b = 2;\n`,
    });
    moveOk(root, [A, A_NEW]);
    const moved = readTree(root, A_NEW)!;
    expect(moved).toBe(`import { b } from '../../cli/it\\'s.ts';\nexport const a = b;\n`);
    expect(specifiersOf(moved)).toEqual({ specifiers: ["../../cli/it's.ts"], diagnostics: 0 });
  });

  test("a shim target holding a quote, a backslash or a line break parses back to the path", () => {
    for (const target of [`src/core/m/a"b.ts`, `src/core/m/a\\b.ts`, "src/core/m/a\nb.ts"]) {
      const shim = shimText("src/cli/a.ts", target, UNTIL, true);
      const expected = `../core/m/${target.slice("src/core/m/".length)}`;
      expect(specifiersOf(shim)).toEqual({ specifiers: [expected, expected], diagnostics: 0 });
    }
  });

  test("an ordinary path keeps the shim format", () => {
    expect(shimText(A, A_NEW, UNTIL, false)).toBe(
      `${SHIM_LINE}export * from "../core/moved/a.ts";\n`,
    );
  });

  test.each([
    [`"`, `a"b'c`, `a\\"b'c`],
    [`'`, `a"b'c`, `a"b\\'c`],
    ["`", "a`b${c}", "a\\`b\\${c}"],
  ] as const)("a literal opened by %s escapes only what would end it", (quote, value, content) => {
    expect(literalContent(value, quote)).toBe(content);
  });

  test.each([`"`, `'`] as const)(
    "a %s literal of every awkward value reads back the value",
    (quote) => {
      const value = `a"b'c\\d\ne f\u0001g`;
      const text = `import ${quote}${literalContent(value, quote)}${quote};\n`;
      expect(specifiersOf(text)).toEqual({ specifiers: [value], diagnostics: 0 });
    },
  );
});
