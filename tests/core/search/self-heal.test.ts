/**
 * Lazy self-heal on the search read path: after a plugin upgrade the on-disk
 * index can be a stale schema (SCHEMA_MISMATCH), absent (INDEX_MISSING), or
 * unreadable (INDEX_UNREADABLE — a corrupt or truncated file, or a non-O2B
 * sqlite db at the index path). A search must transparently rebuild once and
 * return results instead of forcing the user to run `o2b search reindex` /
 * `o2b search index`.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  openSearch,
  type ResolvedSearchConfig,
  SearchError,
} from "../../../src/core/search/index.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { search } from "../../../src/core/search/search.ts";
import { Store } from "../../../src/core/search/store.ts";
import { denyReads } from "../../helpers/deny-reads.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { hostReindexStartInput } from "../../helpers/reindex-start-input.ts";

const { healIndex } = await openSearch().groups("maintenance");

let vault: string;
let dbPath: string;
let cleanup: () => void;

beforeEach(() => {
  const v = createTempVault("selfheal");
  vault = v.vault;
  dbPath = v.dbPath;
  cleanup = v.cleanup;
  writeMd(vault, "Notes/foo.md", "# Foo\n\nThe quick brown fox jumps over the lazy dog.");
});

afterEach(() => {
  cleanup();
});

test("SCHEMA_MISMATCH on read self-heals: search rebuilds and returns results", async () => {
  const config = makeConfig({ vault, dbPath });
  await indexVault(config); // valid index at LATEST schema

  // Simulate an index built by an older plugin version.
  const db = new Database(dbPath);
  db.run("UPDATE index_state SET value = '1' WHERE key = 'schema_version'");
  db.close();

  // Without self-heal this throws SCHEMA_MISMATCH; with it, it rebuilds.
  const outcome = await search(config, { query: "fox", backgroundBuild: hostReindexStartInput() });
  expect(outcome.results.length).toBeGreaterThan(0);
});

test("INDEX_MISSING on read self-heals: search builds the index on first use", async () => {
  const config = makeConfig({ vault, dbPath });
  expect(existsSync(dbPath)).toBe(false); // never indexed

  const outcome = await search(config, { query: "fox", backgroundBuild: hostReindexStartInput() });
  expect(outcome.results.length).toBeGreaterThan(0);
  expect(existsSync(dbPath)).toBe(true); // built by the self-heal
});

test("INDEX_UNREADABLE on read self-heals: search rebuilds a corrupt index", async () => {
  const config = makeConfig({ vault, dbPath });
  await indexVault(config); // seed a real index so the path exists

  // Corrupt the index's metadata so a read open fails AFTER the file opens
  // successfully but DURING schema probing: drop the `index_state` table,
  // which makes `readSchemaVersion` throw a raw sqlite error that the read
  // path wraps as INDEX_UNREADABLE (the typed code for "index present but
  // cannot be read"). This is the realistic corruption shape — a partial
  // write or a half-migrated file — as opposed to total byte-level damage.
  const corruptor = new Database(dbPath);
  corruptor.run("DROP TABLE index_state");
  corruptor.close();

  // Sanity: the corruption really does surface as INDEX_UNREADABLE on a
  // raw read open (the pre-self-heal condition).
  await expect(Store.open(config, { mode: "read" })).rejects.toMatchObject({
    code: "INDEX_UNREADABLE",
  });

  // Without self-heal this INDEX_UNREADABLE escapes to the caller; with it,
  // the read path rebuilds once and returns results.
  const outcome = await search(config, { query: "fox", backgroundBuild: hostReindexStartInput() });
  expect(outcome.results.length).toBeGreaterThan(0);
  expect(existsSync(dbPath)).toBe(true); // rebuilt by the self-heal
});

test("a genuinely empty vault returns empty results, not an error", async () => {
  rmSync(`${vault}/Notes/foo.md`, { force: true });
  const config = makeConfig({ vault, dbPath });
  const outcome = await search(config, { query: "fox", backgroundBuild: hostReindexStartInput() });
  expect(outcome.results.length).toBe(0);
});

const change = (...statements: string[]) => {
  const db = new Database(dbPath);
  for (const statement of statements) db.run(statement);
  db.close();
};
const setState = (key: string, value: string) =>
  change(
    `INSERT OR REPLACE INTO index_state (key, value, updated_at) VALUES ('${key}', '${value}', 0)`,
  );

describe("a repair that could not read a folder", () => {
  let config: ResolvedSearchConfig;
  let restore: () => void;
  let said: string[];
  let quiet: { mockRestore(): void };

  beforeEach(async () => {
    config = makeConfig({ vault, dbPath });
    for (const name of ["one", "two"]) writeMd(vault, `Projects/${name}.md`, `# ${name}\n\nfox\n`);
    await indexVault(config);
    restore = () => {};
    said = [];
    quiet = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      said.push(args.map(String).join(" "));
    });
  });

  afterEach(() => {
    quiet.mockRestore();
    restore();
  });

  async function indexed(): Promise<string[]> {
    const store = await Store.open(config, { mode: "read" });
    try {
      return [...store.listDocuments().keys()].toSorted();
    } finally {
      await store.close();
    }
  }

  const unusable: ReadonlyArray<readonly [string, () => void]> = [
    ["is missing", () => rmSync(dbPath)],
    ["is no database", () => writeFileSync(dbPath, "only bytes, no database. ".repeat(400))],
    ["was written by a newer program", () => setState("schema_version", "9999")],
    ["lacks a table", () => change("DROP TABLE links")],
    ["carries a recorded fault", () => setState("integrity_fault", "{}")],
    [
      "cannot be upgraded in place",
      () => {
        setState("schema_version", "1");
        change("DROP TABLE documents", "CREATE TABLE documents (id INTEGER)");
      },
    ],
  ];
  for (const [what, damage] of unusable) {
    test(`publishes what it could read when the index ${what}, and names the folder`, async () => {
      damage();
      restore = denyReads([join(vault, "Projects")]);
      const outcome = await healIndex(config);
      if (outcome.kind !== "rebuilt") throw new Error(`not rebuilt: ${outcome.kind}`);
      expect(outcome.stats.unread?.map((u) => u.path)).toEqual(["Projects"]);
      expect(outcome.stats.errors.map((e) => e.path)).toEqual(["Projects"]);
      expect(said.join("\n")).toContain("Projects");
      expect(await indexed()).toEqual(["Notes/foo.md"]);
    });
  }

  test("keeps an index that answers, refuses the rebuild and lets new notes in", async () => {
    setState("chunker_version", "1");
    writeMd(vault, "Notes/new.md", "# New\n\nA fox that came later.\n");
    restore = denyReads([join(vault, "Projects")]);

    const refusal = await healIndex(config).then(
      () => null,
      (e: unknown) => e,
    );
    if (!(refusal instanceof SearchError)) throw new Error(`not refused: ${String(refusal)}`);
    expect(refusal.code).toBe("INDEX_SOURCE_UNREADABLE");
    // The message reaches tool answers and a record in the vault.
    expect(refusal.message).toContain("2 note(s)");
    expect(refusal.message).not.toContain("Projects");
    expect(await indexed()).toEqual([
      "Notes/foo.md",
      "Notes/new.md",
      "Projects/one.md",
      "Projects/two.md",
    ]);

    // The index still needs its rebuild, and gets it once the folder is back.
    restore();
    restore = () => {};
    expect((await healIndex(config)).kind).toBe("rebuilt");
    expect((await healIndex(config)).kind).toBe("current");
  });

  test("names the failure of the refresh and still refuses", async () => {
    setState("chunker_version", "1");
    change(
      "CREATE TRIGGER refuse_notes BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'no room'); END",
      "CREATE TRIGGER refuse_state BEFORE UPDATE ON index_state BEGIN SELECT RAISE(ABORT, 'no room'); END",
    );
    restore = denyReads([join(vault, "Projects")]);
    await expect(healIndex(config)).rejects.toMatchObject({ code: "INDEX_SOURCE_UNREADABLE" });
    expect(said.join("\n")).toContain("after its refused rebuild failed");
  });
});
