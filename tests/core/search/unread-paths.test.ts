/**
 * A path of the vault that cannot be read never costs the notes the index
 * holds for it: a refresh keeps them, and a rebuild that would lose them is
 * refused before it embeds anything and before it replaces the live index.
 * A note that is gone leaves the index as before.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fc from "fast-check";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  type IndexStats,
  openSearch,
  type ResolvedSearchConfig,
  SearchError,
} from "../../../src/core/search/index.ts";
import { denyReads } from "../../helpers/deny-reads.ts";
import { recordEmbeddingRequests } from "../../helpers/embedding-recorder.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";
import {
  createTempVault,
  makeConfig,
  writeMd,
  writeSymlink,
} from "../../helpers/search-fixtures.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { LOCAL_DEVICE, makeStoreIndexFixture } from "./fixtures/brain-store-index.ts";

const { acquireWriterLock, indexVault, reindexVault, search, Store } = await openSearch().groups(
  "index",
  "maintenance",
  "search",
  "store",
);

const FOLDER_NOTES = ["one", "two", "three", "four", "deep/five"].map((n) => `Projects/${n}.md`);
const OTHER_NOTES = ["Notes/six.md", "Notes/seven.md", "eight.md"];

let vault: string;
let dbPath: string;
let cleanup: () => void;
let config: ResolvedSearchConfig;
let restore: (() => void) | null = null;

beforeEach(() => {
  // The index lies beside the vault, so that a whole vault can be denied.
  const root = createTempVault("unread-paths");
  cleanup = root.cleanup;
  vault = join(root.vault, "vault");
  dbPath = join(root.vault, "index", "brain.sqlite");
  config = makeConfig({ vault, dbPath });
  for (const rel of [...FOLDER_NOTES, ...OTHER_NOTES]) {
    writeMd(vault, rel, `# ${rel}\n\nlantern note about ${rel}.\n`);
  }
});

afterEach(() => {
  readable();
  cleanup();
});

/** Deny the reads of these vault-relative paths until {@link readable}. */
function deny(...relPaths: string[]): void {
  readable();
  restore = denyReads(relPaths.map((rel) => join(vault, rel)));
}

function readable(): void {
  restore?.();
  restore = null;
}

async function indexed(cfg = config): Promise<string[]> {
  const store = await Store.open(cfg, { mode: "read" });
  try {
    return [...store.listDocuments().keys()].toSorted();
  } finally {
    await store.close();
  }
}

async function state(key: string): Promise<string | null> {
  const store = await Store.open(config, { mode: "read" });
  try {
    return store.getState(key);
  } finally {
    await store.close();
  }
}

/** The refusal `run` ends in. */
async function refused(run: Promise<unknown>): Promise<SearchError> {
  const outcome = await run.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(outcome instanceof SearchError)) throw new Error(`not refused: ${String(outcome)}`);
  expect(outcome.code).toBe("INDEX_SOURCE_UNREADABLE");
  return outcome;
}

const sorted = (...paths: ReadonlyArray<string>[]): string[] => paths.flat().toSorted();
const unreadOf = (stats: IndexStats) =>
  stats.unread?.map(({ path, kept, leftOut }) => ({ path, kept, leftOut }));

