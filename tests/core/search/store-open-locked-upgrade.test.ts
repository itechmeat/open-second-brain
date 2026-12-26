/**
 * A read of an older-schema index while another writer holds the index.
 *
 * The read upgrades such an index in place; with the writer lock taken
 * the upgrade cannot run, and a rebuild would only queue behind that
 * writer to discard its work, so none runs. The refusal says what was
 * tried: the in-place upgrade, refused by the lock. It used to say "the
 * automatic rebuild ... also failed" although no rebuild had run.
 */
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

import { armSynchronousStretch } from "../../../src/core/lock-wait-allowance.ts";
import { indexVault } from "../../../src/core/search/indexer.ts";
import { openReadOrSelfHeal } from "../../../src/core/search/pipeline/store-open.ts";
import { Store } from "../../../src/core/search/store.ts";
import { stampSchemaVersion } from "../../helpers/schema-rewind.ts";
import { createTempVault, makeConfig, writeMd } from "../../helpers/search-fixtures.ts";

let v: ReturnType<typeof createTempVault>;
let writer: Store | null = null;

beforeEach(() => {
  v = createTempVault("locked-upgrade");
  writeMd(v.vault, "Notes/fox.md", "# Fox\n\nThe quick brown fox jumps over the lazy dog.");
});
afterEach(async () => {
  try {
    await writer?.close();
  } finally {
    writer = null;
    v.cleanup();
  }
});

test("a read refused by another writer's lock names the upgrade it could not run, not a rebuild", async () => {
  const cfg = makeConfig({ vault: v.vault, dbPath: v.dbPath });
  await indexVault(cfg);
  // The writer takes the lock first (its own open would migrate the
  // schema), then the index is left on an older schema under it.
  writer = await Store.open(cfg, { mode: "write", loadVec: false });
  stampSchemaVersion(v.dbPath, 17);

  const refusal = await openReadOrSelfHeal(cfg).then(
    async (store) => {
      await store.close();
      return null;
    },
    (e: unknown) => e as Error,
  );

  expect(refusal).not.toBeNull();
  expect(refusal!.message).not.toContain("automatic rebuild");
  expect(refusal!.message).toContain(`the in-place upgrade of ${v.dbPath}`);
}, 30_000);

/**
 * A process that bounds its synchronous waits gives a held index up early.
 * That index is not a lost one: a rebuild would not carry its stored
 * vectors over.
 */
test("a search that shares its thread refuses a held index and does not rebuild it", async () => {
  const cfg = makeConfig({ vault: v.vault, dbPath: v.dbPath });
  await indexVault(cfg);
  const holder = new Database(v.dbPath);
  holder.exec("PRAGMA journal_mode = DELETE");
  holder.exec("BEGIN EXCLUSIVE");
  const before = readFileSync(v.dbPath);
  const stretchMs = 300;
  const disarm = armSynchronousStretch(stretchMs);
  try {
    const from = performance.now();
    // oxlint-disable-next-line jest/valid-expect -- Bun's rejects answers a promise
    await expect(openReadOrSelfHeal(cfg)).rejects.toThrow("database is locked");
    expect(performance.now() - from).toBeLessThan(stretchMs + 2_000);
    expect(readFileSync(v.dbPath).equals(before)).toBe(true);
    expect(existsSync(`${v.dbPath}.bak`)).toBe(false);
  } finally {
    disarm();
    holder.close();
  }
}, 30_000);

test("the same search leaves an older index whose upgrade meets the lock as it is", async () => {
  const cfg = makeConfig({ vault: v.vault, dbPath: v.dbPath });
  await indexVault(cfg);
  stampSchemaVersion(v.dbPath, 17);
  const holder = new Database(v.dbPath);
  holder.exec("PRAGMA journal_mode = DELETE");
  // Readers may look, writers may not.
  holder.exec("BEGIN IMMEDIATE");
  const before = readFileSync(v.dbPath);
  const disarm = armSynchronousStretch(300);
  try {
    // oxlint-disable-next-line jest/valid-expect -- Bun's rejects answers a promise
    await expect(openReadOrSelfHeal(cfg)).rejects.toThrow("the in-place upgrade of");
    expect(readFileSync(v.dbPath).equals(before)).toBe(true);
  } finally {
    disarm();
    holder.close();
  }
}, 30_000);
