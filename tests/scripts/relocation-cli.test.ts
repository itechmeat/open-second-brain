import { describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { buildGraph } from "../../scripts/boundaries/graph.ts";
import {
  classify,
  freshMoveRefusal,
  isPlanSource,
  TreeFacts,
} from "../../scripts/relocation/classify.ts";
import { listReferenceCandidates } from "../../scripts/relocation/references.ts";
import { importersOf } from "../../scripts/relocation/steps.ts";
import type { ImporterPair, Plan, Report } from "../../scripts/relocation/types.ts";
import { isShimBytes, Workspace } from "../../scripts/relocation/workspace.ts";
import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import { CLI_CHILD_LIMIT_MS, CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { relocationFixtures, snapshotTree, UNTIL } from "../helpers/relocation-tree.ts";

const { tree, planFile, plan } = relocationFixtures();

const REPO_ROOT = join(import.meta.dir, "..", "..");
const SCRIPT = join(REPO_ROOT, "scripts", "relocate.ts");
const DRY_RUN_UNIT = "src/core/relocation-dry-run";

interface CliResult {
  readonly code: number;
  readonly report: Report;
}

/** Run the command line; several calls may run at once. */
async function cli(args: ReadonlyArray<string>, cwd: string): Promise<CliResult> {
  const proc = Bun.spawn([process.execPath, SCRIPT, ...args, "--json"], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: CLI_CHILD_LIMIT_MS,
  });
  const [text, errors, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (proc.signalCode !== null) throw new Error(`relocate did not finish: ${errors}`);
  return { code, report: JSON.parse(text) as Report };
}

describe("the command line", () => {
  test("a foreign flag of a shim command is an unknown argument", async () => {
    const root = tree({ "src/cli/a.ts": `export const a = 1;\n` });
    const result = await cli(
      ["move", "--plan", planFile(plan(["src/cli/a.ts", "src/core/m/a.ts"])), "--rules", "x"],
      root,
    );
    expect(result.code).toBe(2);
    expect(result.report.refusals.map((r) => r.detail)).toEqual(["unknown argument --rules"]);
  });

  test(
    "exits 0, 1 and 2 with one JSON object",
    async () => {
      const root = tree({ "src/cli/a.ts": `export const a = 1;\n` });
      const before = snapshotTree(root);
      const ok = await cli(
        ["check", "--plan", planFile(plan(["src/cli/a.ts", "src/core/m/a.ts"]))],
        root,
      );
      expect(ok.code).toBe(0);
      expect(ok.report.moves).toEqual([
        { from: "src/cli/a.ts", to: "src/core/m/a.ts", state: "fresh" },
      ]);
      const refused = await cli(
        ["move", "--plan", planFile(plan(["src/cli/a.ts", "src/a.ts"]))],
        root,
      );
      expect(refused.code).toBe(1);
      expect(refused.report.refusals.map((r) => r.code)).toEqual(["target-invalid"]);
      const bad = await cli(["move", "--plan", planFile({ until: UNTIL })], root);
      expect(bad.code).toBe(2);
      expect(bad.report.refusals.map((r) => r.code)).toEqual(["plan-invalid"]);
      expect(snapshotTree(root)).toEqual(before);
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test.skipIf(IS_WINDOWS)(
    "a report longer than a pipe holds reaches a reader that starts late",
    async () => {
      const imports = Array.from({ length: 1200 }, (_, index) => {
        return `import * as a${index} from "../core/brain/time.ts";\n`;
      });
      const root = tree({
        "docs/module-catalogue.json": catalogue({ name: "core/paths", layer: "kernel" }),
        "src/core/paths/module.json": declaration("kernel"),
        "src/core/paths/index.ts": `export const now = 1;\n`,
        "src/core/brain/time.ts": shim("../paths/index.ts"),
        "src/cli/a.ts": imports.join(""),
      });
      // A pipe of the shell, because this process would empty a pipe of its own at once.
      const command = `"$0" "$1" doors --by-load-points --dry-run --json | { sleep 2; cat; }`;
      const proc = Bun.spawn(["sh", "-c", command, process.execPath, SCRIPT], {
        cwd: root,
        stdout: "pipe",
        stderr: "inherit",
        timeout: CLI_CHILD_LIMIT_MS,
      });
      const text = await new Response(proc.stdout).text();
      expect(text.length).toBeGreaterThan(2 * 65_536);
      expect((JSON.parse(text) as Report).kept).toHaveLength(1200);
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test(
    "direct --json reports a join past the run limit as a refusal",
    async () => {
      const LIMIT = "tests/join-limit.test.ts";
      const root = tree({
        "src/core/old/a.ts": `export const x = 1;\n`,
        [LIMIT]: `import { join } from "node:path";\nexport function first(): string {\n  const a = "a1";\n  const b = "b1";\n  const c = "c1";\n  const d = "d1";\n  const e = "e1";\n  const f = "f1";\n  const g = "g1";\n  return join(a, b, c, d, e, f, g);\n}\nexport function second(): string {\n  const a = "a2";\n  const b = "b2";\n  const c = "c2";\n  const d = "d2";\n  const e = "e2";\n  const f = "f2";\n  const g = "g2";\n  return join(a, b, c, d, e, f, g);\n}\n`,
      });
      const plan = {
        moves: [{ from: "src/core/old/a.ts", to: "src/core/new/a.ts" }],
        resources: [],
        located: [],
        manual: [],
      };
      const result = await cli(["direct", "--plan", planFile(plan)], root);
      expect(result.code).toBe(1);
      expect(result.report.refusals[0]?.from).toBe(LIMIT);
      expect(result.report.refusals[0]?.code).toBe("unresolved-reference");
      expect(result.report.refusals[0]?.detail).toContain("64");
    },
    CLI_SPAWN_BUDGET_MS,
  );
});

describe("a dry run on the real tree", () => {
  test(
    "move and check change nothing and name the projected importers",
    async () => {
      const graph = buildGraph(REPO_ROOT);
      const facts = new TreeFacts(REPO_ROOT, graph);
      const workspace = new Workspace(REPO_ROOT);
      let chosen: { plan: Plan; importers: ImporterPair[] } | null = null;
      for (const file of graph.files) {
        if (!isPlanSource(file.path) || file.path.startsWith(`${DRY_RUN_UNIT}/`)) continue;
        if (isShimBytes(workspace.original(file.path)!)) continue;
        const importers = importersOf(graph, file.path)
          .filter((importer) => !isShimBytes(workspace.original(importer)!))
          .toSorted()
          .map((importer) => ({ from: file.path, importer }));
        if (importers.length === 0) continue;
        const name = file.path.slice(file.path.lastIndexOf("/") + 1);
        const candidate: Plan = {
          until: UNTIL,
          moves: [{ from: file.path, to: `${DRY_RUN_UNIT}/${name}` }],
        };
        const move = candidate.moves[0]!;
        const classification = classify(workspace, candidate, move);
        if (!("state" in classification) || classification.state !== "fresh") continue;
        if (freshMoveRefusal(facts, workspace, candidate, move) !== null) continue;
        chosen = { plan: candidate, importers };
        break;
      }
      expect(chosen).not.toBeNull();
      const { plan: chosenPlan, importers } = chosen!;
      const destination = chosenPlan.moves[0]!.to;
      process.stdout.write(`relocation dry run picked ${chosenPlan.moves[0]!.from}\n`);

      const stamp = (): string[] =>
        listReferenceCandidates(REPO_ROOT).map((path) => {
          const stats = statSync(join(REPO_ROOT, ...path.split("/")));
          return `${path} ${stats.size} ${stats.mtimeMs}`;
        });
      const before = stamp();
      const file = planFile(chosenPlan);
      const [move, check] = await Promise.all([
        cli(["move", "--plan", file, "--root", REPO_ROOT, "--dry-run"], REPO_ROOT),
        cli(["check", "--plan", file, "--root", REPO_ROOT, "--dry-run"], REPO_ROOT),
      ]);
      expect(move.report.refusals).toEqual([]);
      expect([move.code, check.code]).toEqual([0, 0]);
      expect(move.report.created).toEqual([destination]);
      expect(check.report.importers).toEqual(importers);
      expect(stamp()).toEqual(before);
      expect(existsSync(join(REPO_ROOT, ...destination.split("/")))).toBe(false);
      expect(existsSync(join(REPO_ROOT, ...DRY_RUN_UNIT.split("/")))).toBe(false);
    },
    CLI_SPAWN_BUDGET_MS,
  );
});