describe("a refresh", () => {
  beforeEach(async () => {
    await indexVault(config);
  });

  test("keeps the notes of a folder it could not read, and names the folder and their number", async () => {
    deny("Projects");
    const stats = await indexVault(config);
    expect(stats.deleted).toBe(0);
    expect(unreadOf(stats)).toEqual([{ path: "Projects", kept: 5, leftOut: undefined }]);
    expect(stats.errors.map((e) => e.path)).toEqual(["Projects"]);
    expect(stats.errors[0]!.message).toStartWith("EACCES");
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));

    const found = async (transportReach: "local" | "remote"): Promise<string[]> => {
      const outcome = await search(config, {
        query: "lantern",
        limit: 20,
        transportReach,
        backgroundBuild: hostReindexStartInput(),
      });
      return outcome.results.map((r) => r.path).toSorted();
    };
    expect(await found("local")).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
    // What a note says of its visibility cannot be read now, so a caller on
    // another machine is not shown it.
    expect(await found("remote")).toEqual(OTHER_NOTES.toSorted());
  });

  test.skipIf(CHMOD_CANNOT_DENY)("keeps them for a folder without permission", async () => {
    chmodSync(join(vault, "Projects"), 0o000);
    try {
      const stats = await indexVault(config);
      expect(unreadOf(stats)).toEqual([{ path: "Projects", kept: 5, leftOut: undefined }]);
      expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
    } finally {
      chmodSync(join(vault, "Projects"), 0o755);
    }
  });

  test("deletes a note that is gone elsewhere in the same run", async () => {
    deny("Projects");
    rmSync(join(vault, "Notes", "six.md"));
    const stats = await indexVault(config);
    expect(stats.deleted).toBe(1);
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, ["Notes/seven.md", "eight.md"]));
  });

  test("removes a note that was deleted meanwhile once the folder can be read again", async () => {
    deny("Projects");
    await indexVault(config);
    readable();
    rmSync(join(vault, "Projects", "two.md"));
    const stats = await indexVault(config);
    expect(stats.deleted).toBe(1);
    expect(stats.unread).toBeUndefined();
    expect(stats.errors).toEqual([]);
    expect(await indexed()).toEqual(
      sorted(
        FOLDER_NOTES.filter((p) => p !== "Projects/two.md"),
        OTHER_NOTES,
      ),
    );
  });

  test("keeps every note when the vault root cannot be read", async () => {
    deny("");
    const stats = await indexVault(config);
    expect(unreadOf(stats)).toEqual([{ path: ".", kept: 8, leftOut: undefined }]);
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
  });

  test("deletes the notes of a folder that is gone", async () => {
    restore = denyReads([join(vault, "Projects")], "ENOENT");
    const stats = await indexVault(config);
    expect(stats.deleted).toBe(5);
    expect(stats.unread).toBeUndefined();
    expect(await indexed()).toEqual(OTHER_NOTES.toSorted());
  });

  test("a note the scope rules leave out now goes, whether its folder can be read or not", async () => {
    deny("Projects");
    const narrowed = makeConfig({ vault, dbPath, ignorePaths: ["Projects/deep"] });
    const stats = await indexVault(narrowed);
    expect(stats.deleted).toBe(1);
    expect(unreadOf(stats)).toEqual([{ path: "Projects", kept: 4, leftOut: undefined }]);
  });

  test("a folder that holds no indexed note is named and is no error", async () => {
    writeMd(vault, "lost+found/keep.txt", "x");
    deny("lost+found");
    const stats = await indexVault(config, { force: true });
    expect(unreadOf(stats)).toEqual([{ path: "lost+found", kept: 0, leftOut: undefined }]);
    expect(stats.errors).toEqual([]);
    expect(await state("last_full_index_at")).toBe(await state("last_indexed_at"));
  });

  test("a forced run that kept notes is not recorded as the last full run", async () => {
    await indexVault(config, { force: true });
    const full = await state("last_full_index_at");
    const older = new Database(dbPath);
    older.run("UPDATE index_state SET value = '1' WHERE key = 'chunker_version'");
    older.close();

    deny("Projects");
    await indexVault(config, { force: true });
    expect(await state("last_full_index_at")).toBe(full);
    expect(await state("last_indexed_at")).not.toBe(full);
    // Notes cut by older rules are still in the index.
    expect(await state("chunker_version")).toBe("1");
  });

  test("keeps the notes of a folder a link now leads to first, for what cannot be read in it", async () => {
    // "A" comes before "Projects" in the walk, which then leaves "Projects" out.
    writeSymlink(vault, "A", join(vault, "Projects"));
    restore = denyReads(["deep", "one.md"].map((rel) => join(vault, "A", rel)));
    const stats = await indexVault(config);
    expect(unreadOf(stats)?.filter((u) => u.kept > 0)).toEqual([
      { path: "A/deep", kept: 1, leftOut: undefined },
      { path: "A/one.md", kept: 1, leftOut: undefined },
    ]);
    const kept = (await indexed()).filter((path) => path.startsWith("Projects/"));
    expect(kept).toEqual(["Projects/deep/five.md", "Projects/one.md"]);
  });

  test("keeps them through a link inside that folder as well", async () => {
    writeSymlink(vault, "Projects/deep/up", join(vault, "Projects"));
    writeSymlink(vault, "A", join(vault, "Projects/deep"));
    restore = denyReads([join(vault, "A/five.md")]);
    await indexVault(config);
    expect(await indexed()).toContain("Projects/deep/five.md");
  });

  // macOS and Windows hold one of the two names only.
  test.skipIf(process.platform !== "linux")(
    "ends for a link whose name is that of its folder in the other Unicode form",
    async () => {
      writeMd(vault, `${"\u00e9t\u00e9".normalize("NFD")}/note.md`, "# Lantern\n");
      await indexVault(config);
      writeSymlink(vault, "\u00e9t\u00e9", join(vault, "\u00e9t\u00e9".normalize("NFD")));
      deny("Projects");
      await indexVault(config);
      expect(await indexed()).toContain("\u00e9t\u00e9/note.md");
    },
  );

  test("a note that cannot be read is kept and named once", async () => {
    deny("Notes/six.md");
    const stats = await indexVault(config, { force: true });
    expect(unreadOf(stats)).toEqual([{ path: "Notes/six.md", kept: 1, leftOut: undefined }]);
    expect(stats.errors.map((e) => e.path)).toEqual(["Notes/six.md"]);
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
  });
});

