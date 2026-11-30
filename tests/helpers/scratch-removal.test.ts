/**
 * The diagnostic a removal of a scratch folder that stays busy prints: it
 * names every entry still under the folder and which of them refuses to go.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "./platform.ts";
import { removalDiagnostic, removalOutcomeLine, removeScratchFolder } from "./scratch-removal.ts";

function twoEntries(): string {
  const folder = mkdtempSync(join(tmpdir(), "osb-scratch-removal-"));
  mkdirSync(join(folder, "inner"));
  writeFileSync(join(folder, "inner", "note.txt"), "x");
  writeFileSync(join(folder, "top.txt"), "y");
  return folder;
}

describe("the removal diagnostic of a scratch folder", () => {
  test("a folder with two entries: the block names both and says ok for each", async () => {
    const folder = twoEntries();
    try {
      const block = await removalDiagnostic(folder, "EBUSY");
      expect(block[0]).toBe(`removeScratch: EBUSY on ${folder}, entries left:`);
      expect(block.slice(1, 5)).toEqual([
        "d inner",
        "f inner/note.txt",
        "f top.txt",
        "single removals, deepest first:",
      ]);
      expect(block.slice(5, 8).toSorted()).toEqual(["ok inner", "ok inner/note.txt", "ok top.txt"]);
      expect(block[8]).toBe(`processes naming ${folder}:`);
      expect(block.length).toBeGreaterThan(9);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a folder that is gone already has no entries and nothing to remove", async () => {
    const folder = twoEntries();
    rmSync(folder, { recursive: true, force: true });
    const block = await removalDiagnostic(folder, "ENOENT");
    expect(block[0]).toBe(`removeScratch: ENOENT on ${folder}, entries left:`);
    expect(block).toContain("nothing left under it");
  });

  test("the final line says how long the removal took, or that it failed", () => {
    expect(removalOutcomeLine("/tmp/x", true, 1500, "EBUSY")).toBe(
      "removeScratch: /tmp/x removed after 1500 ms",
    );
    expect(removalOutcomeLine("/tmp/x", false, 15_000, "EBUSY")).toBe(
      "removeScratch: /tmp/x still there after 15000 ms, last error EBUSY",
    );
  });

  // The folder becomes removable while the diagnostic block runs (its
  // process listing is awaited): the outcome is then decided by the
  // removal attempt made right after the diagnostic, not by the error
  // caught before it, and that attempt is not delayed by a retry sleep.
  test.skipIf(IS_WINDOWS || CHMOD_CANNOT_DENY)(
    "a folder that became removable under the diagnostic is removed by the attempt that follows it",
    async () => {
      const folder = twoEntries();
      const inner = join(folder, "inner");
      chmodSync(inner, 0o500);
      const removal = removeScratchFolder(folder);
      // The first removal failed; the diagnostic is listing processes.
      chmodSync(inner, 0o700);
      const startedAt = Date.now();
      try {
        await removal;
        expect(existsSync(folder)).toBe(false);
        expect(Date.now() - startedAt).toBeLessThan(250);
      } finally {
        if (existsSync(inner)) chmodSync(inner, 0o700);
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );
});
