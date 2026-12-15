/**
 * The derivation of a direct plan (relocation-rules Decisions 3 and 4):
 * default destinations from the catalogue, explicit entries and holds,
 * resource expansion, sorted output, the check form and every refusal
 * writing nothing. Trees are synthetic with a small catalogue.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { relocate } from "../../scripts/relocate.ts";
import type { RefusalCode } from "../../scripts/relocation/types.ts";
import { relocationFixtures, snapshotTree } from "../helpers/relocation-tree.ts";

const { tree, planFile } = relocationFixtures();

const BODY = "export const x = 1;\n";

function catalogue(): string {
  const row = (name: string, units: string[], groups: string[] = []): unknown => ({
    name,
    layer: "domain",
    tier: 1,
    units,
    groups,
    allow: [],
  });
  return `${JSON.stringify({
    modules: [
      row(
        "core/alpha",
        ["core/alpha", "core/brain/alpha-queue", "core/brain/longname"],
        ["core/brain/alpha-*.ts"],
      ),
      row("core/beta", ["core/beta"], ["core/beta-thing.ts"]),
      row("core/gamma", ["core/gamma"]),
      row("core/legacy", ["core/legacy-new"]),
    ],
  })}\n`;
}

function baseFiles(): Record<string, string> {
  return {
    "docs/module-catalogue.json": catalogue(),
    "src/core/alpha/already.ts": BODY,
    "src/core/brain/alpha-queue/q.ts": BODY,
    "src/core/brain/longname/l.ts": BODY,
    "src/core/brain/alpha-one.ts": BODY,
    "src/core/brain/alpha-held.ts": BODY,
    "src/core/gamma/g.ts": BODY,
    "src/core/legacy/old.ts": BODY,
  };
}

function rules(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    rows: [
      { row: "core/alpha", root: "src/core/alpha" },
      { row: "core/legacy", root: "src/core/legacy-new" },
    ],
    explicit: [],
    holds: [{ path: "src/core/brain/alpha-held.ts", until: "a condition" }],
    resources: [],
    located: [],
    manual: [],
    ...overrides,
  };
}

function derive(
  root: string,
  rulesValue: unknown,
  extra: ReadonlyArray<string> = [],
): { code: number; out: string; report: ReturnType<typeof relocate>["report"] } {
  const rulesFile = planFile(rulesValue);
  const out = join(dirname(planFile({})), "derived.json");
  const result = relocate(
    ["derive", "--rules", rulesFile, "--out", out, "--root", root, ...extra],
    root,
  );
  return { code: result.exitCode, out, report: result.report };
}

function readPlan(out: string): Record<string, unknown> {
  return JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown>;
}

describe("derive places every row file by the default rule", () => {
  test("a feeder with and without the root prefix, a flat-root file, a hold", () => {
    const root = tree({ ...baseFiles(), "src/core/legacy-new/.keep": "" });
    // The legacy row file is held so the alpha defaults are read alone.
    const { code, out, report } = derive(root, {
      ...rules(),
      holds: [
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
        { path: "src/core/legacy", until: "the old unit stays" },
      ],
    });
    expect(code).toBe(0);
    expect(report.refusals).toEqual([]);
    const plan = readPlan(out);
    expect(plan["moves"]).toEqual([
      { from: "src/core/brain/alpha-one.ts", to: "src/core/alpha/alpha-one.ts" },
      { from: "src/core/brain/alpha-queue/q.ts", to: "src/core/alpha/queue/q.ts" },
      { from: "src/core/brain/longname/l.ts", to: "src/core/alpha/longname/l.ts" },
    ]);
    expect(plan["resources"]).toEqual([]);
    expect(plan["located"]).toEqual([]);
    expect(plan["manual"]).toEqual([]);
  });

  test("an explicit file overrides and an explicit directory keeps relative paths", () => {
    const root = tree({
      ...baseFiles(),
      "src/core/brain/alpha-queue/deep/d.ts": BODY,
      "src/core/legacy-new/.keep": "",
    });
    const { code, out } = derive(root, {
      ...rules(),
      explicit: [
        { from: "src/core/gamma", to: "src/core/alpha/gamma", reason: "joins alpha" },
        {
          from: "src/core/brain/longname/l.ts",
          to: "src/core/alpha/renamed.ts",
          reason: "a better name",
        },
      ],
      holds: [
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
        { path: "src/core/legacy", until: "the old unit stays" },
      ],
    });
    expect(code).toBe(0);
    expect(readPlan(out)["moves"]).toContainEqual({
      from: "src/core/gamma/g.ts",
      to: "src/core/alpha/gamma/g.ts",
    });
    expect(readPlan(out)["moves"]).toContainEqual({
      from: "src/core/brain/longname/l.ts",
      to: "src/core/alpha/renamed.ts",
    });
  });

  test("a resource directory expands and a located reads directory expands", () => {
    const root = tree({
      ...baseFiles(),
      "src/core/legacy-new/.keep": "",
      "src/core/brain/alpha-assets/a.txt": "a\n",
      "src/core/brain/alpha-assets/sub/b.txt": "b\n",
    });
    const { code, out } = derive(root, {
      ...rules(),
      holds: [
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
        { path: "src/core/legacy", until: "the old unit stays" },
      ],
      resources: [{ from: "src/core/brain/alpha-assets", to: "src/core/alpha/assets" }],
      located: [
        {
          file: "src/core/brain/alpha-queue/q.ts",
          reads: ["src/core/brain/alpha-assets"],
          adjusts: false,
        },
      ],
      manual: [{ file: "docs/module-catalogue.json", reason: "a hand edit" }],
    });
    expect(code).toBe(0);
    const plan = readPlan(out);
    expect(plan["resources"]).toEqual([
      { from: "src/core/brain/alpha-assets/a.txt", to: "src/core/alpha/assets/a.txt" },
      { from: "src/core/brain/alpha-assets/sub/b.txt", to: "src/core/alpha/assets/sub/b.txt" },
    ]);
    expect(plan["located"]).toEqual([
      {
        file: "src/core/brain/alpha-queue/q.ts",
        reads: ["src/core/brain/alpha-assets/a.txt", "src/core/brain/alpha-assets/sub/b.txt"],
        adjusts: false,
      },
    ]);
    expect(plan["manual"]).toEqual([{ file: "docs/module-catalogue.json", reason: "a hand edit" }]);
  });

  test("a source file in a resource directory is refused and nothing is written", () => {
    const root = tree({
      ...baseFiles(),
      "src/core/legacy-new/.keep": "",
      "src/core/brain/alpha-assets/a.txt": "a\n",
      "src/core/brain/alpha-assets/page.ts": BODY,
    });
    const { code, out, report } = derive(root, {
      ...rules(),
      resources: [{ from: "src/core/brain/alpha-assets", to: "src/core/alpha/assets" }],
    });
    expect(code).toBe(1);
    expect(existsSync(out)).toBe(false);
    expect(report.refusals).toContainEqual(
      expect.objectContaining({ from: "src/core/brain/alpha-assets/page.ts", code: "resource" }),
    );
  });

  test("a row listed with two roots is a collision in either order", () => {
    const root = tree({ ...baseFiles(), "src/core/legacy-new/.keep": "" });
    const alpha = { row: "core/alpha", root: "src/core/alpha" };
    const renamed = { row: "core/alpha", root: "src/core/renamed" };
    const legacy = { row: "core/legacy", root: "src/core/legacy-new" };
    for (const rows of [
      [alpha, renamed, legacy],
      [renamed, alpha, legacy],
    ]) {
      const { code, out, report } = derive(root, rules({ rows }));
      expect(code).toBe(1);
      expect(existsSync(out)).toBe(false);
      expect(report.refusals).toContainEqual(
        expect.objectContaining({ from: "core/alpha", code: "collision" }),
      );
    }
  });

  test("output is sorted whatever the order of the rules", () => {
    const root = tree({ ...baseFiles(), "src/core/legacy-new/.keep": "" });
    const { code } = derive(root, {
      ...rules(),
      explicit: [
        { from: "src/core/gamma/g.ts", to: "src/core/alpha/zz.ts", reason: "z" },
        { from: "src/core/beta/b.ts", to: "src/core/alpha/aa.ts", reason: "a" },
      ],
      holds: [
        { path: "src/core/legacy", until: "the old unit stays" },
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
      ],
    });
    // src/core/beta/b.ts does not exist, so this derivation refuses; use gamma only.
    expect(code).toBe(1);
    const second = derive(root, {
      ...rules(),
      explicit: [{ from: "src/core/gamma/g.ts", to: "src/core/alpha/zz.ts", reason: "z" }],
      holds: [
        { path: "src/core/legacy", until: "the old unit stays" },
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
      ],
    });
    expect(second.code).toBe(0);
    const moves = readPlan(second.out)["moves"] as Array<{ from: string }>;
    const froms = moves.map((move) => move.from);
    expect(froms).toEqual([...froms].toSorted());
  });

  test("a move that changes the owner prints its line", () => {
    const root = tree({ ...baseFiles(), "src/core/legacy-new/.keep": "" });
    const { code, report } = derive(root, {
      ...rules(),
      explicit: [{ from: "src/core/gamma/g.ts", to: "src/core/alpha/g.ts", reason: "joins" }],
      holds: [
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
        { path: "src/core/legacy", until: "the old unit stays" },
      ],
    });
    expect(code).toBe(0);
    expect(report.notes).toContain("owner src/core/gamma/g.ts core/gamma -> core/alpha");
  });

  test("a shim of a row is listed and never moved", () => {
    const shim = '// relocation-shim: remove when done\nexport * from "../gamma/g.ts";\n';
    const root = tree({
      ...baseFiles(),
      "src/core/legacy-new/.keep": "",
      "src/core/brain/alpha-queue/shimmed.ts": shim,
    });
    const { code, out, report } = derive(root, {
      ...rules(),
      holds: [
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
        { path: "src/core/legacy", until: "the old unit stays" },
      ],
    });
    expect(code).toBe(0);
    expect(report.notes).toContain("shim src/core/brain/alpha-queue/shimmed.ts");
    const moves = readPlan(out)["moves"] as Array<{ from: string }>;
    expect(moves.map((move) => move.from)).not.toContain("src/core/brain/alpha-queue/shimmed.ts");
  });
});

describe("derive checks a committed plan", () => {
  test("--check exits 0 on the derived plan and 1 naming the first difference", () => {
    const root = tree({ ...baseFiles(), "src/core/legacy-new/.keep": "" });
    const value = {
      ...rules(),
      holds: [
        { path: "src/core/brain/alpha-held.ts", until: "a condition" },
        { path: "src/core/legacy", until: "the old unit stays" },
      ],
    };
    const first = derive(root, value);
    expect(first.code).toBe(0);
    const rulesFile = planFile(value);
    const equal = relocate(
      ["derive", "--rules", rulesFile, "--check", first.out, "--root", root],
      root,
    );
    expect(equal.exitCode).toBe(0);
    const plan = readPlan(first.out);
    (plan["moves"] as unknown[]).pop();
    const changed = planFile(plan);
    const differ = relocate(
      ["derive", "--rules", rulesFile, "--check", changed, "--root", root],
      root,
    );
    expect(differ.exitCode).toBe(1);
    expect(differ.report.refusals[0]?.detail ?? "").toContain("moves");
    expect(existsSync(first.out)).toBe(true);
  });
});

describe("derive refusals write nothing", () => {
  function refused(files: Record<string, string>, value: unknown, code: RefusalCode): void {
    const root = tree(files);
    const before = snapshotTree(root);
    const { code: exit, out, report } = derive(root, value);
    expect(exit).toBe(1);
    expect(report.refusals.map((r) => r.code)).toContain(code);
    expect(existsSync(out)).toBe(false);
    expect(snapshotTree(root)).toEqual(before);
  }

  test("stale-rule: an explicit entry names a path the tree does not hold", () => {
    refused(
      baseFiles(),
      rules({
        explicit: [{ from: "src/core/gamma/gone.ts", to: "src/core/alpha/gone.ts", reason: "x" }],
      }),
      "stale-rule",
    );
  });

  test("stale-rule: a located entry names a file the tree does not hold", () => {
    refused(
      baseFiles(),
      rules({
        located: [{ file: "src/core/gamma/gone.ts", reads: ["src/core/alpha"], adjusts: false }],
      }),
      "stale-rule",
    );
  });

  test("stale-rule: a located read names a file the tree does not hold", () => {
    refused(
      baseFiles(),
      rules({
        located: [
          {
            file: "src/core/gamma/g.ts",
            reads: ["src/core/alpha/gone.svg"],
            adjusts: false,
          },
        ],
      }),
      "stale-rule",
    );
  });

  test("stale-rule: a manual entry names a file the tree does not hold", () => {
    refused(
      baseFiles(),
      rules({
        manual: [{ file: "docs/gone.md", reason: "a hand edit" }],
      }),
      "stale-rule",
    );
  });

  test("collision: two files share one destination", () => {
    refused(
      { ...baseFiles(), "src/core/beta/b.ts": BODY },
      rules({
        rows: [{ row: "core/alpha", root: "src/core/alpha" }],
        explicit: [
          { from: "src/core/gamma/g.ts", to: "src/core/alpha/same.ts", reason: "x" },
          { from: "src/core/beta/b.ts", to: "src/core/alpha/same.ts", reason: "y" },
        ],
        holds: [{ path: "src/core/brain/alpha-held.ts", until: "a condition" }],
      }),
      "collision",
    );
  });

  test("unplaced: a row file outside its root in a unit no default covers", () => {
    refused(
      baseFiles(),
      rules({ holds: [{ path: "src/core/brain/alpha-held.ts", until: "a condition" }] }),
      "unplaced",
    );
  });

  test("occupied: the destination exists and is no source of the plan", () => {
    refused(
      { ...baseFiles(), "src/core/alpha/queue/q.ts": BODY },
      rules({
        rows: [{ row: "core/alpha", root: "src/core/alpha" }],
        holds: [{ path: "src/core/brain/alpha-held.ts", until: "a condition" }],
      }),
      "occupied",
    );
  });
});
