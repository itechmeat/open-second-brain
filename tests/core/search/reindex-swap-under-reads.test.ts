/**
 * The index swap while searches open and read the index.
 *
 * SQLite opens the main file first and creates its journals by name at the
 * first statement, after a check that the main file is still there. The
 * swap moves files under those names, so a search can be caught at two
 * points: between that check and the creation (its journals then appear at
 * the live path after the previous index has gone), and between the open
 * and the first statement (it then holds the previous index and finds the
 * journals of the new one). Both are placed here on purpose, with real
 * connections, so no test waits for luck.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { openSearch } from "../../../src/core/search/index.ts";
import { closeDatabase } from "../../../src/core/sqlite-close.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

const { indexVault, reindexVault, search, Store } = await openSearch().groups(
  "index",
  "search",
  "store",
);

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** Windows refuses to rename a file someone has open, so none of this can happen there. */
const posixTest = test.skipIf(process.platform === "win32");

const READER = join(import.meta.dir, "fixtures", "swap-reader.ts");

let vault: string;
let dbPath: string;
let cfg: ReturnType<typeof makeConfig>;
let cleanup: () => void;
let readers: SwapReader[];

beforeEach(async () => {
  ({ vault, dbPath, cleanup } = createTempVault("swap-reads"));
  cfg = makeConfig({ vault, dbPath });
  readers = [];
  writeMd(vault, "a.md", "# Herons\n\nGrey herons wade in shallow water.\n");
  await indexVault(cfg);
  writeMd(vault, "b.md", "# Egrets\n\nLittle egrets fish at dawn.\n");
});
afterEach(async () => {
  await Promise.all(readers.map((r) => r.end()));
  cleanup();
});

/** A search in a process of its own that has the index open (`fixtures/swap-reader.ts`). */
class SwapReader {
  readonly #prefix: string;
  readonly #child: Bun.Subprocess;

  constructor(name: string) {
    this.#prefix = join(vault, `reader-${name}`);
    this.#child = Bun.spawn([process.execPath, READER, dbPath, this.#prefix], {
      env: { ...process.env },
      stdout: "ignore",
      stderr: "inherit",
    });
    readers.push(this);
    this.#wait("opened");
  }

  /** Run the first statements now and return what they did. */
  read(): { wal: string; read: string } {
    writeFileSync(`${this.#prefix}.go`, "");
    this.#wait("read");
    return JSON.parse(readFileSync(`${this.#prefix}.read`, "utf8"));
  }

  async end(): Promise<void> {
    writeFileSync(`${this.#prefix}.go`, "");
    writeFileSync(`${this.#prefix}.end`, "");
    await this.#child.exited;
  }

  #wait(signal: string): void {
    const deadline = Date.now() + 20_000;
    while (!existsSync(`${this.#prefix}.${signal}`)) {
      if (Date.now() > deadline) throw new Error(`the reader never signalled ${signal}`);
      Bun.sleepSync(1);
    }
  }
}

/** Rebuild, running `act` right after the swap moved `<index><suffix>` to its parked name. */
async function reindexActingAfterMoveOf(suffix: string, act: () => void): Promise<void> {
  const realRename = fs.renameSync;
  let acted = false;
  const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
    realRename(from, to);
    if (acted || String(from) !== dbPath + suffix || String(to) !== `${dbPath}.bak${suffix}`)
      return;
    acted = true;
    act();
  });
  try {
    await reindexVault(cfg);
  } finally {
    spy.mockRestore();
    expect(acted).toBe(true);
  }
}

/**
 * Run `act` as if it had checked for the main file before the swap moved
 * it: the parked file has the live name too for as long as `act` runs.
 */
function withMainFileStillSeen<T>(act: () => T): T {
  linkSync(`${dbPath}.bak`, dbPath);
  try {
    return act();
  } finally {
    unlinkSync(dbPath);
  }
}

/**
 * Run `read`, and `act` in each of its first `times` opens: after SQLite
 * opened the file and before the first statement on it.
 */
async function actingAfterOpen<T>(
  times: number,
  act: (open: number, db: Database) => void,
  read: () => Promise<T>,
): Promise<T> {
  const realExec = Database.prototype.exec;
  const seen = new Set<Database>();
  const spy = spyOn(Database.prototype, "exec").mockImplementation(function (
    this: Database,
    ...args: Parameters<typeof realExec>
  ) {
    if (!seen.has(this) && seen.size < times) {
      seen.add(this);
      act(seen.size, this);
    }
    return realExec.apply(this, args);
  });
  try {
    return await read();
  } finally {
    spy.mockRestore();
    expect(seen.size).toBe(times);
  }
}

/** Build the new index beside the live one and return a swap that puts a copy of it in. */
async function preparedSwap(mode: "WAL" | "DELETE" = "DELETE"): Promise<(n: number) => void> {
  const next = join(vault, "next.sqlite");
  await indexVault({ ...cfg, dbPath: next });
  setJournalMode(next, mode);
  return (n) => {
    copyFileSync(next, `${next}-${n}`);
    renameSync(dbPath, `${dbPath}.gone-${n}`);
    renameSync(`${next}-${n}`, dbPath);
  };
}

