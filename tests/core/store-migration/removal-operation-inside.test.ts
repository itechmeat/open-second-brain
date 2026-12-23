/**
 * The reading of the procedural state inside a removal: a refusal for a
 * missing operation of its own leaves the removal by name, by hand and
 * from the worker, before anything left the vault. Any other failure leaves the store record live and the
 * removal finishes.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { LEGACY_ARCHIVE_DIR } from "../../../src/core/store-migration/removal.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { removeLegacy, runAutoLegacyRemoval } from "./fixtures/outcome.ts";
import { treeOf } from "./fixtures/stopped-fs.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fleet: Fleet | null = null;
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
});

/** A machine that switched, waits for no other device, and holds a procedural file as a lane entry. */
function switchedAlone(): Machine {
  fleet = makeFleet(["dev-a"]);
  const a = fleet.machine("dev-a");
  a.use();
  expect(runMigration(a.vault, { settleMs: 0 }).ok).toBe(true);
  for (const device of ["dev-b", "dev-c"]) {
    appendRecord(a.store(), {
      partition: "shared",
      stream: "settings",
      kind: "device-retire",
      agent: "tester",
      body: { authority: "human", device },
    });
  }
  appendRecord(a.store(), {
    partition: "shared",
    stream: "events",
    kind: "lane-entry",
    agent: "tester",
    body: {
      authority: "agent",
      lane: "procedural-memory",
      entry: "usage.jsonl",
      fields: {},
      text: `${JSON.stringify({ id: "pmem-1", usedCount: 3, lastUsedAt: null })}\n`,
    },
  });
  expect(a.records().length).toBeGreaterThan(0);
  return a;
}

const failing = (error: Error) => ({
  readProceduralState: (): never => {
    throw error;
  },
});

const REMOVALS = {
  "the removal by hand": (vault: string, error: Error) =>
    removeLegacy(vault, failing(error)).removed,
  "the removal of the worker": (vault: string, error: Error) =>
    runAutoLegacyRemoval(vault, {
      ...failing(error),
      at: { ...migrationSite(), autoLegacyRemoval: () => true },
      // The records carry this machine's clock: the attempt runs after them.
      now: new Date(Date.now() + 60 * 60_000),
    })?.outcome === "removed",
};

describe.each(Object.entries(REMOVALS))("%s", (_name, remove) => {
  test("a missing operation leaves it by name", () => {
    const missing = new MissingOperationError("the caller misses the operation example");
    const a = switchedAlone();
    const tree = treeOf(a.vault);
    expect(() => remove(a.vault, missing)).toThrow(missing);
    // Nothing moved and nothing on record: the next run, whole, does it all and says so.
    expect(treeOf(a.vault)).toEqual(tree);
    expect(a.records().filter((r) => r.kind === "legacy-tree-removed")).toEqual([]);
    expect(existsSync(join(migrationDir(a.store()), "removal.json"))).toBe(false);
    expect(readMigrationGate()).toBeNull();
    const next = runAutoLegacyRemoval(a.vault, {
      at: { ...migrationSite(), autoLegacyRemoval: () => true },
      now: new Date(Date.now() + 3 * 60 * 60_000),
    });
    expect(next?.outcome).toBe("removed");
    expect(a.records().filter((r) => r.kind === "lane-entry-remove")).toHaveLength(1);
  });

  test("a missing operation keeps its name beside a folder of replaced versions, and names it", () => {
    const missing = new MissingOperationError("the caller misses the operation example");
    const a = switchedAlone();
    // A removal that stopped after it had replaced a page in its archive.
    const at = "2026-11-08T10:00:00.000Z";
    const archive = join(a.store().deviceStateDir, LEGACY_ARCHIVE_DIR, at.replace(/[:.]/g, "-"));
    const kept = join(`${archive}.replaced`, "Brain", "preferences", "pref-old.md");
    mkdirSync(archive, { recursive: true });
    mkdirSync(dirname(kept), { recursive: true });
    writeFileSync(kept, "An earlier version.\n");
    writeFileSync(
      join(migrationDir(a.store()), "removal.json"),
      `${JSON.stringify({ vault: a.vault, at, archive, tree_already_left: false, roots: [] })}\n`,
    );
    const tree = treeOf(a.vault);
    expect(() => remove(a.vault, missing)).toThrow(missing);
    expect(missing.message).toContain(`${archive}.replaced`);
    expect(treeOf(a.vault)).toEqual(tree);
  });

  test("another failure leaves the record live and it finishes", () => {
    const a = switchedAlone();
    expect(remove(a.vault, new Error("unreadable"))).toBe(true);
    expect(a.records().filter((r) => r.kind === "lane-entry-remove")).toEqual([]);
  });
});
