/**
 * Seeded faults of the append invariants (design Decision 6): each
 * patch under `faults/` removes one rule of the protocol inside a
 * staged copy of the engine, and the same check that passes against
 * the checkout's door must fail against the copy with the named
 * discrepancy. The check itself is `fault-check.ts`, run as a process
 * against whichever door copy it is pointed at.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { tempDirs } from "../../helpers/temp-dir.ts";
import { REPO_ROOT } from "./traces.ts";
import { withPatchedTree } from "./tree-patch.ts";

const mkTemp = tempDirs();
const CHECK = join(import.meta.dir, "fault-check.ts");
const LEGACY_CHECK = join(import.meta.dir, "fault-check-legacy.ts");
const DOOR = join(REPO_ROOT, "src", "core", "store-engine", "index.ts");

interface Verdict {
  readonly ok: boolean;
  readonly discrepancy?: string;
}

function runCheck(doorIndex: string, workDir: string, scenario: string): Verdict {
  const run = spawnSync(process.execPath, ["run", CHECK, doorIndex, workDir, scenario], {
    encoding: "utf8",
    timeout: 120_000,
  });
  const line = (run.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (line === "") {
    throw new Error(
      `fault check ${scenario} printed nothing (exit ${run.status}): ${run.stderr ?? ""}`,
    );
  }
  return JSON.parse(line) as Verdict;
}

function runLegacyCheck(treeRoot: string, workDir: string): Verdict {
  const run = spawnSync(process.execPath, ["run", LEGACY_CHECK, treeRoot, workDir], {
    encoding: "utf8",
    timeout: 120_000,
  });
  const line = (run.stdout ?? "").trim().split("\n").at(-1) ?? "";
  if (line === "") {
    throw new Error(`legacy fault check printed nothing (exit ${run.status}): ${run.stderr ?? ""}`);
  }
  return JSON.parse(line) as Verdict;
}

const SCENARIOS: ReadonlyArray<{
  readonly name: string;
  readonly patch: string;
  readonly file: string;
  readonly discrepancy: string;
}> = [
  {
    name: "unheld",
    patch: "unheld-batch.patch",
    file: "src/core/store-engine/append.ts",
    discrepancy: "unheld-input-written",
  },
  {
    name: "restart",
    patch: "restart-stamps.patch",
    file: "src/core/store-engine/clock.ts",
    discrepancy: "stamp-not-advanced-after-restart",
  },
  {
    name: "concurrent",
    patch: "concurrent-stamps.patch",
    file: "src/core/store-engine/clock.ts",
    discrepancy: "duplicate-stamp",
  },
  {
    name: "reply",
    patch: "reply-order.patch",
    file: "src/core/store-engine/append.ts",
    discrepancy: "reply-not-after-peer",
  },
  {
    name: "pending",
    patch: "pending-body.patch",
    file: "src/core/store-engine/scan.ts",
    discrepancy: "pending-treated-complete",
  },
  {
    name: "blob",
    patch: "blob-publication.patch",
    file: "src/core/store-engine/append.ts",
    discrepancy: "blob-missing",
  },
];

describe("seeded faults", () => {
  for (const scenario of SCENARIOS) {
    test(`${scenario.name}: clean door passes, patched copy fails as ${scenario.discrepancy}`, async () => {
      const cleanWork = mkTemp(`o2b-fault-clean-${scenario.name}-`);
      expect(runCheck(DOOR, cleanWork, scenario.name)).toEqual({ ok: true });

      const patch = readFileSync(join(import.meta.dir, "faults", scenario.patch), "utf8");
      const verdict = await withPatchedTree(
        {
          checkout: REPO_ROOT,
          entries: ["src/core/store-engine/index.ts"],
          resources: ["src/core/store/FORMAT.md"],
          patch,
        },
        (tree) => {
          expect(tree.files.has(scenario.file)).toBe(true);
          const work = mkTemp(`o2b-fault-${scenario.name}-`);
          return runCheck(tree.path("src/core/store-engine/index.ts"), work, scenario.name);
        },
      );
      expect(verdict).toEqual({ ok: false, discrepancy: scenario.discrepancy });
    }, 300_000);
  }

  test("blob through the legacy writer: clean passes, patched copy fails as blob-missing", async () => {
    const cleanWork = mkTemp("o2b-fault-legacy-clean-");
    expect(runLegacyCheck(REPO_ROOT, cleanWork)).toEqual({ ok: true });
    const patch = readFileSync(join(import.meta.dir, "faults", "blob-publication.patch"), "utf8");
    const verdict = await withPatchedTree(
      {
        checkout: REPO_ROOT,
        entries: [
          "src/core/store/appender.ts",
          "src/core/store/store-open.ts",
          "src/core/store/store-init.ts",
          "src/core/store/reader.ts",
        ],
        resources: ["src/core/store/FORMAT.md"],
        patch,
      },
      (tree) => {
        expect(tree.files.has("src/core/store-engine/append.ts")).toBe(true);
        const work = mkTemp("o2b-fault-legacy-blob-");
        return runLegacyCheck(tree.root, work);
      },
    );
    expect(verdict).toEqual({ ok: false, discrepancy: "blob-missing" });
  }, 300_000);
});