test("a new note that cannot be read is an error of the run", async () => {
  await indexVault(config);
  writeMd(vault, "Notes/new.md", "# new\n\nlantern.\n");
  deny("Notes/new.md");
  const stats = await indexVault(config);
  expect(stats.errors.map((e) => e.path)).toEqual(["Notes/new.md"]);
  expect(unreadOf(stats)).toEqual([{ path: "Notes/new.md", kept: 0, leftOut: undefined }]);
});

/**
 * The vault as a disk of its own. The function returned takes the disk away:
 * what is left is the empty folder it was mounted at, on another volume.
 */
function mountedVault(): () => void {
  const statOf = fs.statSync;
  const root = fs.realpathSync(vault);
  let gone = false;
  const spy = spyOn(fs, "statSync").mockImplementation(((path: string, ...rest: []) => {
    const stat = statOf(path, ...rest);
    if (gone && fs.realpathSync(path) === root) stat.dev += 1;
    return stat;
  }) as typeof fs.statSync);
  restore = () => spy.mockRestore();
  return () => {
    if (gone) return;
    gone = true;
    for (const name of fs.readdirSync(vault)) {
      rmSync(join(vault, name), { recursive: true, force: true });
    }
  };
}

describe("the disk of the vault going away while the run waits for another one", () => {
  /** Start `run`, take the disk away while it waits for the writer lock, and let it go on. */
  async function whileWaiting<T>(run: () => Promise<T>): Promise<T> {
    await indexVault(config);
    const unmount = mountedVault();
    const release = await acquireWriterLock(dbPath);
    const running = run();
    try {
      await Bun.sleep(50);
      unmount();
    } finally {
      await release();
    }
    return await running;
  }

  test("costs a refresh no note", async () => {
    const stats = await whileWaiting(() => indexVault(config));
    expect(stats.deleted).toBe(0);
    expect(unreadOf(stats)).toEqual([{ path: ".", kept: 8, leftOut: undefined }]);
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
  });

  test("stops a rebuild", async () => {
    await refused(whileWaiting(() => reindexVault(config)));
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
  });
});

/** A configuration whose embedder is an endpoint on another machine. */
const embedding = (): ResolvedSearchConfig =>
  makeConfig({
    vault,
    dbPath,
    semantic: {
      enabled: true,
      provider: "openai-compat",
      baseUrl: "https://embeddings.invalid/v1",
      model: "fake-model",
      apiKey: FAKE_PROVIDER_KEY,
      dimension: 4,
    },
  });

