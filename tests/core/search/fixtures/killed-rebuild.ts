/**
 * A rebuild that dies at a chosen step of its swap, for the tests of what a
 * kill may cost. The new index gets stored embeddings of its own, as from a
 * rebuild that computes them.
 *
 * Usage: bun killed-rebuild.ts <vault> <index> <step>
 *
 * A step is a file operation on the index or a previous one, counted from
 * zero at the swap. Prints the one it was killed before, or `finished`.
 */
import { spyOn } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";

import { openSearch } from "../../../../src/core/search/index.ts";
import { closeDatabase } from "../../../../src/core/sqlite-close.ts";
import { makeConfig } from "../../../helpers/search-fixtures.ts";

const [vault, dbPath, step] = process.argv.slice(2);
if (vault === undefined || dbPath === undefined || step === undefined) {
  throw new Error("usage: killed-rebuild.ts <vault> <index> <step>");
}
const { reindexVault } = await openSearch().groups("index");

let swapping = false;
let seen = 0;
function beforeStep(kind: string, path: string): void {
  if (!swapping || !path.startsWith(dbPath!)) return;
  if (seen++ !== Number(step)) return;
  fs.writeSync(1, `${kind} ${path.slice(dbPath!.length) || "live"}\n`);
  process.kill(process.pid, "SIGKILL");
  // The kill of the own process is not immediate everywhere.
  Bun.sleepSync(30_000);
}
const { renameSync, unlinkSync } = fs;
spyOn(fs, "renameSync").mockImplementation((from, to) => {
  beforeStep("rename", String(from));
  renameSync(from, to);
});
spyOn(fs, "unlinkSync").mockImplementation((path) => {
  beforeStep("unlink", String(path));
  unlinkSync(path);
});

await reindexVault(makeConfig({ vault, dbPath }), {
  onProgress: (event) => {
    if (event.stage !== "swap" || swapping) return;
    const db = new Database(`${dbPath}.new`, { readwrite: true });
    db.exec(
      "INSERT INTO embeddings(chunk_id, model, dimension, embedding_hash, created_at, updated_at) " +
        "SELECT id, 'probe', 4, 'h', '', '' FROM chunks",
    );
    closeDatabase(db);
    swapping = true;
  },
});
fs.writeSync(1, "finished\n");
process.exit(0);
