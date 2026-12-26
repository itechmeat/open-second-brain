import { test, expect, beforeEach, afterEach, setSystemTime, spyOn } from "bun:test";
import * as fs from "node:fs";
import {
  existsSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  indexRunOperations,
  indexVault,
  reindexVault,
  indexStatus,
  indexCheck,
  runIndex,
} from "../../../src/core/search/indexer.ts";
import { Store } from "../../../src/core/search/store.ts";
import { acquireWriterLockSync } from "../../../src/core/search/store/writer-lock.ts";
import { LATEST_SCHEMA_VERSION } from "../../../src/core/search/schema.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

let vault: string;
let dbPath: string;
let cleanup: () => void;

beforeEach(() => {
  const v = createTempVault("indexer");
  vault = v.vault;
  dbPath = v.dbPath;
  cleanup = v.cleanup;
});

afterEach(() => {
  setSystemTime();
  cleanup();
});

test("first index adds every file; second run reports unchanged", async () => {
  writeMd(vault, "a.md", "# A\n\nFirst note.");
  writeMd(vault, "sub/b.md", "# B\n\nSecond note.");
  const cfg = makeConfig({ vault, dbPath });

  const first = await indexVault(cfg);
  expect(first.added).toBe(2);
  expect(first.updated).toBe(0);
  expect(first.unchanged).toBe(0);
  expect(first.deleted).toBe(0);
  expect(first.chunksTotal).toBeGreaterThanOrEqual(2);

  const second = await indexVault(cfg);
  expect(second.added).toBe(0);
  expect(second.updated).toBe(0);
  expect(second.unchanged).toBe(2);
  expect(second.embeddingsComputed).toBe(0);
});

test("modifying a file produces an `updated` event and replaces chunks", async () => {
  const abs = writeMd(vault, "x.md", "# Old\n\noriginal content.");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);

  // Mutate content and mtime.
  writeFileSync(abs, "# New\n\nnew content that should be found.");
  const t = Date.now() / 1000 + 60;
  utimesSync(abs, t, t);

  const events: Array<{ path: string; kind: string }> = [];
  const stats = await indexVault(cfg, {
    onFile: (e) => events.push({ path: e.path, kind: e.kind }),
  });
  expect(stats.updated).toBe(1);
  expect(events.find((e) => e.path === "x.md")?.kind).toBe("updated");

  // The stale text is gone from FTS.
  const store = await Store.open(cfg, { mode: "read", loadVec: false });
  expect(store.keywordTopK('"original"', { limit: 5 }).length).toBe(0);
  expect(store.keywordTopK('"new"', { limit: 5 }).length).toBe(1);
  await store.close();
});

test("removing a file from disk produces a `deleted` event next run", async () => {
  writeMd(vault, "stays.md", "# A");
  const removed = writeMd(vault, "removed.md", "# B");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  rmSync(removed);

  const events: string[] = [];
  const stats = await indexVault(cfg, { onFile: (e) => events.push(`${e.kind}:${e.path}`) });
  expect(stats.deleted).toBe(1);
  expect(events).toContain("deleted:removed.md");

  const store = await Store.open(cfg, { mode: "read", loadVec: false });
  expect(store.listDocuments().size).toBe(1);
  await store.close();
});

test("indexStatus reports not initialised when index file is absent", async () => {
  const cfg = makeConfig({ vault, dbPath });
  const status = await indexStatus(cfg);
  expect(status.exists).toBe(false);
  expect(status.documents).toBe(0);
});

test("indexStatus reports accurate counts after an index run", async () => {
  writeMd(vault, "a.md", "# A\n\nbody");
  writeMd(vault, "b.md", "# B\n\nbody");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);

  const status = await indexStatus(cfg);
  expect(status.exists).toBe(true);
  expect(status.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
  expect(status.documents).toBe(2);
  expect(status.chunks).toBeGreaterThanOrEqual(2);
  expect(status.lastIndexedAt).toBeTruthy();
});

test("indexCheck reports vault readable, sqlite ok, fts ok", async () => {
  const cfg = makeConfig({ vault, dbPath });
  const report = await indexCheck(cfg);
  expect(report.vaultReadable).toBe(true);
  expect(report.indexDirWritable).toBe(true);
  expect(report.sqliteOk).toBe(true);
  expect(report.fts5Ok).toBe(true);
  expect(report.fatal.length).toBe(0);
});

