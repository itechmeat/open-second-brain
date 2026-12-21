/**
 * The tier model of frontmatter fields as a schema pack resolves it, and
 * the merge framework writers use (`src/core/brain/notes/frontmatter-tiers.ts`
 * documents the four tiers and keeps the drift count over the index; it
 * re-exports these by name).
 */

import type { SchemaPack } from "../schema-pack.ts";
import { resolveFieldTier } from "../../paths/index.ts";

/** Thrown when a merge would change an identity join key. */
export class FrontmatterTierConflictError extends Error {
  readonly field: string;
  readonly existingValue: unknown;
  readonly incomingValue: unknown;

  constructor(field: string, existingValue: unknown, incomingValue: unknown) {
    super(
      `identity field "${field}" cannot change in a framework write: ` +
        `${JSON.stringify(existingValue)} -> ${JSON.stringify(incomingValue)} ` +
        `(pass acceptIdentity for an explicit migration)`,
    );
    this.name = "FrontmatterTierConflictError";
    this.field = field;
    this.existingValue = existingValue;
    this.incomingValue = incomingValue;
  }
}

export interface MergeFrontmatterTieredOptions {
  /** The file's framework kind (the writer knows what it writes). */
  readonly kind: string;
  readonly pack: SchemaPack;
  /**
   * Allow an identity value to change - explicit migrations only
   * (rename, re-id). Never set this on a routine update write.
   */
  readonly acceptIdentity?: boolean;
}

/**
 * Tier-respecting frontmatter merge for framework writers. Incoming
 * (framework) values win field-by-field; existing-only fields are
 * preserved when their tier is `user` - a field a human added by hand
 * survives every framework rewrite - and DROPPED otherwise: a
 * framework-owned field the writer no longer emits is a deliberate
 * migration (e.g. legacy unprefixed names), not user data. A changed
 * identity value throws unless `acceptIdentity` marks an explicit
 * migration. Unknown kinds have no non-`user` fields, so the merge
 * degrades to a plain spread.
 */
export function mergeFrontmatterTiered<V>(
  existing: Readonly<Record<string, V>>,
  incoming: Readonly<Record<string, V>>,
  opts: MergeFrontmatterTieredOptions,
): Record<string, V> {
  if (opts.acceptIdentity !== true) {
    for (const [field, incomingValue] of Object.entries(incoming)) {
      if (resolveFieldTier(opts.pack, opts.kind, field) !== "identity") continue;
      if (!(field in existing)) continue;
      const existingValue = existing[field];
      if (!sameScalar(existingValue, incomingValue)) {
        throw new FrontmatterTierConflictError(field, existingValue, incomingValue);
      }
    }
  }
  const merged: Record<string, V> = {};
  for (const [field, value] of Object.entries(existing)) {
    if (field in incoming) continue;
    if (resolveFieldTier(opts.pack, opts.kind, field) === "user") merged[field] = value;
  }
  return Object.assign(merged, incoming);
}

function sameScalar(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((v, i) => sameScalar(v, right[i]));
  }
  return left === right;
}
