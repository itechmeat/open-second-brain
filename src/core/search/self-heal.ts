/**
 * Index self-heal policy shared by the read path, the session-start check
 * and the detached self-heal child: upgrade in place first, rebuild only
 * when an upgrade cannot help (#256).
 *
 * An index on an OLDER schema is migratable: the write open runs
 * `applyMigrations` in one transaction under the writer lock, and every
 * stored vector, the recorded embedding model and its prefixes survive
 * untouched. A full rebuild (`reindexVault`) starts from an empty index
 * and, without paid provider calls, cannot recompute the vectors - so it
 * is kept for the states a migration cannot repair: a missing or
 * unreadable file, a NEWER schema than this build knows, chunks cut by
 * older chunking rules, and an index whose tables are still missing after
 * the migration.
 *
 * Concurrency: the in-place upgrade takes the same writer lock every
 * writer takes, and `applyMigrations` re-reads the version under it, so a
 * second process that waited for the lock finds the index current and
 * migrates nothing. A process that gives up on the lock re-inspects the
 * index instead of assuming the upgrade failed.
 */

import { MissingOperationError } from "../paths/index.ts";
import { existsSync } from "node:fs";
import { closeDatabase } from "../sqlite-close.ts";

import { refreshEntitiesInPlace } from "./entity-refresh.ts";
import { countStoredEmbeddings } from "./parked-index.ts";
import { indexVault, reindexVaultUnless, type IndexVaultOptions } from "./indexer.ts";
import { inspectIndex, planIndexRepair, upgradeIndexInPlace } from "./index-repair.ts";
import { SearchError } from "./search-error.ts";
import { mayPass, openReadDatabase } from "./store/lifecycle.ts";
import type { IndexStats, ResolvedSearchConfig } from "./types.ts";

export type { IndexCondition, IndexRepairPlan } from "./index-repair.ts";
export {
  inspectIndex,
  openReadWithUpgrade,
  owesRepairBeyondUpgrade,
  planIndexRepair,
  rebuildRepairsUpgradeFailure,
  upgradeIndexInPlace,
} from "./index-repair.ts";

/**
 * The full rebuild a self-heal falls back to, which names the vectors it
 * could not carry over. A rebuild without `embeddings` computes none, so
 * every vector of the replaced index is gone from the live one; saying so
 * once, with where the old index went and how to restore the vectors, is
 * the difference between a visible cost and a silent downgrade to
 * keyword-only search.
 *
 * The rebuild re-inspects the index once it holds the writer lock and
 * returns `null` without building when the index is already current - a
 * concurrent healer finished first - so two self-heals never rebuild in a
 * row over each other's work.
 *
 * Notes of the index that cannot be read stop the rebuild
 * (`INDEX_SOURCE_UNREADABLE`) while the index opens and answers; the next
 * self-heal tries again. An index that no search can open, for a reason that
 * does not pass by itself, is replaced by one of the readable notes.
 */
export async function rebuildIndexForSelfHeal(
  config: ResolvedSearchConfig,
  opts?: IndexVaultOptions,
): Promise<IndexStats | null> {
  const before = countStoredEmbeddings(config.dbPath);
  const stats = await reindexVaultUnless(config, () => inspectIndex(config) === "current", {
    ...opts,
    skipUnreadable: opts?.skipUnreadable === true || (() => isLost(config)),
  });
  if (stats === null) return null;
  // Named here too: a self-heal's statistics may have no reader.
  if (stats.unread !== undefined) {
    // eslint-disable-next-line no-console
    console.error(
      "search index rebuilt without what could not be read: " +
        stats.unread.map((u) => `${u.path} (${u.message})`).join("; "),
    );
  }
  // An unknown count before is not zero: the rebuild kept the previous
  // index (it never removes one it cannot count), and the notice says so.
  if (before === null || before > 0) {
    const after = countStoredEmbeddings(config.dbPath) ?? 0;
    // A verified rebuild keeps the richer parked index under the name it
    // was parked at, `.bak` or `.old`: the notice names what is there.
    const kept =
      [".bak", ".old"]
        .map((s) => config.dbPath + s)
        .filter((p) => existsSync(p))
        .join(" and ") || `${config.dbPath}.bak`;
    const dropped = before === null ? null : before - after;
    if (dropped === null) {
      // eslint-disable-next-line no-console
      console.error(
        "search index rebuilt: the stored embeddings of the previous index could not be counted, " +
          `so it is kept at ${kept}; if it held any, restore them with: ` +
          "o2b search index --embeddings",
      );
    } else if (dropped > 0) {
      // eslint-disable-next-line no-console
      console.error(
        `search index rebuilt: ${dropped} stored embedding(s) were not carried over ` +
          `(the previous index, which still holds them, is kept at ${kept}); ` +
          `restore them with: o2b search index --embeddings`,
      );
    }
  }
  return stats;
}

