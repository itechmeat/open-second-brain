/**
 * Stored embeddings cost money and a rebuild without them computes none, so
 * no step of a rebuild may lose the last index that holds them: an index
 * goes only when another sound one that stays holds at least as many. That
 * covers the previous indexes, before the swap and after it, and a damaged
 * live index. A rebuild that can free no name for the live index is refused
 * before it builds, because the embeddings of the build would be paid for
 * and thrown away.
 *
 * The states: `-` no file, `v4` a sound index with 4 stored embeddings,
 * `c4` a damaged one whose 4 can still be counted, `g` a file nobody can
 * read. A state is written as live, `.bak`, `.old`.
 */
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openSearch } from "../../../src/core/search/index.ts";
import { closeDatabase } from "../../../src/core/sqlite-close.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

const { indexVault, reindexVault, setAsideParkedIndex, Store } = await openSearch().groups(
  "index",
  "setAside",
  "store",
);

const NAMES = ["", ".bak", ".old"] as const;
const KINDS = ["-", "v0", "v2", "c2", "g"] as const;
type Kind = (typeof KINDS)[number];

const OLD_SCHEMA = "UPDATE index_state SET value = '1' WHERE key = 'schema_version'";
const PAGE = 4096;

let images: string;
let dbPath: string;
let cfg: ReturnType<typeof makeConfig>;
let cleanup: () => void;

beforeAll(async () => {
  let vault: string;
  ({ vault, dbPath, cleanup } = createTempVault("stored-embeddings"));
  cfg = makeConfig({ vault, dbPath });
  for (let i = 0; i < 4; i++) {
    writeMd(vault, `n${i}.md`, `# Note ${i}\n\n${"Words of a note. ".repeat(80)}\n`);
  }
  images = join(dirname(dbPath), "..", "images");
  mkdirSync(images, { recursive: true });
  await indexVault({ ...cfg, dbPath: image("v0") });
  for (const count of [2, 4]) {
    copyFileSync(image("v0"), image(`v${count}`));
    change(
      image(`v${count}`),
      "INSERT INTO embeddings(chunk_id, model, dimension, embedding_hash, created_at, updated_at) " +
        `SELECT id, 'probe', 4, 'h', '', '' FROM chunks LIMIT ${count}`,
    );
  }
  for (const count of [0, 2, 4]) spoil(image(`v${count}`), image(`c${count}`), count);
  writeFileSync(image("g"), "only bytes, no database. ".repeat(400));
});
afterAll(() => cleanup());
beforeEach(() => place("-", "-", "-"));

function image(name: string): string {
  return join(images, name);
}

function change(path: string, sql: string): void {
  const db = new Database(path, { readwrite: true });
  try {
    db.exec(sql);
  } finally {
    closeDatabase(db);
  }
}

function readFrom<T>(path: string, sql: string): T | null {
  const db = new Database(path, { readonly: true });
  try {
    return db.query<T, []>(sql).get();
  } catch {
    return null;
  } finally {
    closeDatabase(db);
  }
}

function vectorsIn(path: string): number | null {
  return readFrom<{ n: number }>(path, "SELECT count(*) AS n FROM embeddings")?.n ?? null;
}

function isSound(path: string): boolean {
  const verdict = readFrom<{ quick_check: string }>(path, "PRAGMA quick_check(1)");
  return verdict?.quick_check === "ok";
}

/** A copy that opens and still counts its embeddings, and fails its check. */
function spoil(from: string, to: string, vectors: number): void {
  const good = readFileSync(from);
  for (let page = Math.floor(good.length / PAGE / 2); page > 2; page--) {
    const bad = Buffer.from(good);
    bad.fill(0xa5, page * PAGE, (page + 1) * PAGE);
    writeFileSync(to, bad);
    const opens = readFrom(to, "SELECT value FROM index_state WHERE key = 'schema_version'");
    if (opens !== null && vectorsIn(to) === vectors && !isSound(to)) return;
  }
  throw new Error("no page spoils the index in this way");
}

