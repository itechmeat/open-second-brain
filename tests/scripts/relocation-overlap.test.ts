import { describe, expect, test } from "bun:test";
import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { shimText } from "../../scripts/relocation/syntax.ts";
import { writeBoundariesTree } from "../helpers/boundaries-tree.ts";
import {
  readTree,
  relocationFixtures,
  RELOCATION_TEMP_PREFIX,
  snapshotTree,
} from "../helpers/relocation-tree.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { tree, planFile, plan, run } = relocationFixtures();
const mkTemp = tempDirs();

const A = "src/cli/a.ts";
const B = "src/cli/b.ts";
const X = "src/core/moved/x.ts";
const Y = "src/core/moved/y.ts";
const BODY = `export const v = 1;\n`;

function other(...moves: Array<[string, string]>): string[] {
  return ["--other", planFile(plan(...moves))];
}

describe("overlapping plans", () => {
  const cases: Array<[string, Array<[string, string]>, Array<[string, string]>, string, string]> = [
    ["a shared source", [[A, X]], [[A, Y]], A, A],
    ["a shared destination", [[A, X]], [[B, X]], A, X],
    ["a destination that is another source", [[A, X]], [[X, Y]], A, X],
    ["a source that is another destination", [[X, Y]], [[A, X]], X, X],
  ];
  test.each(cases)("%s", (_name, primary, others, from, shared) => {
    const root = tree({ [A]: BODY, [B]: BODY, [X]: BODY });
    const before = snapshotTree(root);
    const result = run(root, "move", plan(...primary), other(...others));
    expect(result.exitCode).toBe(1);
    const overlap = result.report.refusals.filter((r) => r.code === "overlap");
    expect(overlap).toHaveLength(1);
    expect(overlap[0]!.from).toBe(from);
    expect(overlap[0]!.detail.split(": ")[1]!.split(", ")).toContain(shared);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("two plans that edit one document", () => {
    const root = tree({ [A]: BODY, [B]: BODY, "docs/guide.md": `${A} and ${B}\n` });
    const result = run(root, "move", plan([A, X]), other([B, Y]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toHaveLength(1);
    expect(result.report.refusals[0]!.code).toBe("overlap");
    expect(result.report.refusals[0]!.from).toBe(A);
    expect(result.report.refusals[0]!.detail.endsWith(": docs/guide.md")).toBe(true);
    const apart = tree({ [A]: BODY, [B]: BODY, "docs/guide.md": `${A}\n` });
    expect(run(apart, "move", plan([A, X]), other([B, Y])).exitCode).toBe(0);
  });

  test("two rewrites that edit one importer", () => {
    const root = tree({
      [A]: BODY,
      [B]: BODY,
      "src/cli/user.ts": `import "./a.ts";\nimport "./b.ts";\n`,
    });
    expect(run(root, "move", plan([A, X], [B, Y])).exitCode).toBe(0);
    const result = run(root, "rewrite", plan([A, X]), other([B, Y]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => [r.from, r.code])).toEqual([[A, "overlap"]]);
    expect(result.report.refusals[0]!.detail.endsWith(": src/cli/user.ts")).toBe(true);
  });

  test("a completed step overlaps nothing, even with a shared endpoint", () => {
    const root = tree({ [B]: BODY });
    expect(run(root, "move", plan([B, X])).exitCode).toBe(0);
    const result = run(root, "move", plan([X, Y]), other([B, X]));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, B)).toContain(`export * from "../core/moved/y.ts";`);
  });

  test("an invalid comparison plan exits 2 even beside a conflict", () => {
    const root = tree({ [A]: BODY, [B]: BODY });
    const before = snapshotTree(root);
    const conflict = other([A, Y]);
    const invalid = [
      ["--other", join(root, "..", "no-such-plan.json")],
      ["--other", planFile(null, "[")],
      ["--other", planFile({ until: "x", moves: [{ from: B, to: B }] })],
    ];
    for (const bad of invalid) {
      const result = run(root, "move", plan([A, X]), [...conflict, ...bad]);
      expect(result.exitCode).toBe(2);
      expect(result.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
    }
    expect(snapshotTree(root)).toEqual(before);
  });
});

function copyOf(root: string): string {
  const copy = mkTemp(RELOCATION_TEMP_PREFIX);
  cpSync(root, copy, { recursive: true });
  return copy;
}

describe("idempotence, restarts and dry runs", () => {
  const UNTIL_WITH_PATH = `the importers of ${A} are rewritten`;
  const EARLIER = "src/core/old/a.ts";
  const earlierShim = `// relocation-shim: remove when ${A} replaced ${EARLIER}\nexport * from "../../../cli/a.ts";\nexport { default } from "../../../cli/a.ts";\n`;
  const files = {
    [A]: `import { b } from "./b.ts";\nexport default b;\n`,
    [B]: BODY,
    "src/core/old/x/a.ts": earlierShim,
    "docs/guide.md": `Read ${A}.\n`,
    "tests/a.test.ts": `import a from "../src/cli/a.ts";\n`,
  };
  const movePlan = { until: UNTIL_WITH_PATH, moves: [{ from: A, to: X }] };

  test("each command run twice changes nothing the second time", () => {
    const root = tree(files);
    for (const command of ["move", "rewrite", "remove"]) {
      const first = run(root, command, movePlan);
      expect([command, first.exitCode]).toEqual([command, 0]);
      const after = snapshotTree(root);
      const second = run(root, command, movePlan);
      expect([command, second.exitCode]).toEqual([command, 0]);
      expect([second.report.created, second.report.edited, second.report.removed]).toEqual([
        [],
        [],
        [],
      ]);
      expect(snapshotTree(root)).toEqual(after);
    }
  });

  test("each dry run reports what the real run does and writes nothing", () => {
    const real = tree(files);
    const preview = copyOf(real);
    for (const command of ["move", "rewrite", "remove"]) {
      const before = snapshotTree(preview);
      const dry = run(preview, command, movePlan, ["--dry-run"]);
      expect(snapshotTree(preview)).toEqual(before);
      const done = run(real, command, movePlan);
      expect(dry.report.dryRun).toBe(true);
      expect({ ...dry.report, dryRun: false }).toEqual(done.report);
      cpSync(real, preview, { recursive: true });
    }
  });

  test("a restart after the destination write and after the shim matches an uninterrupted move", () => {
    const uninterrupted = tree(files);
    expect(run(uninterrupted, "move", movePlan).exitCode).toBe(0);
    const expected = snapshotTree(uninterrupted);
    const moved = readTree(uninterrupted, X)!;
    expect(readTree(uninterrupted, "src/core/old/x/a.ts")).toBe(
      earlierShim.replaceAll("../../../cli/a.ts", "../../moved/x.ts"),
    );
    expect(readTree(uninterrupted, "docs/guide.md")).toBe(`Read ${X}.\n`);

    const afterDestination = tree(files);
    writeBoundariesTree(afterDestination, { [X]: moved });
    const first = run(afterDestination, "move", movePlan);
    expect(first.report.moves[0]?.state).toBe("fresh");
    expect(snapshotTree(afterDestination)).toEqual(expected);

    const afterShim = tree(files);
    writeBoundariesTree(afterShim, { [X]: moved });
    writeFileSync(join(afterShim, "src", "cli", "a.ts"), shimText(A, X, UNTIL_WITH_PATH, true));
    const second = run(afterShim, "move", movePlan);
    expect(second.report.moves[0]?.state).toBe("moved");
    expect(second.report.edited.map((entry) => entry.path)).toEqual([
      "docs/guide.md",
      "src/core/old/x/a.ts",
    ]);
    expect(snapshotTree(afterShim)).toEqual(expected);
    expect(readTree(afterShim, A)!.split("\n")[0]).toBe(
      `// relocation-shim: remove when ${UNTIL_WITH_PATH}`,
    );
  });
});

describe("check", () => {
  test("a fresh plan with a test importer", () => {
    const root = tree({
      [A]: `import { b } from "./b.ts";\nexport const a = b;\n`,
      [B]: `import { a } from "./a.ts";\nexport const b = 1;\nexport const c = a;\n`,
      "src/cli/user.ts": `import { a } from "./a.ts";\n`,
      "tests/a.test.ts": `import { a } from "../src/cli/a.ts";\n`,
      "docs/guide.md": `${A}\n`,
    });
    const before = snapshotTree(root);
    const result = run(root, "check", plan([A, X], [B, Y]));
    expect(result.exitCode).toBe(0);
    expect(result.report).toEqual({
      command: "check",
      dryRun: true,
      moves: [
        { from: A, to: X, state: "fresh" },
        { from: B, to: Y, state: "fresh" },
      ],
      created: [X, Y],
      removed: [],
      edited: [
        { path: "docs/guide.md", replacements: 1 },
        { path: A, replacements: 1 },
        { path: B, replacements: 1 },
      ],
      refusals: [],
      importers: [
        { from: A, importer: "src/cli/user.ts" },
        { from: A, importer: "tests/a.test.ts" },
      ],
      notes: [],
      followUp: ["bun run fmt", "bun run scripts/pack-manifest.ts --write"],
    });
    expect(snapshotTree(root)).toEqual(before);
    for (const command of ["rewrite", "remove"]) {
      expect(run(root, command, plan([A, X], [B, Y])).report.refusals.map((r) => r.code)).toEqual([
        "not-moved",
        "not-moved",
      ]);
    }
  });

  test("an invalid destination fails the preview", () => {
    const root = tree({ [A]: BODY });
    const result = run(root, "check", plan([A, "src/core/flat.ts"]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["target-invalid"]);
    expect(result.report.dryRun).toBe(true);
  });

  test("the preview names overlap with another plan", () => {
    const root = tree({ [A]: BODY, [B]: BODY });
    const result = run(root, "check", plan([A, X]), other([B, X]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals.map((r) => r.code)).toEqual(["overlap"]);
  });
});
