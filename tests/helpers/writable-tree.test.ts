/**
 * `makeTreeWritable` (`tests/helpers/writable-tree.ts`): every file and
 * folder of the tree that lacks its owner write bit gets it back, a file
 * that has it keeps its mode, and a symbolic link is left as it is, its
 * target included.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, lstatSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CHMOD_CANNOT_DENY } from "./platform.ts";
import { tempDirs } from "./temp-dir.ts";
import { makeTreeWritable } from "./writable-tree.ts";

const mkTemp = tempDirs();
const mode = (path: string): number => lstatSync(path).mode & 0o777;

describe("makeTreeWritable", () => {
  // The modes asserted here are POSIX modes; where chmod cannot deny they do not exist.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "gives the owner write bit back to every read-only file and folder under the root",
    () => {
      const parent = mkTemp("osb-writable-tree-");
      mkdirSync(join(parent, "vault", "o2b-memory"), { recursive: true });
      const page = join(parent, "vault", "o2b-memory", "pulse.md");
      const note = join(parent, "vault", "note.md");
      const folder = join(parent, "vault", "o2b-memory");
      writeFileSync(page, "read-only page");
      writeFileSync(note, "writable page");
      chmodSync(page, 0o444);
      chmodSync(folder, 0o555);
      chmodSync(note, 0o644);

      makeTreeWritable(parent);

      expect({ page: mode(page), folder: mode(folder), note: mode(note) }).toEqual({
        page: 0o644,
        folder: 0o755,
        note: 0o644,
      });
    },
  );

  // The modes asserted here are POSIX modes; where chmod cannot deny they do not exist.
  test.skipIf(CHMOD_CANNOT_DENY)("leaves a symbolic link alone, its target included", () => {
    const parent = mkTemp("osb-writable-tree-");
    const target = join(parent, "target.txt");
    const link = join(parent, "link.txt");
    writeFileSync(target, "target");
    chmodSync(target, 0o444);
    symlinkSync(target, link);
    try {
      makeTreeWritable(link);
      expect(mode(target)).toBe(0o444);
    } finally {
      chmodSync(target, 0o644);
    }
  });
});