async function readDocuments(): Promise<string[]> {
  const store = await Store.open(cfg, { mode: "read" });
  try {
    return [...store.listDocuments().keys()].toSorted();
  } finally {
    await store.close();
  }
}

/** The new index is live, whole and answers with both notes. */
async function expectNewIndexLive(): Promise<void> {
  expect(await readDocuments()).toEqual(["a.md", "b.md"]);
  const db = new Database(dbPath, { readwrite: true });
  try {
    expect(db.query("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
  } finally {
    closeDatabase(db);
  }
}

test("an indexing command refused by the lock of a killed rebuild leaves no file in the way", async () => {
  // What a rebuild killed between the renames of its swap leaves.
  renameSync(dbPath, `${dbPath}.bak`);
  mkdirSync(`${dbPath}.lock`);

  await expect(indexVault(cfg)).rejects.toMatchObject({ code: "INDEX_LOCKED" });
  expect(existsSync(dbPath)).toBe(false);

  rmdirSync(`${dbPath}.lock`);
  expect(await readDocuments()).toEqual(["a.md"]);
});

test("an indexing command that waited for the lock of a killed rebuild restores the previous index", async () => {
  renameSync(dbPath, `${dbPath}.bak`);
  mkdirSync(`${dbPath}.lock`);

  // Refused at once, the open waits a second and finds the lock gone.
  const opening = Store.open(cfg, { mode: "write" });
  await Bun.sleep(100);
  rmdirSync(`${dbPath}.lock`);
  const store = await opening;
  try {
    expect([...store.listDocuments().keys()]).toEqual(["a.md"]);
  } finally {
    await store.close();
  }
  expect(existsSync(`${dbPath}.bak`)).toBe(false);
});

function setJournalMode(path: string, mode: "WAL" | "DELETE"): void {
  const db = new Database(path, { readwrite: true });
  try {
    db.exec(`PRAGMA journal_mode = ${mode}`);
  } finally {
    closeDatabase(db);
  }
}

posixTest(
  "a search that creates its journals after the previous index has gone does not stop the swap",
  async () => {
    const holder = new SwapReader("holder");
    expect(holder.read()).toEqual({ wal: "ok", read: "ok" });
    const late = new SwapReader("late");
    let seen: unknown = null;
    let created: boolean[] = [];

    await reindexActingAfterMoveOf("-shm", () => {
      seen = withMainFileStillSeen(() => late.read());
      created = ["-wal", "-shm"].map((s) => existsSync(dbPath + s));
    });

    // Not vacuous: the late search did leave its journals at the live path.
    expect({ seen, created }).toEqual({ seen: { wal: "ok", read: "ok" }, created: [true, true] });
    await expectNewIndexLive();
  },
);

posixTest("no search changes the journal mode of the index while it is swapped out", async () => {
  const late = new SwapReader("late");
  let seen: unknown = null;
  let created: string[] = [];

  await reindexActingAfterMoveOf("", () => {
    seen = withMainFileStillSeen(() => late.read());
    created = ["-wal", "-shm", "-journal"].filter((s) => existsSync(dbPath + s));
  });

  // The switch would write a rollback journal at the live path; the read works.
  expect({ seen, created }).toEqual({ seen: { wal: "SQLITE_BUSY", read: "ok" }, created: [] });
  await expectNewIndexLive();
});

posixTest(
  "a search that opened the index before the swap and reads after it creates no file",
  async () => {
    setJournalMode(dbPath, "WAL");
    const late = new SwapReader("late");

    await reindexVault(cfg);
    const seen = late.read();

    // It reads on from the previous index, whose name is the new one's now.
    expect(seen).toEqual({ wal: "SQLITE_READONLY_DBMOVED", read: "ok" });
    expect(["-wal", "-shm", "-journal"].filter((s) => existsSync(dbPath + s))).toEqual([]);
    await expectNewIndexLive();
  },
);

posixTest("a journal that goes away while the swap removes it does not stop the swap", async () => {
  // A search that outstays the wait for the staging file keeps its journals there.
  let reader: Database | null = null;
  const realUnlink = fs.unlinkSync;
  const gone: string[] = [];
  const spy = spyOn(fs, "unlinkSync").mockImplementation((path) => {
    if (reader !== null && String(path).startsWith(`${dbPath}.new-`)) {
      // The search closes at this moment and removes the file itself.
      realUnlink(path);
      gone.push(String(path));
    }
    realUnlink(path);
  });
  try {
    await reindexVault(cfg, {
      onFile: () => {
        if (reader !== null) return;
        reader = new Database(`${dbPath}.new`, { readonly: true });
        reader.query("SELECT count(*) FROM index_state").get();
      },
    });
  } finally {
    spy.mockRestore();
    closeDatabase(reader);
  }
  expect(gone.length).toBeGreaterThan(0);
  await expectNewIndexLive();
});

posixTest("a journal with content at the live path stops the swap and is kept", async () => {
  // Its journals go with the previous index, so the one written after them stays.
  new SwapReader("holder").read();
  const content = "what a connection committed";
  const rebuild = reindexActingAfterMoveOf("-shm", () => writeFileSync(`${dbPath}-wal`, content));

  await expect(rebuild).rejects.toMatchObject({
    code: "INDEX_LOCKED",
    message: expect.stringContaining(`${dbPath}-wal appeared at the live path`),
  });
  expect(readFileSync(`${dbPath}-wal`, "utf8")).toBe(content);
  expect(existsSync(`${dbPath}.bak`)).toBe(true);
});

for (const mode of ["WAL", "DELETE"] as const) {
  posixTest(
    `a read open that a swap overtakes answers from the new index (previous index in ${mode} mode)`,
    async () => {
      const swap = await preparedSwap();
      setJournalMode(dbPath, mode);
      expect(await actingAfterOpen(1, swap, readDocuments)).toEqual(["a.md", "b.md"]);
    },
  );
}

posixTest("a read open that two swaps in a row overtake still answers", async () => {
  const swap = await preparedSwap();
  expect(await actingAfterOpen(2, swap, readDocuments)).toEqual(["a.md", "b.md"]);
});

posixTest(
  "a read open overtaken every time is refused, and a search answers all the same",
  async () => {
    // In WAL mode the overtaken connection itself notices nothing.
    const swap = await preparedSwap("WAL");
    await expect(actingAfterOpen(3, swap, readDocuments)).rejects.toMatchObject({
      code: "INDEX_UNREADABLE",
      message: expect.stringContaining("was replaced by a rebuild each time it was opened"),
    });

    const found = await actingAfterOpen(3, swap, () =>
      search(cfg, { query: "egrets", backgroundBuild: hostReindexStartInput() }),
    );
    expect(found.results.map((r) => r.path)).toEqual(["b.md"]);
  },
);

posixTest("a read open that lost its index to a swap leaves no connection behind", async () => {
  const swap = await preparedSwap("WAL");
  const opened: Database[] = [];
  const refused = actingAfterOpen(
    3,
    (n, db) => {
      opened.push(db);
      swap(n);
    },
    readDocuments,
  );
  await expect(refused).rejects.toMatchObject({ code: "INDEX_UNREADABLE" });
  expect(opened).toHaveLength(3);
  for (const db of opened) expect(() => db.query("SELECT 1").get()).toThrow("closed");
});

posixTest("a last open whose index is gone right after it is refused with an error", async () => {
  const swap = await preparedSwap("WAL");
  /** Two opens lose to a swap; the third succeeds, and a third swap then takes the index away. */
  const losing = async <T>(read: () => Promise<T>): Promise<T> => {
    const realStat = fs.statSync;
    let leaving = false;
    const spy = spyOn(fs, "statSync").mockImplementation(((path: string, options?: object) => {
      if (leaving && String(path) === dbPath) {
        leaving = false;
        renameSync(dbPath, `${dbPath}.bak`);
      }
      return realStat(path, options);
    }) as typeof fs.statSync);
    try {
      return await actingAfterOpen(3, (n) => (n < 3 ? swap(n) : void (leaving = true)), read);
    } finally {
      spy.mockRestore();
      expect(leaving).toBe(false);
    }
  };
  await expect(losing(readDocuments)).rejects.toMatchObject({ code: "INDEX_UNREADABLE" });
  expect(await readDocuments()).toEqual(["a.md", "b.md"]);

  const found = await losing(() =>
    search(cfg, { query: "egrets", backgroundBuild: hostReindexStartInput() }),
  );
  expect(found.results.map((r) => r.path)).toEqual(["b.md"]);
});

test("a filesystem that numbers its files anew each time still answers reads", async () => {
  const realStat = fs.statSync;
  let looks = 0;
  const spy = spyOn(fs, "statSync").mockImplementation(((path: string, options?: object) => {
    const stat = realStat(path, options);
    if (String(path) === dbPath) {
      looks += 1;
      Object.defineProperty(stat, "ino", { value: BigInt(looks) });
    }
    return stat;
  }) as typeof fs.statSync);
  try {
    expect(await readDocuments()).toEqual(["a.md"]);
  } finally {
    spy.mockRestore();
  }
  expect(looks).toBeGreaterThan(1);
});

posixTest("a read open that finds the index gone mid-open waits for it", async () => {
  setJournalMode(dbPath, "WAL");
  const park = (): void => renameSync(dbPath, `${dbPath}.bak`);
  expect(await actingAfterOpen(1, park, readDocuments)).toEqual(["a.md"]);
});

test("a read open never creates the index file", async () => {
  renameSync(dbPath, `${dbPath}.elsewhere`);
  // The file was there when the open looked, and is gone when SQLite opens it.
  const realExists = fs.existsSync;
  const spy = spyOn(fs, "existsSync").mockImplementation(
    (path) => String(path) === dbPath || realExists(path),
  );
  try {
    await expect(Store.open(cfg, { mode: "read" })).rejects.toThrow("unable to open database file");
  } finally {
    spy.mockRestore();
  }
  expect(existsSync(dbPath)).toBe(false);
});
