/**
 * Preload of a child process: count every read of `_brain.yaml`, the
 * settings shards and the freeze marker the process makes, and write the
 * counts to the file `O2B_TEST_READ_COUNTS_TO` names when it exits.
 * Loaded with `bun --preload tests/helpers/read-counter-preload.ts <script>`.
 */
import { setSystemTime } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  emptyCounts,
  installReadCounter,
  RACY_WINDOW_PASSED_MS,
  READ_COUNTS_FILE_ENV,
  READ_COUNTS_SETTLE_ENV,
} from "./read-counter.ts";

const target = process.env[READ_COUNTS_FILE_ENV];
if (target !== undefined && target !== "") {
  if (process.env[READ_COUNTS_SETTLE_ENV] !== undefined) {
    setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
  }
  const counts = emptyCounts();
  installReadCounter((kind) => {
    counts[kind] += 1;
  });
  process.on("exit", () => {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(counts), "utf8");
  });
}
