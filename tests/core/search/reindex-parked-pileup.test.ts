/**
 * Both parked names taken and a live index that cannot decide between
 * them: searches that never let go of it, an older schema, a damaged file.
 * No rebuild is refused for good over that, and the previous indexes never
 * grow past the two names. What decides is the index the rebuild built,
 * proven whole before anything parked is removed.
 */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

import { openSearch } from "../../../src/core/search/index.ts";
import { closeDatabase } from "../../../src/core/sqlite-close.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

const { indexVault, reindexVault, Store } = await openSearch().groups("index", "store");

let vault: string;
let dbPath: string;
let cfg: ReturnType<typeof makeConfig>;
let cleanup: () => void;

beforeEach(async () => {
  ({ vault, dbPath, cleanup } = createTempVault("parked-pileup"));
  cfg = makeConfig({ vault, dbPath });
  writeMd(vault, "a.md", "# Herons\n\nGrey herons wade in shallow water.\n");
  writeMd(vault, "b.md", "# Egrets\n\nLittle egrets fish at dawn.\n");
  await indexVault(cfg);
});
afterEach(() => cleanup());

function parked(): string[] {
  return [".bak", ".old"].filter((suffix) => existsSync(dbPath + suffix));
}

async function readDocuments(): Promise<string[]> {
  const store = await Store.open(cfg, { mode: "read" });
  try {
    return [...store.listDocuments().keys()].toSorted();
  } finally {
    await store.close();
  }
}

function change(path: string, sql: string): void {
  const db = new Database(path, { readwrite: true });
  try {
    db.exec(sql);
  } finally {
    closeDatabase(db);
  }
}

/** Give the index at `path` this many stored embeddings. */
function withVectors(path: string, count: number): void {
  change(
    path,
    "INSERT INTO embeddings(chunk_id, model, dimension, embedding_hash, created_at, updated_at) " +
      `SELECT id, 'probe', 4, 'h', '', '' FROM chunks LIMIT ${count}`,
  );
}

function vectorsIn(path: string): number {
  const db = new Database(path, { readonly: true });
  try {
    return db.query<{ n: number }, []>("SELECT count(*) AS n FROM embeddings").get()!.n;
  } finally {
    closeDatabase(db);
  }
}

/**
 * Run `act` while some search has the live index open at every moment but
 * the renames of a swap: one starts before it, lets go right before the
 * index moves, and the next one opens the new index at once.
 */
async function underConstantReads(act: () => Promise<void>): Promise<void> {
  let search: Database | null = null;
  const start = (): void => {
    search = new Database(dbPath, { readwrite: true });
    search.exec("PRAGMA journal_mode = WAL");
    search.query("SELECT count(*) FROM documents").get();
  };
  const realRename = fs.renameSync;
  const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (String(from) === dbPath) closeDatabase(search);
    realRename(from, to);
    if (String(to) === dbPath) start();
  });
  start();
  try {
    await act();
  } finally {
    spy.mockRestore();
    closeDatabase(search);
  }
}

test("rebuilds in a row under constant reads all succeed and keep at most two previous indexes", async () => {
  await underConstantReads(async () => {
    const left: number[] = [];
    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line no-await-in-loop
      const stats = await reindexVault(cfg);
      // Not vacuous: the check of the new index after its swap never completes.
      expect(stats.swapUnverified).toContain("could not complete");
      left.push(parked().length);
    }
    expect(left).toEqual([1, 2, 2, 2, 2]);
  });
  expect(await readDocuments()).toEqual(["a.md", "b.md"]);

  // The first rebuild nobody reads beside clears both.
  await reindexVault(cfg);
  expect(parked()).toEqual([]);
});

test("the previous index with the most stored embeddings outlives rebuilds under constant reads", async () => {
  copyFileSync(dbPath, `${dbPath}.bak`);
  withVectors(`${dbPath}.bak`, 2);
  copyFileSync(dbPath, `${dbPath}.old`);
  withVectors(`${dbPath}.old`, 1);

  await underConstantReads(async () => {
    await reindexVault(cfg);
    await reindexVault(cfg);
  });

  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
});

test("nothing parked is removed while the new index is not proven whole", async () => {
  copyFileSync(dbPath, `${dbPath}.bak`);
  copyFileSync(dbPath, `${dbPath}.old`);
  const before = [".bak", ".old"].map((s) => readFileSync(dbPath + s));

  await underConstantReads(async () => {
    const realQuery = Database.prototype.query;
    let swapping = false;
    // From the swap on the disk fails every scan of the new index.
    const spy = spyOn(Database.prototype, "query").mockImplementation(function (
      this: Database,
      sql: string,
    ) {
      if (swapping && sql.startsWith("PRAGMA quick_check")) {
        throw Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR_READ" });
      }
      return realQuery.call(this, sql);
    } as typeof realQuery);
    try {
      const rebuild = reindexVault(cfg, {
        onProgress: (event) => {
          if (event.stage === "swap") swapping = true;
        },
      });
      await expect(rebuild).rejects.toMatchObject({
        code: "INDEX_LOCKED",
        message: expect.stringContaining("found earlier indexes parked at both"),
      });
    } finally {
      spy.mockRestore();
    }
  });

  expect([".bak", ".old"].map((s) => readFileSync(dbPath + s))).toEqual(before);
  expect(await readDocuments()).toEqual(["a.md", "b.md"]);
});

for (const [name, spoil] of [
  [
    "of an older schema",
    () => change(dbPath, "UPDATE index_state SET value = '1' WHERE key = 'schema_version'"),
  ],
  ["that is no database", () => writeFileSync(dbPath, "only bytes, no database. ".repeat(400))],
] as const) {
  test(`a brain that has both previous indexes and a live index ${name} rebuilds by itself`, async () => {
    copyFileSync(dbPath, `${dbPath}.bak`);
    copyFileSync(dbPath, `${dbPath}.old`);
    spoil();

    await reindexVault(cfg);

    expect(await readDocuments()).toEqual(["a.md", "b.md"]);
    expect(parked().length).toBeLessThan(2);
    await reindexVault(cfg);
  });
}

test("an empty file a search once left at the index is not kept as an index nobody can read", async () => {
  copyFileSync(dbPath, `${dbPath}.bak`);
  withVectors(`${dbPath}.bak`, 2);
  writeFileSync(dbPath, "");
  change(dbPath, "PRAGMA journal_mode = WAL");

  await reindexVault(cfg);
  expect(parked()).toEqual([".bak"]);

  // The same with both names taken by an earlier release.
  writeFileSync(`${dbPath}.old`, "");
  await reindexVault(cfg);
  expect(parked()).toEqual([".bak"]);
  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
});