/** Start from these files at the live path, `.bak` and `.old`, and no others. */
function place(...state: [string, string, string]): void {
  rmSync(dirname(dbPath), { recursive: true, force: true });
  mkdirSync(dirname(dbPath), { recursive: true });
  for (const [i, kind] of state.entries()) {
    if (kind !== "-") copyFileSync(image(kind), dbPath + NAMES[i]);
  }
}

interface Holdings {
  /** The most embeddings one sound index holds. */
  readonly sound: number;
  /** The same over every index that can be counted. */
  readonly counted: number;
  readonly unreadable: number;
}

/** What is there, the indexes that were set aside included. */
function holdings(): Holdings {
  const aside = join(dirname(dbPath), "set-aside");
  const paths = [
    ...NAMES.map((name) => dbPath + name).filter((path) => existsSync(path)),
    ...(existsSync(aside) ? fs.readdirSync(aside, { recursive: true, encoding: "utf8" }) : [])
      .filter((name) => /\.(bak|old)$/.test(name))
      .map((name) => join(aside, name)),
  ];
  let [sound, counted, unreadable] = [0, 0, 0];
  for (const path of paths) {
    const vectors = vectorsIn(path);
    if (vectors === null) unreadable += 1;
    else {
      counted = Math.max(counted, vectors);
      if (vectors > sound && isSound(path)) sound = vectors;
    }
  }
  return { sound, counted, unreadable };
}

interface Outcome {
  readonly refusal: string | null;
  /** Whether the rebuild got as far as building, which is where embeddings are paid for. */
  readonly built: boolean;
}

async function rebuild(): Promise<Outcome> {
  let built = false;
  try {
    await reindexVault(cfg, {
      onProgress: (event) => {
        if (event.stage === "walk") built = true;
      },
    });
    return { refusal: null, built };
  } catch (err) {
    return { refusal: (err as Error).message, built };
  }
}

/** The parked name a refusal tells the user to set aside. */
function advised(refusal: string | null): "bak" | "old" {
  const name = /o2b search set-aside (bak|old) --apply/.exec(refusal ?? "")?.[1];
  if (name !== "bak" && name !== "old") throw new Error(`no command in: ${refusal}`);
  return name;
}

/** Follow every refusal until a rebuild succeeds, calling `after` once a step. */
async function rebuildAsAdvised(after: (step: string) => void): Promise<void> {
  for (let round = 0; round < 4; round++) {
    // eslint-disable-next-line no-await-in-loop
    const { refusal, built } = await rebuild();
    after(`rebuild ${round}: ${refusal ?? "ok"}`);
    if (refusal === null) return;
    // Refused with nothing in the way of a swap: that has to be said before the build.
    expect(built).toBe(false);
    const now = new Date(Date.UTC(2026, 0, 1, 0, 0, round));
    // eslint-disable-next-line no-await-in-loop
    await setAsideParkedIndex(dbPath, advised(refusal), true, now);
    after("set aside");
  }
  throw new Error("no rebuild succeeded");
}

/** From one state: a rebuild whose move of `<index><failing>` fails, then rebuilds as advised. */
async function losesNothing(state: [Kind, Kind, Kind], failing: "" | ".new"): Promise<void> {
  place(...state);
  const steps: string[] = [state.join(", ")];
  let before = holdings();
  const nothingLost = (step: string): void => {
    steps.push(step);
    const now = holdings();
    const lost =
      now.sound < before.sound ||
      now.counted < before.counted ||
      now.unreadable < before.unreadable;
    expect({ steps, lost, before, now }).toEqual({ steps, lost: false, before, now });
    before = now;
  };

  const realRename = fs.renameSync;
  const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (String(from) === dbPath + failing) {
      throw Object.assign(new Error("simulated EIO"), { code: "EIO" });
    }
    realRename(from, to);
  });
  try {
    await rebuild();
  } finally {
    spy.mockRestore();
  }
  nothingLost(`rebuild that cannot move ${failing || "the live index"}`);
  await rebuildAsAdvised(nothingLost);
}

