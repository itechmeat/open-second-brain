/**
 * Shared constants and rule types for the Vault Scope module.
 *
 * Split out of `index.ts` so `src/core/brain/policy/config-exports.ts` can read the
 * default exclusion set without dragging in the resolver - the
 * resolver imports `policy.ts`, which would otherwise create a
 * module-initialisation cycle.
 *
 * The path-coverage predicate lies with the kernel's path facts
 * (`core/paths`), which the snapshot inventory reads too; the grammar here
 * and its readers take it from this file.
 *
 * Anchored in docs/plans/2026-05-19-vault-scope-design.md §5.
 */

import { STORE_VAULT_DIR } from "../../../store/constants.ts";
import { BRAIN_SNAPSHOTS_REL } from "../../paths.ts";

export { normalisePathSegments, pathCovers } from "../../../paths/index.ts";

/**
 * One declared entry, classified. POLARITY-FREE by design: the same
 * shape carries an exclusion (`vault.ignore_paths`) and an inclusion
 * (`vault.include_paths`), and the matcher reads both through one
 * grammar. Two readings of the same string - a bare name meaning
 * "anywhere" on one key and "at the root" on the other - is precisely
 * the drift this module exists to prevent, so the include side inherits
 * the depth-agnostic reading rather than inventing a second syntax.
 */
export interface VaultPathRule {
  /** Entry exactly as written in `Brain/_brain.yaml`. */
  readonly raw: string;
  /**
   * `name` matches any directory whose basename equals `raw`,
   * anywhere in the tree. `path` matches a vault-relative POSIX
   * path exactly.
   */
  readonly kind: "name" | "path";
}

/**
 * The resolved scope, both polarities in one value.
 *
 * `include` is `null` when the operator declared no allowlist, which is
 * every vault that predates the key and every vault that does not want
 * one. It is NEVER an empty array: a list that admits no path is an off
 * switch on indexing rather than a boundary, and the block parser
 * refuses it at parse time so the distinction cannot arrive here as a
 * shape the matcher has to guess about.
 */
export interface VaultScopeRules {
  readonly ignore: ReadonlyArray<VaultPathRule>;
  readonly include: ReadonlyArray<VaultPathRule> | null;
}

export const DEFAULT_VAULT_IGNORE_PATHS: ReadonlyArray<string> = Object.freeze([
  ".git",
  "node_modules",
  ".open-second-brain",
  STORE_VAULT_DIR,
  ".obsidian",
  ".trash",
  ".stversions",
  BRAIN_SNAPSHOTS_REL,
]);

/**
 * Classify a raw entry into a {@link VaultPathRule}. Shared by both
 * keys under `vault:` - one grammar, one normalisation, no second
 * reading of the same string.
 *
 * Normalises three operator footguns that would silently disable a
 * rule otherwise - the matcher walks prefixes with no trailing
 * slash and rejects empty segments, so the raw inputs are made to
 * match that shape:
 *
 *   - leading `./` is stripped (`./Brain/.snapshots` → `Brain/.snapshots`);
 *   - trailing `/` is stripped (`Brain/.snapshots/` → `Brain/.snapshots`);
 *   - runs of `//` are collapsed (`Brain//.snapshots` → `Brain/.snapshots`).
 *
 * After normalisation, an entry with `/` is a path-rule; otherwise
 * it is a bare-name rule. Entries that normalise to the empty string
 * keep their pre-normalisation classification; the policy validator
 * is responsible for rejecting them before they get here.
 */
export function classifyVaultPathRule(raw: string): VaultPathRule {
  const normalised = normaliseRawRule(raw);
  return { raw: normalised, kind: normalised.includes("/") ? "path" : "name" };
}

function normaliseRawRule(raw: string): string {
  let s = raw.startsWith("./") ? raw.slice(2) : raw;
  s = s.replace(/\/+/g, "/");
  s = s.replace(/\/+$/g, "");
  return s;
}