test("reindexVault rebuilds atomically and leaves no second copy of the index", async () => {
  writeMd(vault, "a.md", "# A");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);

  expect(existsSync(dbPath)).toBe(true);
  expect(existsSync(dbPath + ".bak")).toBe(false);

  writeMd(vault, "b.md", "# B");
  const stats = await reindexVault(cfg);
  expect(stats.added).toBeGreaterThanOrEqual(2);
  expect(existsSync(dbPath)).toBe(true);
  // The previous index is parked at `.bak` only through the swap: once
  // the new one is live and verified, a keyword-only index holds nothing
  // the new one lacks, so the backup goes.
  expect(existsSync(dbPath + ".bak")).toBe(false);
  expect(existsSync(dbPath + ".new")).toBe(false);

  // Stats reflect the rebuilt index (2 docs from scratch).
  const status = await indexStatus(cfg);
  expect(status.documents).toBe(2);
});

test("reindexVault removes a .bak an earlier release left beside the index", async () => {
  writeMd(vault, "a.md", "# A");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  fs.copyFileSync(dbPath, dbPath + ".bak");

  await reindexVault(cfg);

  expect(existsSync(dbPath + ".bak")).toBe(false);
});

test("the rebuild's duration is its wall time, the wait for the writer lock included", async () => {
  writeMd(vault, "a.md", "# A");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  const HELD_MS = 600;
  const release = acquireWriterLockSync(dbPath);
  const timer = setTimeout(release, HELD_MS);
  try {
    const started = Date.now();
    const stats = await reindexVault(cfg);
    const wall = Date.now() - started;
    expect(stats.durationMs).toBeGreaterThanOrEqual(HELD_MS);
    expect(stats.durationMs).toBeLessThanOrEqual(wall);
  } finally {
    clearTimeout(timer);
  }
});

test("Store.open auto-restores from .bak when main file is missing", async () => {
  writeMd(vault, "a.md", "# A");
  const cfg = makeConfig({ vault, dbPath });
  await indexVault(cfg);
  // What a crash between the swap's two renames leaves: the previous
  // index at `.bak` and no live file.
  fs.renameSync(dbPath, dbPath + ".bak");
  expect(existsSync(dbPath + ".bak")).toBe(true);

  const status = await indexStatus(cfg);
  expect(status.exists).toBe(true);
});

test("UTF-8 only: invalid bytes record an error, do not crash the run", async () => {
  // Latin-1 high-byte content is not valid UTF-8 sequencing here.
  const bad = join(vault, "broken.md");
  writeFileSync(bad, Buffer.from([0xc3, 0x28])); // 0xc3 0x28 is invalid UTF-8 sequence
  writeMd(vault, "good.md", "valid content");
  const cfg = makeConfig({ vault, dbPath });

  const stats = await indexVault(cfg);
  expect(stats.added).toBe(1); // only good.md
  expect(stats.errors.some((e) => e.path === "broken.md")).toBe(true);
});

test("indexVault tolerates empty vault", async () => {
  const cfg = makeConfig({ vault, dbPath });
  const stats = await indexVault(cfg);
  expect(stats.added).toBe(0);
  expect(stats.chunksTotal).toBe(0);
});

test("mtime+size fastpath skips read; hash fallback detects same-content touch", async () => {
  writeMd(vault, "a.md", "# Hello World\n\nSome content here.");
  const cfg = makeConfig({ vault, dbPath });

  const first = await indexVault(cfg);
  expect(first.added).toBe(1);
  expect(first.unchanged).toBe(0);

  // Touch the file: change mtime without changing content.
  // The fastpath should NOT fire (mtime differs) but the hash
  // fallback should detect unchanged content.
  const p = join(vault, "a.md");
  const future = new Date(Date.now() + 100_000);
  utimesSync(p, future, future);

  const second = await indexVault(cfg);
  // mtime changed → fastpath miss → read+hash runs → same hash → unchanged
  expect(second.unchanged).toBe(1);
  expect(second.updated).toBe(0);
  expect(second.added).toBe(0);
});