for (const live of KINDS) {
  test(`no step loses the last sound or countable stored embeddings, live index ${live}`, async () => {
    for (const [i, bak] of KINDS.entries()) {
      for (const [j, old] of KINDS.entries()) {
        // eslint-disable-next-line no-await-in-loop
        await losesNothing([live, bak, old], (i + j) % 2 === 0 ? "" : ".new");
      }
    }
  }, 60_000);
}

test("a previous index whose removal failed does not stand in for the other one", async () => {
  place("v2", "v2", "-");
  const realUnlink = fs.unlinkSync;
  const spy = spyOn(fs, "unlinkSync").mockImplementation((path) => {
    if (String(path) === `${dbPath}.bak`) {
      throw Object.assign(new Error("simulated EIO"), { code: "EIO" });
    }
    realUnlink(path);
  });
  try {
    await reindexVault(cfg);
  } finally {
    spy.mockRestore();
  }
  expect(vectorsIn(`${dbPath}.old`)).toBe(2);
});

for (const [name, bak, old, alter] of [
  ["a sound live index", "c4", "v2", ""],
  ["a live index of an older schema", "c4", "v2", OLD_SCHEMA],
  ["a live index nobody can count", "v2", "g", `${OLD_SCHEMA}; DROP TABLE embeddings`],
] as const) {
  test(`a rebuild that can free no name beside ${name} is refused before it builds`, async () => {
    place("v0", bak, old);
    if (alter !== "") change(dbPath, alter);

    const { refusal, built } = await rebuild();
    expect(refusal).toContain("found earlier indexes parked at both");
    expect(built).toBe(false);
    expect(existsSync(`${dbPath}.new`)).toBe(false);

    await setAsideParkedIndex(dbPath, advised(refusal), true);
    expect(await rebuild()).toEqual({ refusal: null, built: true });
  });
}

test("a damaged live index of an older schema does not stand in for a previous one", async () => {
  place("c4", "v2", "g");
  change(dbPath, OLD_SCHEMA);
  expect(vectorsIn(dbPath)).toBe(4);

  expect((await rebuild()).refusal).toContain(".old could not be read");
  expect(vectorsIn(`${dbPath}.bak`)).toBe(2);
});

test("a damaged live index in WAL mode, as searches leave it, is replaced by a previous one", async () => {
  // Only putting `.old` back over the live index frees a name here.
  place("c0", "g", "v2");
  change(dbPath, "PRAGMA journal_mode = WAL");

  expect(await rebuild()).toEqual({ refusal: null, built: true });
  expect(vectorsIn(`${dbPath}.old`)).toBe(2);
});

test("a search that has a damaged live index open at the swap is waited for", async () => {
  place("c0", "g", "v2");
  let search: Database | null = null;
  await reindexVault(cfg, {
    onProgress: (event) => {
      if (event.stage !== "swap" || search !== null) return;
      search = new Database(dbPath, { readwrite: true });
      search.exec("PRAGMA journal_mode = WAL");
      search.query("SELECT count(*) FROM index_state").get();
      setTimeout(() => closeDatabase(search), 200);
    },
  });

  expect(search).not.toBeNull();
  expect(vectorsIn(`${dbPath}.old`)).toBe(2);
  const store = await Store.open(cfg, { mode: "read" });
  try {
    expect(store.listDocuments().size).toBe(4);
  } finally {
    await store.close();
  }
});

test("a rebuild that keeps two previous indexes says that the next one needs a free name", async () => {
  place("c4", "v2", "-");
  const kept = (await reindexVault(cfg)).keptParkedIndexes ?? [];

  expect(kept.map((p) => [p.vectors, p.reason]).toSorted()).toEqual([
    [2, "richer"],
    [4, "richer"],
  ]);
  const { refusal } = await rebuild();
  for (const p of kept) {
    expect(p.release).toContain("the next rebuild is refused while both");
    expect(advised(p.release)).toBe(advised(refusal));
  }
});
