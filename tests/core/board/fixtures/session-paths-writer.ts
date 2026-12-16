/**
 * One writer of the many-process test of the index of transcript paths
 * (change session-log-profiles, review round 1, finding 3). Once loaded it
 * touches `<barrier>/<label>.ready`, polls every millisecond until the
 * parent creates `<barrier>/go` (released only when every writer is ready,
 * so no writer can finish before the others start), then keeps `count`
 * sessions of its own (`<label>-<n>`) in the index, one write each, as a
 * hook would, with a budget long enough that no write is skipped, and
 * prints how many writes answered `true`. A hard time budget ends the wait
 * if the barrier never opens.
 */
import { existsSync, writeFileSync } from "node:fs";
import { VIEW_TARGET_HOST } from "../../../../src/core/config.ts";
import { join } from "node:path";

import { recordSessionTranscriptPath } from "../../../../src/core/board/session-paths.ts";

const [storeId, storeRoot, vault, configPath, barrier, label, count] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
writeFileSync(join(barrier, `${label}.ready`), "ready");
const go = join(barrier, "go");
const deadline = Date.now() + 30_000;
while (!existsSync(go)) {
  if (Date.now() > deadline) {
    process.stdout.write("barrier timeout\n");
    process.exit(2);
  }
  Bun.sleepSync(1);
}
let written = 0;
const now = new Date("2026-11-15T10:00:00Z");
for (let i = 0; i < Number(count); i += 1) {
  if (
    recordSessionTranscriptPath(
      { storeId, storeRoot, vault, configPath, view: VIEW_TARGET_HOST },
      `${label}-${i}`,
      `/srv/claude/projects/p/${label}-${i}.jsonl`,
      now,
      { held: () => true, budgetMs: 20_000 },
    )
  ) {
    written += 1;
  }
}
process.stdout.write(`${written}\n`);