/** Whether no search can open the index, now or at its next try. */
function isLost(config: ResolvedSearchConfig): boolean {
  try {
    closeDatabase(openReadDatabase(config, false).db);
    return false;
  } catch (e) {
    return !mayPass(e);
  }
}

/** What {@link healIndex} did. */
export type HealOutcome =
  | { readonly kind: "current" }
  | { readonly kind: "migrated" }
  | { readonly kind: "rebuilt"; readonly stats: IndexStats };

/**
 * Bring the index current: migrate an older schema in place, and rebuild
 * only when the index still needs it afterwards. A failed upgrade is not
 * fatal - the re-inspection decides, so an upgrade another process
 * finished while this one waited for the lock counts as done. An upgrade
 * that could not take the lock and finds the index still old is rethrown
 * rather than rebuilt over: another writer holds the index, and a
 * rebuild would only queue behind it to discard what it just did.
 *
 * A rebuild refused for notes that cannot be read is refused again at every
 * start until they can be, so the index it leaves in place is refreshed
 * like by any index run: new and changed notes get in, without embeddings.
 * The refusal is thrown either way.
 */
export async function healIndex(
  config: ResolvedSearchConfig,
  opts?: IndexVaultOptions,
): Promise<HealOutcome> {
  let plan = planIndexRepair(config);
  if (plan.kind === "current") return { kind: "current" };
  if (plan.kind === "upgrade-in-place") {
    try {
      await upgradeIndexInPlace(config);
    } catch (e) {
      if (e instanceof MissingOperationError) throw e;
      if (inspectIndex(config) === "current") return { kind: "migrated" };
      if (e instanceof SearchError && e.code === "INDEX_LOCKED") throw e;
      // eslint-disable-next-line no-console
      console.error(
        `in-place upgrade of ${config.dbPath} failed, rebuilding instead: ` +
          `${e instanceof Error ? e.message : String(e)}`,
      );
    }
    plan = planIndexRepair(config);
    if (plan.kind === "current") return { kind: "migrated" };
  }
  // Entity rows of older rules over current chunks: a refresh in place keeps
  // every stored embedding, which a keyword-only rebuild would drop; an
  // index with none is rebuilt, which also writes the compact layout.
  if (plan.kind === "refresh-in-place") {
    await refreshEntitiesInPlace(config);
    if (inspectIndex(config) === "current") return { kind: "migrated" };
  }
  let stats: IndexStats | null;
  try {
    stats = await rebuildIndexForSelfHeal(config, opts);
  } catch (e) {
    if (e instanceof SearchError && e.code === "INDEX_SOURCE_UNREADABLE") {
      await refreshRefusedIndex(config, opts);
    }
    throw e;
  }
  return stats === null ? { kind: "current" } : { kind: "rebuilt", stats };
}

/** The index run of a heal whose rebuild was refused. Its own failure is named, not thrown. */
async function refreshRefusedIndex(
  config: ResolvedSearchConfig,
  opts: IndexVaultOptions | undefined,
): Promise<void> {
  try {
    await indexVault(config, {
      ...(opts?.safeguard !== undefined ? { safeguard: opts.safeguard } : {}),
      ...(opts?.signal !== undefined ? { signal: opts.signal } : {}),
    });
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    // eslint-disable-next-line no-console
    console.error(
      `the refresh of ${config.dbPath} after its refused rebuild failed: ` +
        `${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
