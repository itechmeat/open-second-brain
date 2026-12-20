/**
 * Tiered frontmatter field protection (write-time-integrity-governance).
 *
 * Four tiers, EverOS-inspired, mapped onto Open Second Brain's
 * existing conventions:
 *
 *   - `identity` - framework-owned join keys (`kind`, `id`,
 *     `entity_id`, an entity's `category`). A hand-edit here corrupts
 *     the joins the index and registry depend on.
 *   - `system`   - framework-written bookkeeping: timestamps,
 *     counters, lifecycle status. The `_`-prefixed preference fields
 *     already follow this convention informally; the tier model makes
 *     it explicit.
 *   - `business` - domain fields agents write through verbs.
 *   - `user`     - freely editable; everything undeclared.
 *
 * Resolution order: schema-pack `frontmatter_tiers` override >
 * built-in framework defaults > `user`. Unknown kinds resolve every
 * field to `user`, so a human's own vault is never constrained.
 *
 * The guard never write-denies humans: framework writers merge
 * through `mergeFrontmatterTiered` (preserve user fields they do not
 * own, refuse to change identity values), and the drift check
 * (`o2b brain tiers check`) detects hand-edits against the indexed
 * baseline and stages repair - it does not fight the editor.
 */

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

import { FRONTMATTER_TIERS, type FrontmatterTier } from "../../claims/schema-pack.ts";
import { closeDatabase } from "../../sqlite-close.ts";

export { FRONTMATTER_TIERS };
export type { FrontmatterTier };
export {
  DEFAULT_TIER_MAP,
  FrontmatterTierConflictError,
  mergeFrontmatterTiered,
  resolveFieldTier,
  tieredFieldsForKind,
  type MergeFrontmatterTieredOptions,
} from "../../claims/entities/frontmatter-tier-merge.ts";

/**
 * Count the staged tier-drift findings straight from the index
 * database (doctor surface). Read-only, fail-soft: a missing index
 * file, a pre-v6 schema, or any read error counts as zero.
 *
 * With `readable`, only the rows on pages the caller may read count, so
 * a drifted page it cannot read moves the count no more than an absent
 * one does.
 */
export function readTierDriftCount(dbPath: string, readable?: (rel: string) => boolean): number {
  if (!existsSync(dbPath)) return 0;
  let db: Database | null = null;
  try {
    db = new Database(dbPath, { readonly: true });
    if (readable !== undefined) {
      return db
        .query<{ path: string }, []>(
          "SELECT d.path FROM tier_drift t JOIN documents d ON d.id = t.document_id",
        )
        .all()
        .filter((row) => readable(row.path)).length;
    }
    return db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM tier_drift").get()?.n ?? 0;
  } catch {
    return 0;
  } finally {
    closeDatabase(db);
  }
}