test("a same-size edit saved in the second of the indexed version is re-indexed", async () => {
  // The index keeps the file's mtime in whole seconds. A same-size edit
  // saved in the same second as the indexed version (or the same tick of
  // a coarse volume clock) keeps both fields, so a row that young does
  // not take the fastpath (`fs-stamp.ts`, racily clean).
  writeMd(vault, "a.md", "# Hello World\n\nalpha content.");
  const p = join(vault, "a.md");
  const mtime = statSync(p).mtime;
  const cfg = makeConfig({ vault, dbPath });
  expect((await indexVault(cfg)).added).toBe(1);

  writeFileSync(p, "# Hello World\n\ngamma content.");
  utimesSync(p, mtime, mtime);
  const second = await indexVault(cfg);
  expect(second.updated).toBe(1);
  expect(second.unchanged).toBe(0);
});

test("a row proves the note only as of the moment the indexer looked, not when it wrote", async () => {
  // A run reads the note, then pauses for longer than the racy window
  // before it writes the row; a same-size edit lands in the same second
  // as the indexed version during the pause. A row stamped with its write
  // time would vouch for the old bytes; one stamped with the time the
  // walk observed the note does not.
  writeMd(vault, "b.md", "# Hello World\n\nalpha content.");
  const p = join(vault, "b.md");
  // The walker reads through the vault's real path: on macOS the temp
  // directory is a symlink (`/var` -> `/private/var`), so the read the
  // edit must land in is matched by its real path, not the joined one.
  const pReal = realpathSync(p);
  const second = Math.floor(Date.now() / 1000);
  utimesSync(p, second, second);
  const cfg = makeConfig({ vault, dbPath });
  const realRead = fs.readFileSync;
  let edited = false;
  const read = spyOn(fs, "readFileSync").mockImplementation(((
    path: unknown,
    ...rest: unknown[]
  ) => {
    const out = (realRead as (...a: unknown[]) => unknown)(path, ...rest);
    if ((String(path) === p || String(path) === pReal) && !edited) {
      edited = true;
      writeFileSync(p, "# Hello World\n\ngamma content.");
      utimesSync(p, second, second);
      setSystemTime(new Date(Date.now() + 3_000));
    }
    return out;
  }) as typeof fs.readFileSync);
  try {
    expect((await indexVault(cfg)).added).toBe(1);
  } finally {
    read.mockRestore();
  }
  expect(edited).toBe(true);
  const again = await indexVault(cfg);
  setSystemTime();
  expect(again.updated).toBe(1);
});

test("declaring vault.include_paths and reindexing PRUNES what is now out of scope", async () => {
  // No migration code exists for a narrowed scope, and none is needed:
  // the deletion sweep removes every document the walk no longer yields.
  // This asserts that rather than assuming it.
  writeMd(vault, "Brain/preferences/pref-a.md", "# A\n\nkeep me.");
  writeMd(vault, "Notes/idea.md", "# B\n\ndrop me.");
  writeMd(vault, "top.md", "# C\n\ndrop me too.");

  const before = makeConfig({ vault, dbPath });
  const first = await indexVault(before);
  expect(first.added).toBe(3);

  const after = makeConfig({ vault, dbPath, includePaths: ["Brain"] });
  const second = await indexVault(after);
  expect(second.added).toBe(0);
  expect(second.unchanged).toBe(1);
  expect(second.deleted).toBe(2);

  const store = await Store.open(after, { mode: "read", loadVec: false });
  expect([...store.listDocuments().keys()].toSorted()).toEqual(["Brain/preferences/pref-a.md"]);
  await store.close();
});

test("an index from before the fixed core loses its pages at the next run, without a rebuild", async () => {
  writeMd(vault, "Notes/idea.md", "# A\n\nkeep me.");
  writeMd(vault, ".ssh/notes.md", "# B\n\nhostmark.");
  symlinkSync(join(vault, ".ssh"), join(vault, "keys"), "junction");
  // What an older version built: only the four old names were left out, and a
  // link was judged by its name.
  const cfg = makeConfig({ vault, dbPath, ignorePaths: [".git"] });
  const older = { ...(await indexRunOperations()), admitToIndex: () => ({ admit: true }) };
  expect((await runIndex(cfg, older)).added).toBe(2);

  const next = await indexVault(cfg);

  expect(next).toMatchObject({ added: 0, updated: 0, unchanged: 1, deleted: 1 });
  const store = await Store.open(cfg, { mode: "read", loadVec: false });
  expect([...store.listDocuments().keys()]).toEqual(["Notes/idea.md"]);
  await store.close();
});
