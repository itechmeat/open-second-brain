/**
 * The migration dry run (task 2.2) over a fixture vault with the real
 * legacy layout shapes: it lists the device roster, counts per surface
 * with the partition each item would land in, every unparseable item and
 * every unmapped entry, and it writes nothing.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { STATE_SURFACE_ID } from "../../../src/core/state/surfaces.ts";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  planMigrationDryRun,
  type MigrationDryRun,
  type SurfaceReport,
} from "../../../src/core/store-migration/dry-run.ts";
import { makeLegacyVault, type LegacyVaultFixture } from "./fixtures/legacy-vault.ts";
import { makeMigrationBench, type MigrationBench } from "./fixtures/migration-env.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import { MIGRATION_HOST, SEARCH_READS } from "../../helpers/store-migration-operations.ts";

let fx: LegacyVaultFixture;
let plan: MigrationDryRun;

function surface(id: string): SurfaceReport {
  const found = plan.surfaces.find((s) => s.id === id);
  if (found === undefined) throw new Error(`no surface ${id} in the report`);
  return found;
}

describe("planMigrationDryRun", () => {
  beforeEach(() => {
    fx = makeLegacyVault();
    plan = planMigrationDryRun(fx.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    });
  });
  afterEach(() => fx.cleanup());

  test("names every device in legacy shard names, and the roster of the last 30 days", () => {
    expect(plan.devices.cohort.map((d) => d.device)).toEqual(["dev-a", "dev-b", "dev-c"]);
    expect(plan.devices.roster).toEqual(["dev-a", "dev-b"]);
    expect(plan.devices.cohort.find((d) => d.device === "dev-c")?.in_roster).toBe(false);
    expect(plan.devices.unsharded_files).toBe(1);
  });

  test("counts log events per partition and reports the malformed line with its path", () => {
    const log = surface("brain_log");
    expect(log.items).toBe(5);
    expect(log.partitions).toEqual({ shared: 4, private: 1, "private-when-held": 0 });
    expect(log.unparseable).toBe(1);
    expect(plan.unparseable).toContainEqual({
      surface: "brain_log",
      path: "Brain/log/2026-11-01.dev-b.jsonl",
      line: 2,
      reason: "not JSON",
    });
    expect(log.planned).toContain("stream log (log-event)");
  });

  test("routes private pages and the records that name them to private", () => {
    expect(surface("preferences").partitions).toEqual({
      shared: 2,
      private: 1,
      "private-when-held": 0,
    });
    expect(surface("pinned_context").partitions?.private).toBe(1);
    expect(surface("pref_audit").partitions?.private).toBe(1);
    expect(surface("signals").items).toBe(3);
  });

  test("estimates the search index the switch rebuilds, from the records it would hold", () => {
    const estimate = plan.search_index_estimate;
    // Items of a surface that is not turned into records (dropped, kept
    // device-local, backed up) are scanned but become no store record.
    const plain = plan.surfaces
      .filter((s) => s.partitions === null)
      .reduce((n, s) => n + s.items, 0);
    expect(plain).toBeGreaterThan(0);
    expect(estimate.store_records).toBe(
      plan.totals.items - plain + plan.sync_copies.store_records_imported,
    );
    // Ledger rows and settings are records, not indexed documents. A page
    // that creates multiple searchable records contributes one document per record.
    expect(estimate.documents).toBeGreaterThan(0);
    expect(estimate.documents).toBe(
      plan.surfaces.reduce((n, s) => n + s.searchable_documents, 0) +
        plan.sync_copies.searchable_documents_imported,
    );
    expect(estimate.documents).toBeLessThanOrEqual(estimate.store_records);
    expect(estimate.bytes).toBe(estimate.store_records * 401 + estimate.documents * 1_777);
    expect(estimate.seconds).toBeGreaterThanOrEqual(0);
  });

  test("counts records imported only from a searchable conflict-copy shard", () => {
    const before = plan.search_index_estimate;
    fx.write(
      "Brain/log/2026-11-01.dev-a.sync-conflict-20261120-120000-ABCDEFG.jsonl",
      `${JSON.stringify({
        ts: "2026-11-20T12:00:00Z",
        kind: "note",
        payload: { text: "only in conflict copy" },
        prev: null,
        h: "1".repeat(64),
      })}\n`,
    );
    plan = planMigrationDryRun(fx.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    });
    expect(plan.sync_copies.store_records_imported).toBe(1);
    expect(plan.sync_copies.searchable_documents_imported).toBe(1);
    expect(plan.search_index_estimate.store_records).toBe(before.store_records + 1);
    expect(plan.search_index_estimate.documents).toBe(before.documents + 1);
  });

  test("states the planned destination of non-stream surfaces", () => {
    expect(surface("secret_custody").destination.to).toBe("backup");
    expect(surface("secret_custody").present).toBe(true);
    expect(surface("search_index").destination.to).toBe("device-local");
    expect(surface("log_day_pages").destination.to).toBe("drop");
    expect(surface("log_day_pages").items).toBe(1);
    expect(surface("hook_audit").partitions?.["private-when-held"]).toBe(1);
  });

  test("lists every entry no mapping covers and fails the plan", () => {
    expect(plan.unmapped).toEqual([
      { path: "Brain/log/stray.sync-conflict-20261101-120000-ABC.txt", type: "file" },
      { path: "Brain/log/stray.txt", type: "file" },
      { path: "Brain/procedures/index.bin", type: "file" },
    ]);
    expect(plan.ok).toBe(false);
    expect(plan.totals.unmapped).toBe(3);
  });

  test("operating-system metadata files are never unmapped entries", () => {
    for (const rel of [
      "Brain/.DS_Store",
      "Brain/inbox/.DS_Store",
      "Brain/procedures/Thumbs.db",
      "Brain/log/desktop.ini",
      "Brain/empty-lane/.gitkeep",
    ]) {
      fx.write(rel, "meta");
    }
    expect(
      planMigrationDryRun(fx.vault, {
        preferenceText: MIGRATION_HOST.preferenceText,
        search: SEARCH_READS,
      }).unmapped.map((u) => u.path),
    ).toEqual([
      "Brain/log/stray.sync-conflict-20261101-120000-ABC.txt",
      "Brain/log/stray.txt",
      "Brain/procedures/index.bin",
    ]);
  });

  test("a writer's atomic temp file is never an unmapped entry", () => {
    // `.<target>.<pid>.<ms>.<hex>.tmp`: an atomic write in flight while the
    // migration walks the tree; the delta pass imports what it becomes.
    fx.write("Brain/inbox/.sig-2026-11-06-wc-15.md.5662.1794166644414.b6642d26b8a8f8.tmp", "x");
    expect(
      planMigrationDryRun(fx.vault, {
        preferenceText: MIGRATION_HOST.preferenceText,
        search: SEARCH_READS,
      }).unmapped.map((u) => u.path),
    ).toEqual([
      "Brain/log/stray.sync-conflict-20261101-120000-ABC.txt",
      "Brain/log/stray.txt",
      "Brain/procedures/index.bin",
    ]);
  });

  test("passes once every entry has a destination", () => {
    const clean = makeLegacyVault("o2b-legacy-clean-");
    try {
      for (const rel of [
        "Brain/log/stray.sync-conflict-20261101-120000-ABC.txt",
        "Brain/log/stray.txt",
        "Brain/procedures/index.bin",
      ]) {
        rmSync(join(clean.vault, ...rel.split("/")), { recursive: true });
      }
      const result = planMigrationDryRun(clean.vault, {
        preferenceText: MIGRATION_HOST.preferenceText,
        search: SEARCH_READS,
      });
      expect(result.unmapped).toEqual([]);
      expect(result.ok).toBe(true);
    } finally {
      clean.cleanup();
    }
  });

  test("record lanes become lane entries, standing rules included", () => {
    const lanes = surface("record_lanes");
    expect(lanes.destination).toMatchObject({ to: "stream", kind: "lane-entry" });
    expect(lanes.items).toBe(2); // procedures/deploy, obligations/archive/obl-old
    expect(lanes.partitions).toEqual({ shared: 1, private: 1, "private-when-held": 0 });
    expect(surface("standing_rules").items).toBe(2);
    expect(surface("exact_state").items).toBe(1);
  });

  test("finds the ledgers of claims, decisions and commits by the names their writers use", () => {
    const row = `${JSON.stringify({ ts: "2026-11-05T10:00:00Z", id: "row" })}\n`;
    fx.write("Brain/truth/claims.dev-a.jsonl", row);
    fx.write("Brain/truth/decision-change.dev-a.jsonl", row);
    fx.write("Brain/logs/decisions/2026-11.dev-a.jsonl", row);
    fx.write("Brain/projects/git/a-repo/commits.dev-a.jsonl", row);
    const before = plan.unmapped;
    plan = planMigrationDryRun(fx.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    });
    expect(plan.unmapped).toEqual(before);
    for (const id of [
      "truth_claims",
      STATE_SURFACE_ID.decisionReceipts,
      STATE_SURFACE_ID.decisionLedger,
      "git_commits",
    ]) {
      expect([id, surface(id).items + surface(id).unparseable]).toEqual([id, 1]);
    }
  });

  test("two user folders that take one lane are listed, the one spelled as the lane imported", () => {
    fx.write("Brain/my-notes/a.md", "---\nkind: note\n---\nA.\n");
    fx.write("Brain/My Notes/b.md", "---\nkind: note\n---\nB.\n");
    fx.write("Brain/Lone Folder/c.md", "---\nkind: note\n---\nC.\n");
    const result = planMigrationDryRun(fx.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    });
    expect(result.unparseable).toContainEqual(
      expect.objectContaining({
        path: "Brain/My Notes/b.md",
        reason: expect.stringContaining("which my-notes also takes"),
      }),
    );
    const listed = result.unparseable.map((u) => u.path);
    expect(listed).not.toContain("Brain/my-notes/a.md");
    expect(listed).not.toContain("Brain/Lone Folder/c.md");
    expect(result.surfaces.find((s) => s.id === "record_lanes")?.items).toBe(4);
  });

  test("a respelled folder beside a dot-folder of the same name has no rival", () => {
    fx.write("Brain/.archives/src.txt", "redacted source\n");
    fx.write("Brain/Archives/a.md", "---\nkind: note\n---\nA.\n");
    const listed = planMigrationDryRun(fx.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    }).unparseable.map((u) => u.path);
    expect(listed).not.toContain("Brain/Archives/a.md");
  });

  test("a lane page whose name does not map to an entry and back is listed, not filed", () => {
    // `exact-state` is the lane of `state/`, so its entry would name another path.
    fx.write("Brain/exact-state/x.md", "---\nkind: note\n---\nBody.\n");
    const result = planMigrationDryRun(fx.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    });
    expect(result.unparseable).toContainEqual(
      expect.objectContaining({
        surface: "record_lanes",
        path: "Brain/exact-state/x.md",
        reason: expect.stringContaining("does not map to a lane entry and back"),
      }),
    );
    expect(result.surfaces.find((s) => s.id === "record_lanes")?.items).toBe(2);
  });
});

describe("the dry run writes nothing", () => {
  let bench: MigrationBench;
  beforeEach(() => {
    // Every root a run could write under one parent: the vault, HOME, the
    // config, the device-local state and data dirs, and the store.
    bench = makeMigrationBench("o2b-dry-run-");
  });
  afterEach(() => bench.cleanup());

  test("the vault, the device-local state, the data dir, the config and the store are unchanged", () => {
    // Hashed before the FIRST call: nothing a first run creates is in it.
    const before = digestVaultTree(bench.fx.parent, { mtime: true });
    const first = planMigrationDryRun(bench.vault, {
      preferenceText: MIGRATION_HOST.preferenceText,
      search: SEARCH_READS,
    });
    expect(first.ok).toBe(true);
    expect(first.surfaces.length).toBeGreaterThan(0);
    expect(digestVaultTree(bench.fx.parent, { mtime: true })).toBe(before);
  });
});
