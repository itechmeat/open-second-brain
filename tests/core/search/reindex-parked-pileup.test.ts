/**
 * Both parked names taken and a live index that cannot decide between
 * them: searches that never let go of it, an older schema, a damaged file.
 * No rebuild is refused for good over that, and the previous indexes never
 * grow past the two names. A previous index goes before the swap only when
 * the index the rebuild built is proven whole and another whole index that
 * stays where it is holds at least as many stored embeddings: the built one
 * is thrown away when the swap fails, and embeddings cost money.
 */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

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

const OLD_SCHEMA = "UPDATE index_state SET value = '1' WHERE key = 'schema_version'";

/** A rebuild whose new index holds an embedding for both notes, as one that computes them does. */
function reindexWithVectors(): ReturnType<typeof reindexVault> {
  let given = false;
  return reindexVault(cfg, {
    onProgress: (event) => {
      if (event.stage !== "swap" || given) return;
      given = true;
      withVectors(`${dbPath}.new`, 2);
    },
  });
}

for (const [richer, other] of [
  [".bak", ".old"],
  [".old", ".bak"],
] as const) {
  test(`a swap that fails has not cost the stored embeddings at ${richer}`, async () => {
    copyFileSync(dbPath, dbPath + richer);
    withVectors(dbPath + richer, 2);
    copyFileSync(dbPath, dbPath + other);
    change(dbPath, OLD_SCHEMA);

    const realRename = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from) === dbPath) throw Object.assign(new Error("simulated EIO"), { code: "EIO" });
      realRename(from, to);
    });
    try {
      await expect(reindexWithVectors()).rejects.toThrow("simulated EIO");
    } finally {
      spy.mockRestore();
    }

    expect(vectorsIn(dbPath + richer)).toBe(2);
    // The next rebuild computes none and keeps them all the same.
    await reindexVault(cfg);
    expect(vectorsIn(dbPath + richer)).toBe(2);
  });
}

/** Kill a rebuild before this step of its swap; the step's name, once nothing was lost. */
async function killedAt(step: number): Promise<string> {
  const brain = createTempVault(`parked-kill-${step}`);
  const own = makeConfig({ vault: brain.vault, dbPath: brain.dbPath });
  try {
    writeMd(brain.vault, "a.md", "# Herons\n\nGrey herons wade in shallow water.\n");
    writeMd(brain.vault, "b.md", "# Egrets\n\nLittle egrets fish at dawn.\n");
    await indexVault(own);
    copyFileSync(own.dbPath, `${own.dbPath}.bak`);
    withVectors(`${own.dbPath}.bak`, 2);
    copyFileSync(own.dbPath, `${own.dbPath}.old`);
    change(own.dbPath, OLD_SCHEMA);

    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "fixtures", "killed-rebuild.ts"),
        brain.vault,
        own.dbPath,
        String(step),
      ],
      { env: { ...process.env }, stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    const at = (await new Response(child.stdout).text()).trim();
    await child.exited;
    // The dead process holds no lock any more.
    rmSync(`${own.dbPath}.lock`, { recursive: true, force: true });

    const richest = (): number =>
      Math.max(
        ...["", ".bak", ".old"]
          .filter((s) => existsSync(own.dbPath + s))
          .map((s) => vectorsIn(own.dbPath + s)),
      );
    expect([step, at, richest()]).toEqual([step, at, 2]);
    await reindexVault(own);
    expect([step, at, richest()]).toEqual([step, at, 2]);
    return at;
  } finally {
    brain.cleanup();
  }
}

test("a rebuild killed at any step of its swap has not cost the stored embeddings", async () => {
  const steps: string[] = [];
  while (steps.at(-1) !== "finished") {
    // eslint-disable-next-line no-await-in-loop
    steps.push(...(await Promise.all([0, 1, 2, 3].map((n) => killedAt(steps.length + n)))));
  }
  // Not vacuous: one kill came after the removal and before the move of the live index.
  expect(steps).toContain("unlink .old");
  expect(steps).toContain("rename live");
  expect(steps.indexOf("unlink .old")).toBeLessThan(steps.indexOf("rename live"));
}, 60_000);

test("the live index can be what makes a previous one superfluous while searches read it", async () => {
  withVectors(dbPath, 2);
  copyFileSync(dbPath, `${dbPath}.bak`);
  change(
    `${dbPath}.bak`,
    "DELETE FROM embeddings WHERE rowid = (SELECT max(rowid) FROM embeddings)",
  );
  const unreadable = Buffer.from("only bytes, no database. ".repeat(400));
  writeFileSync(`${dbPath}.old`, unreadable);

  await underConstantReads(async () => {
    await reindexVault(cfg);
  });

  // The live index with both embeddings took the name of the one with fewer.
  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
  expect(readFileSync(`${dbPath}.old`).equals(unreadable)).toBe(true);
});

