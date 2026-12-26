/**
 * A search in another process, for the tests of the index swap: it opens
 * the index, says so, and runs its first statement only when it is told to.
 *
 * Usage: bun swap-reader.ts <index> <signal prefix>
 *
 * Files under the prefix: `.opened` (this process, the index is open),
 * `.go` (the test, read now), `.read` (this process, what the read did, as
 * JSON), `.end` (the test, close and exit).
 */
import { Database } from "bun:sqlite";
import { existsSync, renameSync, writeFileSync } from "node:fs";

const [dbPath, prefix] = process.argv.slice(2);
if (dbPath === undefined || prefix === undefined) {
  throw new Error("usage: swap-reader.ts <index> <signal prefix>");
}

function waitFor(path: string): void {
  // A test that dies never signals: end rather than stay behind.
  const deadline = Date.now() + 30_000;
  while (!existsSync(path)) {
    if (Date.now() > deadline) process.exit(2);
    Bun.sleepSync(1);
  }
}

function attempt(run: () => unknown): string {
  try {
    run();
    return "ok";
  } catch (err) {
    return String((err as { code?: unknown }).code ?? err);
  }
}

const db = new Database(dbPath, { readwrite: true });
db.exec("PRAGMA busy_timeout = 100");
writeFileSync(`${prefix}.opened`, "");
waitFor(`${prefix}.go`);
const wal = attempt(() => db.exec("PRAGMA journal_mode = WAL"));
const read = attempt(() => db.query("SELECT count(*) FROM documents").get());
// Renamed in whole, so the test never reads half of it.
writeFileSync(`${prefix}.read.tmp`, JSON.stringify({ wal, read }));
renameSync(`${prefix}.read.tmp`, `${prefix}.read`);
waitFor(`${prefix}.end`);
db.close(true);
