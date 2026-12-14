/**
 * The shared body of the derivation test files: every kept trace of one
 * group re-derives from its manifest entry with the pinned local Quint on
 * the TypeScript simulator and compares with the kept file as data before
 * anything replays it.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { assertSameTrace, parseItf } from "./itf.ts";
import { DERIVE_TEST_TIMEOUT_MS, deriveTrace, entriesOfGroup, TRACES_DIR } from "./traces.ts";

export function deriveGroup(group: string): void {
  test(
    `every ${group} trace gives exactly its kept trace`,
    async () => {
      const entries = entriesOfGroup(group);
      expect(entries.length).toBeGreaterThan(0);
      const fresh = await Promise.all(entries.map((entry) => deriveTrace(entry)));
      entries.forEach((entry, index) => {
        const kept = parseItf(readFileSync(join(TRACES_DIR, entry.file), "utf8"), entry.file);
        expect(() =>
          assertSameTrace(kept, parseItf(fresh[index]!, "fresh"), entry.file),
        ).not.toThrow();
        // Each kept trace is a run to its witness situation, so it ends in a violation of the witness.
        expect(kept.meta["status"]).toBe("violation");
      });
    },
    DERIVE_TEST_TIMEOUT_MS,
  );
}