describe("a rebuild", () => {
  beforeEach(async () => {
    await indexVault(config);
  });

  for (const [what, denied, notes] of [
    ["a folder", ["Projects"], { Projects: 5 }],
    ["one note", ["Notes/six.md"], { "Notes/six.md": 1 }],
    ["a folder and a note", ["Projects", "Notes/six.md"], { "Notes/six.md": 1, Projects: 5 }],
    ["the vault root", [""], { ".": 8 }],
  ] as const) {
    const lost = Object.values(notes).reduce((sum, n) => sum + n, 0);
    test(`is refused when it could not read ${what}, and nothing was embedded`, async () => {
      const before = readFileSync(dbPath);
      const { sent, fetchDouble } = recordEmbeddingRequests();
      deny(...denied);
      try {
        const refusal = await refused(
          reindexVault(embedding(), { embeddings: true, forceCost: true }),
        );
        expect(refusal.unread).toEqual(
          Object.entries(notes).map(([path, held]) => ({
            path,
            notes: held,
            message: expect.stringMatching(/^EACCES/),
          })),
        );
        expect(refusal.message).toContain(`could not read ${lost} note(s)`);
        expect(refusal.message).toContain(`${denied.length} path(s)`);
        expect(refusal.message).toContain("--skip-unreadable");
      } finally {
        fetchDouble.mockRestore();
      }
      expect(sent).toEqual([]);
      expect(readFileSync(dbPath).equals(before)).toBe(true);
      expect(existsSync(`${dbPath}.bak`)).toBe(false);
      expect(existsSync(`${dbPath}.new`)).toBe(false);
      // The operator can accept the loss.
      await reindexVault(config, { skipUnreadable: true });
      expect(await indexed()).toHaveLength(8 - lost);
    });
  }

  test("sends the texts of the same vault once every path can be read", async () => {
    const { sent, fetchDouble } = recordEmbeddingRequests();
    try {
      await reindexVault(embedding(), { embeddings: true, forceCost: true });
    } finally {
      fetchDouble.mockRestore();
    }
    expect(sent.length).toBe(8);
  });

  test("names every path and says how many there are", async () => {
    deny(...FOLDER_NOTES, ...OTHER_NOTES);
    const refusal = await refused(reindexVault(config));
    expect(refusal.unread).toHaveLength(8);
    expect(refusal.message).toContain("could not read 8 note(s) the index holds, under 8 path(s)");
  });

  test("names no path in the message, which travels further than the console", async () => {
    deny("Projects");
    const refusal = await refused(reindexVault(config));
    expect(refusal.message).not.toContain("Projects");
    expect(refusal.message).not.toContain(vault);
    expect(refusal.message).not.toContain(dbPath);
  });

  test("a note whose content alone cannot be read stops it before anything is embedded", async () => {
    const before = readFileSync(dbPath);
    const { sent, fetchDouble } = recordEmbeddingRequests();
    restore = denyReads([join(vault, "Notes/six.md")], "EIO", ["readFileSync"]);
    try {
      const refusal = await refused(
        reindexVault(
          { ...embedding(), resumeReindex: true },
          { embeddings: true, forceCost: true },
        ),
      );
      expect(refusal.unread?.map((u) => u.path)).toEqual(["Notes/six.md"]);
    } finally {
      fetchDouble.mockRestore();
    }
    expect(sent).toEqual([]);
    expect(readFileSync(dbPath).equals(before)).toBe(true);
    // The refused build is not left for a later run to resume.
    expect(existsSync(`${dbPath}.new`)).toBe(false);
  });

  test("the disk of the vault going away after the first look stops it", async () => {
    const before = readFileSync(dbPath);
    const unmount = mountedVault();
    // The build has begun, so the first look at the vault is over.
    const refusal = await refused(
      reindexVault(config, {
        onProgress: ({ stage }) => (stage === "walk" ? unmount() : undefined),
      }),
    );
    expect(refusal.unread?.map((u) => [u.path, u.notes])).toEqual([[".", 8]]);
    expect(readFileSync(dbPath).equals(before)).toBe(true);
  });

  test("a folder that cannot be listed stops it before the staging file is touched", async () => {
    writeFileSync(`${dbPath}.new`, "the build of an interrupted run");
    deny("Projects");
    await refused(reindexVault(config));
    expect(readFileSync(`${dbPath}.new`, "utf8")).toBe("the build of an interrupted run");
  });

  test("a note the scope rules leave out now is not in the way", async () => {
    deny("Projects");
    await reindexVault(makeConfig({ vault, dbPath, ignorePaths: ["Projects"] }));
    expect(await indexed()).toEqual(OTHER_NOTES.toSorted());
  });

  test("nor is one below a folder the walk still has to list", async () => {
    deny("Projects");
    const stats = await reindexVault(makeConfig({ vault, dbPath, ignorePaths: FOLDER_NOTES }));
    expect(unreadOf(stats)).toEqual([{ path: "Projects", kept: 0, leftOut: undefined }]);
    expect(stats.errors).toEqual([]);
    expect(await indexed()).toEqual(OTHER_NOTES.toSorted());
  });

  test("protects an older index, which an upgrade in place would bring up", async () => {
    const older = new Database(dbPath);
    older.run("UPDATE index_state SET value = '1' WHERE key = 'schema_version'");
    older.close();
    const before = readFileSync(dbPath);
    deny("Projects");
    await refused(reindexVault(config));
    expect(readFileSync(dbPath).equals(before)).toBe(true);
  });

  test("publishes the smaller index when the caller accepts the loss, and names the paths", async () => {
    deny("Projects", "Notes/six.md");
    const stats = await reindexVault(config, { skipUnreadable: true });
    expect(unreadOf(stats)).toEqual([
      { path: "Notes/six.md", kept: 0, leftOut: 1 },
      { path: "Projects", kept: 0, leftOut: 5 },
    ]);
    expect(stats.errors.map((e) => e.path)).toEqual(["Notes/six.md", "Projects"]);
    expect(await indexed()).toEqual(["Notes/seven.md", "eight.md"]);
    expect(await state("last_full_index_at")).toBeNull();
  });

  test("is published when notes were deleted and every path can be read", async () => {
    for (const rel of FOLDER_NOTES) rmSync(join(vault, rel));
    const stats = await reindexVault(config);
    expect(stats.unread).toBeUndefined();
    expect(await indexed()).toEqual(OTHER_NOTES.toSorted());
  });

  test("is published when the unread path holds no indexed note", async () => {
    writeMd(vault, "lost+found/keep.txt", "x");
    deny("lost+found");
    const stats = await reindexVault(config);
    expect(stats.errors).toEqual([]);
    expect(unreadOf(stats)).toEqual([{ path: "lost+found", kept: 0, leftOut: undefined }]);
    expect(await state("last_full_index_at")).toBe(await state("last_indexed_at"));
  });

  test("is published when the live index is missing or cannot be read, and names the paths", async () => {
    for (const damage of [
      () => writeFileSync(dbPath, "only bytes, no database. ".repeat(400)),
      () => rmSync(dbPath),
    ]) {
      damage();
      deny("Projects");
      const stats = await reindexVault(config);
      expect(unreadOf(stats)).toEqual([{ path: "Projects", kept: 0, leftOut: undefined }]);
      // Nothing says which notes the folder held, so the run does not call
      // itself complete.
      expect(stats.errors.map((e) => e.path)).toEqual(["Projects"]);
      expect(await state("last_full_index_at")).toBeNull();
      expect(await indexed()).toEqual(OTHER_NOTES.toSorted());
      readable();
    }
  });

  test("is refused when the live index cannot be asked at this moment, unless the loss is accepted", async () => {
    // A folder in its place cannot be opened, and is no damaged index.
    const aside = `${dbPath}.aside`;
    renameSync(dbPath, aside);
    mkdirSync(dbPath);
    deny("Projects");
    const failure = await reindexVault(config).then(
      () => null,
      (e: unknown) => e,
    );
    expect(failure).toMatchObject({ code: "INDEX_UNREADABLE" });
    expect(existsSync(`${dbPath}.new`)).toBe(false);
    // Found by the build itself, the note whose content cannot be read.
    readable();
    restore = denyReads([join(vault, "Notes/six.md")], "EIO", ["readFileSync"]);
    await expect(reindexVault(config)).rejects.toMatchObject({ code: "INDEX_UNREADABLE" });
    expect(existsSync(`${dbPath}.new`)).toBe(false);
    rmSync(dbPath, { recursive: true });
    renameSync(aside, dbPath);
    readable();
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "replaces a live index it may not open when the loss is accepted",
    async () => {
      chmodSync(dbPath, 0o000);
      deny("Projects");
      await expect(reindexVault(config)).rejects.toMatchObject({ code: "INDEX_UNREADABLE" });
      await reindexVault(config, { skipUnreadable: true });
      expect(await indexed()).toEqual(OTHER_NOTES.toSorted());
    },
  );

  test("protects an index a stopped swap left parked", async () => {
    renameSync(dbPath, `${dbPath}.bak`);
    deny("Projects");
    await refused(reindexVault(config));
    readable();
    expect(await indexed()).toEqual(sorted(FOLDER_NOTES, OTHER_NOTES));
  });
});

test("records of the brain store are neither counted as unread nor in the way of a rebuild", async () => {
  const fx = makeStoreIndexFixture("o2b-unread-store-");
  try {
    const store = fx.open(LOCAL_DEVICE);
    appendRecord(
      store,
      {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "t",
        body: {
          id: "sig-lantern",
          path: "Brain/inbox/sig-lantern.md",
          staged: false,
          frontmatter: { principle: "Lantern rule" },
          raw: "Lantern rule",
        },
      },
      { now: () => Date.UTC(2026, 10, 2) },
    );
    fx.writeNote("Notes/a.md", "# A\n\nbody\n");
    const cfg = fx.config();
    await reindexVault(cfg);
    const documents = (): number => {
      const db = new Database(cfg.dbPath, { readonly: true });
      try {
        return db.query<{ n: number }, []>("SELECT count(*) AS n FROM documents").get()!.n;
      } finally {
        db.close();
      }
    };
    expect(documents()).toBeGreaterThan(1);

    restore = denyReads([fx.vault]);
    expect(unreadOf(await indexVault(cfg))).toEqual([{ path: ".", kept: 1, leftOut: undefined }]);
    await expect(reindexVault(cfg)).rejects.toThrow("could not read 1 note(s)");
    readable();

    // Without the note only the records are left, and nothing is in the way.
    rmSync(join(fx.vault, "Notes", "a.md"));
    await indexVault(cfg);
    restore = denyReads([fx.vault]);
    const stats = await reindexVault(cfg);
    expect(unreadOf(stats)).toEqual([{ path: ".", kept: 0, leftOut: undefined }]);
    expect(documents()).toBeGreaterThan(0);
  } finally {
    readable();
    fx.cleanup();
  }
});

test("a forced run without an index does not call itself complete over an unread folder", async () => {
  deny("Projects");
  const forced = await indexVault(config, { force: true });
  expect(forced.errors.map((e) => e.path)).toEqual(["Projects"]);
  expect(await state("last_full_index_at")).toBeNull();
  // The index is there to be asked now, and it holds no note of the folder.
  const again = await indexVault(config, { force: true });
  expect(again.errors).toEqual([]);
  expect(await state("last_full_index_at")).toBe(await state("last_indexed_at"));
});

test("over random trees a refresh keeps exactly the notes that exist or may exist", async () => {
  const segment = fc.constantFrom("a", "b", "ab", "c");
  const notePath = fc
    .array(segment, { minLength: 1, maxLength: 4 })
    .map((parts) => `${parts.join("/")}.md`);
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(notePath, { minLength: 1, maxLength: 12 }),
      fc.array(fc.nat(), { maxLength: 3 }),
      fc.array(fc.nat(), { maxLength: 2 }),
      fc.array(fc.nat(), { maxLength: 4 }),
      async (notes, denyPicks, denyNotePicks, deletePicks) => {
        const tree = createTempVault("unread-random");
        const random = join(tree.vault, "vault");
        const cfg = makeConfig({ vault: random, dbPath: join(tree.vault, "index", "db.sqlite") });
        for (const rel of notes) writeMd(random, rel, `# ${rel}\n\nbody\n`);
        let undo: (() => void) | null = null;
        try {
          await indexVault(cfg);
          const folders = [...new Set(notes.flatMap(foldersAbove))];
          const denied = [...new Set(denyPicks.map((n) => folders[n % folders.length]!))];
          const gone = new Set(deletePicks.map((n) => notes[n % notes.length]!));
          // A note alone can be unreadable too; its edit makes the run read it.
          const shut = notes.filter(
            (rel, i) => !gone.has(rel) && denyNotePicks.some((n) => n % notes.length === i),
          );
          for (const rel of shut) writeMd(random, rel, `# ${rel}\n\nan edited body\n`);
          for (const rel of gone) rmSync(join(random, rel));
          undo = denyReads([...denied, ...shut].map((rel) => join(random, rel)));
          const stats = await indexVault(cfg);
          undo();
          undo = null;

          const hidden = (rel: string): boolean =>
            shut.includes(rel) || foldersAbove(rel).some((folder) => denied.includes(folder));
          const expected = notes.filter((rel) => !gone.has(rel) || hidden(rel));
          expect(await indexed(cfg)).toEqual(expected.toSorted());
          const kept = (stats.unread ?? []).reduce((sum, u) => sum + u.kept, 0);
          expect(kept).toBe(notes.filter(hidden).length);
        } finally {
          undo?.();
          tree.cleanup();
        }
      },
    ),
    { numRuns: 25 },
  );
}, 60_000);

/** The folders above a note, the vault root (the empty string) included. */
function foldersAbove(rel: string): string[] {
  const parts = rel.split("/").slice(0, -1);
  return ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
}