test("a previous index nothing else can stand in for is not removed before the swap", async () => {
  copyFileSync(dbPath, `${dbPath}.bak`);
  withVectors(`${dbPath}.bak`, 2);
  const unreadable = Buffer.from("only bytes, no database. ".repeat(400));
  writeFileSync(`${dbPath}.old`, unreadable);
  // A live index whose embeddings cannot be counted and that no check calls damaged.
  change(dbPath, `${OLD_SCHEMA}; DROP TABLE embeddings`);

  await expect(reindexWithVectors()).rejects.toMatchObject({
    code: "INDEX_LOCKED",
    message: expect.stringMatching(
      /\.old could not be read.*set it aside with: o2b search set-aside old --apply/,
    ),
  });
  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
  expect(readFileSync(`${dbPath}.old`).equals(unreadable)).toBe(true);

  // What the command does: the file leaves the name, and the rebuild goes on.
  renameSync(`${dbPath}.old`, join(vault, "set-aside.sqlite"));
  await reindexVault(cfg);
  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
  expect(await readDocuments()).toEqual(["a.md", "b.md"]);
});

test("a damaged index does not stand in for another one, however much it holds", async () => {
  for (let i = 0; i < 40; i++) {
    writeMd(vault, `n${i}.md`, `# Note ${i}\n\n${"Words of a note. ".repeat(80)}\n`);
  }
  await indexVault(cfg);
  copyFileSync(dbPath, `${dbPath}.bak`);
  withVectors(`${dbPath}.bak`, 1);
  copyFileSync(dbPath, `${dbPath}.old`);
  withVectors(`${dbPath}.old`, 2);
  // Later pages are spoiled: the count still reads, a scan fails.
  const file = openSync(`${dbPath}.old`, "r+");
  const middle = Math.floor(statSync(`${dbPath}.old`).size / 2 / 4096) * 4096;
  writeSync(file, Buffer.alloc(8192, 0xa5), 0, 8192, middle);
  closeSync(file);
  expect(vectorsIn(`${dbPath}.old`)).toBe(2);
  change(dbPath, OLD_SCHEMA);

  await expect(reindexVault(cfg)).rejects.toMatchObject({
    code: "INDEX_LOCKED",
    message: expect.stringMatching(
      /no other index there that passes its check.*set-aside old --apply \(or: o2b search set-aside bak --apply\)/,
    ),
  });
  expect(vectorsIn(`${dbPath}.bak`)).toBe(1);
  expect(vectorsIn(`${dbPath}.old`)).toBe(2);
});

test("nothing parked is removed while the new index is not proven whole", async () => {
  copyFileSync(dbPath, `${dbPath}.bak`);
  copyFileSync(dbPath, `${dbPath}.old`);
  const before = [".bak", ".old"].map((s) => readFileSync(dbPath + s));

  await underConstantReads(async () => {
    const realQuery = Database.prototype.query;
    let swapping = false;
    // The disk fails every scan of the new index before its swap.
    const spy = spyOn(Database.prototype, "query").mockImplementation(function (
      this: Database,
      sql: string,
    ) {
      if (swapping && this.filename.endsWith(".new") && sql.startsWith("PRAGMA quick_check")) {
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
        message: expect.stringMatching(/parked at both.*the new index could not be proven whole/),
      });
    } finally {
      spy.mockRestore();
    }
  });

  expect([".bak", ".old"].map((s) => readFileSync(dbPath + s))).toEqual(before);
  expect(await readDocuments()).toEqual(["a.md", "b.md"]);
});

for (const [name, spoil] of [
  ["of an older schema", () => change(dbPath, OLD_SCHEMA)],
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

test("an empty file once left at the index is not kept as an index nobody can read", async () => {
  copyFileSync(dbPath, `${dbPath}.bak`);
  withVectors(`${dbPath}.bak`, 2);
  writeFileSync(dbPath, "");

  await reindexVault(cfg);
  expect(parked()).toEqual([".bak"]);

  // The same with both names taken by an earlier release.
  writeFileSync(`${dbPath}.old`, "");
  await reindexVault(cfg);
  expect(parked()).toEqual([".bak"]);
  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
});
