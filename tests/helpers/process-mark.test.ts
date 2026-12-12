/**
 * The process mark is found by its value whatever characters the value
 * holds: a scratch directory under a temp path outside Latin-1 marks its
 * processes with that path.
 */
import { expect, test } from "bun:test";

import { markedProcesses, PROCESS_MARK_ENV } from "./process-mark.ts";

test.skipIf(process.platform !== "linux")(
  "a mark outside Latin-1 finds the process that carries it",
  async () => {
    // "œ" (U+0153) lies outside Latin-1: two bytes in UTF-8, mangled when read as Latin-1.
    const mark = `/tmp/cœur/o2b-mark-${process.pid}-${Date.now()}`;
    const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 10000)"], {
      env: { ...process.env, [PROCESS_MARK_ENV]: mark },
    });
    try {
      // Until the child has started, its environment is not yet its own.
      let found: number[] = [];
      for (let i = 0; i < 150 && found.length === 0; i++) {
        found = markedProcesses(mark).map((p) => p.pid);
        // oxlint-disable-next-line no-await-in-loop -- the look repeats until the child shows
        if (found.length === 0) await Bun.sleep(20);
      }
      expect(found).toEqual([child.pid]);
    } finally {
      child.kill();
      await child.exited;
    }
  },
);
