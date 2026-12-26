/**
 * The import half of the bank bundle, whose document and restore rules
 * `bundle.ts` states. It stands apart from the export half so that an
 * import loads none of the exporters.
 */

import {
  requirePlatformDirsEnv,
  requirePolicyOperations,
  type PlatformDirsEnv,
} from "../../paths/index.ts";
import { BANK_BUNDLE_SCHEMA_VERSION } from "./export.ts";
import {
  GRAPH_IMPORT_MEMBERS,
  importVaultGraph,
  type GraphImportMode,
  type GraphImportPolicy,
  type GraphImportResult,
} from "./graph.ts";
import {
  PREFERENCE_RESTORE_MEMBERS,
  restorePreferences,
  unconfirmedWindowDays,
  type PreferenceRestorePolicy,
  type PreferenceRestoreResult,
} from "./preference-restore.ts";

/** The operations a bundle import reads from its caller. */
export type BankImportPolicy = GraphImportPolicy & PreferenceRestorePolicy;

/** Every member of {@link BankImportPolicy}, checked before the first read or write. */
const BANK_IMPORT_MEMBERS: ReadonlyArray<keyof BankImportPolicy> = Object.freeze([
  ...GRAPH_IMPORT_MEMBERS,
  ...PREFERENCE_RESTORE_MEMBERS,
]);

/** Raised when a whole-bundle invariant fails (e.g. an unknown schema). */
export class BankImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BankImportError";
  }
}

export interface BankImportResult {
  readonly schema: string;
  /** Page-graph reconstruction outcome (delegated to importVaultGraph). */
  readonly graph: GraphImportResult;
  /**
   * Preference reconstruction outcome (delegated to the audited
   * transaction): what was carried, what landed, what the vault held
   * already, what was refused and why, and which exported fields a write
   * cannot reconstruct.
   */
  readonly preferences: PreferenceRestoreResult;
  /** Page-contract records present in the bundle but not restored (a read projection). */
  readonly pagesCarried: number;
  /** Whether the bundle carried a sources dashboard (derived; not restored). */
  readonly sourcesCarried: boolean;
}

/** Rows the preferences section carries; see the call site for the rule. */
function preferenceSection(section: unknown): ReadonlyArray<unknown> {
  if (section === undefined || section === null) return [];
  return Array.isArray(section) ? section : [section];
}

/** Loosely-typed bundle input - untrusted JSON, validated here. */
interface BankBundleInput {
  readonly schema?: unknown;
  readonly graph?: { readonly nodes?: ReadonlyArray<unknown> };
  readonly preferences?: unknown;
  readonly pages?: unknown;
  readonly sources?: unknown;
}

/**
 * Import a bank bundle: reconstruct the page graph and the preferences,
 * and report what else the bundle carried. An unsupported schema fails
 * loudly with a {@link BankImportError}; a malformed individual graph
 * node or preference row is rejected per-entry and the run continues.
 *
 * `mode` governs the PAGE graph only. Preferences are governed by their
 * revision: a bundle behind the vault, or divergent at the same
 * revision, is refused per-row, and without `trustedRestore` a rule the
 * vault holds past its trial or pinned, or whose owner retired it, stays as it is.
 * Wiring the graph's conflict mode into
 * the preference restore would add a way to discard carried rules while
 * still reporting a successful import, which is the failure this unit
 * exists to remove.
 */
export function importBankBundle(
  vault: string,
  bundle: BankBundleInput,
  opts: {
    platformDirsEnv: PlatformDirsEnv;
    /** The operations the graph import and the restore read from their caller. */
    policy: BankImportPolicy;
    /** The warning sink of the caller for the permissions document read. */
    warn?: ((path: string, field: string, message: string) => void) | undefined;
    mode?: GraphImportMode;
    agent?: string;
    trustedRestore?: boolean;
  },
  configPath: string,
): BankImportResult {
  requirePlatformDirsEnv(opts?.platformDirsEnv, "importBankBundle");
  requirePolicyOperations(opts.policy, BANK_IMPORT_MEMBERS, "importBankBundle");
  if (bundle === null || typeof bundle !== "object") {
    throw new BankImportError("invalid bank bundle payload: expected an object");
  }
  if (bundle.schema !== BANK_BUNDLE_SCHEMA_VERSION) {
    throw new BankImportError(
      `unsupported bank bundle schema: expected ${BANK_BUNDLE_SCHEMA_VERSION}, got ${String(bundle.schema)}`,
    );
  }

  // The restore refuses an invalid trial window; ask before the graph writes a page.
  unconfirmedWindowDays(vault, configPath, opts.policy);

  const graphInput = bundle.graph ?? { nodes: [] };
  const graph = importVaultGraph(vault, graphInput, {
    platformDirsEnv: opts.platformDirsEnv,
    configPath,
    mode: opts.mode ?? "skip",
    policy: opts.policy,
  });
  // An absent section carried nothing. A present section that is not an
  // array carried SOMETHING unreadable, so it travels as a single row and
  // is refused by the row guard - reporting it as zero carried rows would
  // be the same silent drop this unit removes.
  const preferenceRows = preferenceSection(bundle.preferences);
  const preferences = restorePreferences(vault, preferenceRows, {
    policy: opts.policy,
    platformDirsEnv: opts.platformDirsEnv,
    warn: opts.warn,
    ...(opts.agent !== undefined ? { agent: opts.agent } : {}),
    ...(opts.trustedRestore !== undefined ? { trustedRestore: opts.trustedRestore } : {}),
    configPath,
  });

  return {
    schema: BANK_BUNDLE_SCHEMA_VERSION,
    graph,
    preferences,
    pagesCarried: Array.isArray(bundle.pages) ? bundle.pages.length : 0,
    sourcesCarried: bundle.sources !== undefined && bundle.sources !== null,
  };
}
