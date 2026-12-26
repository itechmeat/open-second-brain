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

import { STORE_VAULT_DIR, foldSegment, CORE_FOLDERS } from "../../../fs/index.ts";
import { BRAIN_SNAPSHOTS_REL } from "../../paths.ts";

export { pathCovers } from "../../../paths/index.ts";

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
 * The fixed core: the folders that are no notes and never become any, by
 * name and at every depth. The brain store's own folder, the folders of
 * version control and those that hold keys. The list a user writes replaces
 * {@link DEFAULT_VAULT_IGNORE_PATHS}, never this one: the scope adds the
 * names that list lacks, and the index admission asks for them by itself.
 *
 * It is no part of the default configuration: a written default is a line
 * the user may delete, and deleting one of these changes nothing.
 */
export const VAULT_CORE_IGNORE: ReadonlyArray<string> = CORE_FOLDERS;

/**
 * Whether a vault-relative POSIX path is a folder of the fixed core or lies
 * in one. Case and trailing dots and spaces make no difference, on every
 * system: where the file system ignores them, `.SSH` and `.ssh.` are other
 * spellings of the same folder.
 */
export function inVaultCore(relPath: string): boolean {
  return relPath.split("/").some((segment) => VAULT_CORE_IGNORE.includes(foldSegment(segment)));
}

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
