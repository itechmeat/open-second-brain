/**
 * An interactive `doctor --repair --apply` whose preview shows nothing asks
 * for no approval, so its apply may write nothing: what a concurrent writer
 * leaves between the two passes waits for the next run.
 */

import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cmdBrainDoctor } from "../../src/cli/brain/verbs/doctor.ts";
import * as door from "../../src/core/brain/doctor/index.ts";

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "o2b-doctor-empty-preview-"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

test("a finding that appears after an empty preview is not repaired without approval", async () => {
  const vault = join(base, "vault");
  const runs = join(vault, "Brain", "log", "dream-runs");
  mkdirSync(runs, { recursive: true });
  const record = join(runs, "run-late.jsonl");
  const started =
    JSON.stringify({ phase: "started", at: "2026-07-18T00:00:00.000Z", run_id: "run-late" }) + "\n";

  // The concurrent writer: its unfinished run lands once the preview is drawn.
  const open = door.openDoctor;
  const passes: Array<{ dryRun: boolean; applied: number }> = [];
  const spy = spyOn(door, "openDoctor").mockImplementation(() => {
    const handle = open();
    return {
      ...handle,
      async repair() {
        const { applyRepair } = await handle.repair();
        return {
          applyRepair: (...args: Parameters<typeof applyRepair>) => {
            const outcome = applyRepair(...args);
            passes.push({ dryRun: outcome.dryRun, applied: outcome.applied.length });
            if (outcome.dryRun) writeFileSync(record, started, "utf8");
            return outcome;
          },
        };
      },
    };
  });
  const stdin = process.stdin as unknown as { isTTY?: boolean };
  const saved = stdin.isTTY;
  Object.defineProperty(stdin, "isTTY", { value: true, configurable: true });
  const out = spyOn(process.stdout, "write").mockImplementation(() => true);
  try {
    expect(await cmdBrainDoctor(["--vault", vault, "--repair", "--apply"])).toBe(0);
  } finally {
    out.mockRestore();
    spy.mockRestore();
    Object.defineProperty(stdin, "isTTY", { value: saved, configurable: true });
  }

  expect(passes).toEqual([
    { dryRun: true, applied: 0 },
    { dryRun: false, applied: 0 },
  ]);
  expect(readFileSync(record, "utf8")).toBe(started);
});
