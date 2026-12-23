/**
 * Whole-vault (bank) export/import (Brain Portability & Interop suite,
 * Unit A).
 *
 * `exportBankBundle` composes the existing exporters - preferences
 * (`collectSharedExportRows`, the shared lanes' denying detail of
 * `collectExportRows`), the page link-graph (`exportVaultGraph`), the
 * page interchange contract (`projectPageContracts`), and the read-only
 * sources dashboard (`aggregateSources`) - into one schema-versioned
 * envelope for backup, cross-instance migration, or downstream-tool
 * ingest. It forks no serialisation path; it only assembles. Reserved
 * preference rows stay out of the shared composition and are named;
 * `includeReserved` is the personal-backup override that carries them
 * into the operator's own copy, where a reservation about shared
 * readers does not bind.
 *
 * `importBankBundle` (`bundle-import.ts`) reconstructs the two sections that round-trip: the
 * page graph, delegated to `importVaultGraph` under a conflict mode, and
 * the preferences, delegated to `restorePreferences` and through it to
 * `writePreferenceTxn` - the single chokepoint that owns the confidence
 * band, the trial window, the revision counter and the audit trail.
 * Preferences are not restored DESPITE that lifecycle but THROUGH it;
 * the alternative this module refused from the start - a raw write that
 * flattens the lifecycle - is still refused.
 *
 * The remaining sections are carried for fidelity and NOT restored: the
 * page contract is a read projection and the sources dashboard is
 * derived, so both are recomputed from the vault rather than written
 * into it. The result object names each of them, and names the exported
 * preference fields a write cannot reconstruct, so the bundle can never
 * be read as a full round-trip of material it did not reconstruct.
 *
 * `BANK_BUNDLE_SCHEMA_VERSION` stays `"1"`. Restoring preferences is
 * additive on both sides: an envelope written before the restore existed
 * carries rows without the trial window, and those rows are refused
 * per-entry with a named reason rather than by refusing the envelope.
 * Bumping the version would turn every existing bundle into a hard
 * refusal for material this reader already handles honestly.
 *
 * The same per-entry rule covers the other thing an older bundle can
 * carry: the redactor's placeholder in a field that names the record. The
 * export boundary now refuses to emit one, but a bundle already on disk
 * can hold it, and a placeholder is a constant - two records that lost a
 * name land on one. Both halves refuse those records and restore the rest:
 * preferences through `redacted_identifier` in `preferences.failed[]`, page
 * nodes through `graph.rejected[]`.
 */

import { isoSecondAt, requirePolicyOperations } from "../../paths/index.ts";
import {
  BANK_BUNDLE_SCHEMA_VERSION,
  collectExportRowsWithDenials,
  collectSharedExportRows,
  PREFERENCE_ROW_MEMBERS,
  type ExportedPreferenceRow,
  type PreferenceDenial,
  type PreferenceRowPort,
} from "./export.ts";
import { vaultDisplayName } from "../manifest.ts";
import { exportVaultGraph, type VaultGraph } from "./graph.ts";
import { projectPageContracts, type PageContract } from "./page-contract.ts";
import {
  aggregateSources,
  SOURCE_READ_MEMBERS,
  type SourceReadPort,
  type SourcesReport,
} from "./sources.ts";

export { BANK_BUNDLE_SCHEMA_VERSION };

/** The operations a bundle export reads from its caller. */
export type BankExportPolicy = PreferenceRowPort & SourceReadPort;

/** Every member of {@link BankExportPolicy}, checked before the first read. */
const BANK_EXPORT_MEMBERS: ReadonlyArray<keyof BankExportPolicy> = Object.freeze([
  ...PREFERENCE_ROW_MEMBERS,
  ...SOURCE_READ_MEMBERS,
]);

export interface BankBundle {
  readonly schema: string;
  /** Snapshot timestamp (ISO second). Not part of the content sections. */
  readonly generated_at: string;
  readonly vault_basename: string;
  readonly preferences: ReadonlyArray<ExportedPreferenceRow>;
  /**
   * The preferences the privacy deny markers kept out of this bundle,
   * each named with its id, the reason class and the key that denied it.
   * Absent when empty, so a vault with no reservation serialises with
   * exactly the keys it always carried (the schema stays "1" - additive,
   * the module's own versioning rule). Absent under
   * `includeReserved` too, for the same reason in reverse: nothing was
   * withheld, so there is nothing to report. The bank-export verb turns
   * the field into its stderr omission notice.
   */
  readonly preferences_omitted?: ReadonlyArray<PreferenceDenial>;
  readonly graph: VaultGraph;
  readonly pages: ReadonlyArray<PageContract>;
  readonly sources: SourcesReport;
}

/**
 * Export a whole-vault bank bundle. The content sections are
 * deterministic (each underlying exporter sorts); only `generated_at`
 * varies between runs. Pure and read-only on the vault.
 *
 * Preference rows the privacy deny markers reserve are left out of the
 * preferences section and named in `preferences_omitted` - the same
 * report the json preference export carries, so no two exporters
 * disagree about the same directory. `opts.includeReserved` is the
 * personal-backup override: the operator's own copy of their own vault,
 * where a reservation about shared readers does not bind, so the
 * reserved rows ride the section whole and the report is absent because
 * nothing was withheld.
 */
export function exportBankBundle(vault: string, opts: BankBundleExportOptions): BankBundle {
  return exportBankBundleDetailed(vault, opts).bundle;
}

/** Options for {@link exportBankBundle}, stated beside the report. */
export interface BankBundleExportOptions {
  /** The operations the export reads from its caller. */
  readonly policy: BankExportPolicy;
  /**
   * Carry the reserved preference rows into the bundle's preferences
   * section. The personal-backup override, spelled
   * `--include-reserved` on the verb: a reservation is a statement about
   * shared readers, and a bundle the operator keeps for restore is not
   * one. Default (false): reserved rows stay out and are named in
   * `preferences_omitted`.
   */
  readonly includeReserved?: boolean;
  /** Told the path of each page of the human view the graph leaves out. */
  readonly onViewPage?: (path: string) => void;
}

/**
 * The bundle beside the reservation report, whatever the override
 * decided: `reserved` names the preferences the privacy deny markers
 * hold, on an override run (where they rode the section IN and the run
 * must say so) exactly as on a default run (where they stayed out and
 * the report rides the bundle).
 */
export interface BankBundleExport {
  readonly bundle: BankBundle;
  readonly reserved: ReadonlyArray<PreferenceDenial>;
}

/**
 * The one-walk composition behind {@link exportBankBundle}: callers that
 * must say on stderr what the reservation did - in either direction -
 * read `reserved` here instead of walking the directory a second time.
 */
export function exportBankBundleDetailed(
  vault: string,
  opts: BankBundleExportOptions,
): BankBundleExport {
  requirePolicyOperations(opts?.policy, BANK_EXPORT_MEMBERS, "exportBankBundle");
  const includeReserved = opts.includeReserved === true;
  const { rows, denied } = includeReserved
    ? collectExportRowsWithDenials(vault, opts.policy)
    : collectSharedExportRows(vault, opts.policy);
  return {
    bundle: {
      schema: BANK_BUNDLE_SCHEMA_VERSION,
      generated_at: isoSecondAt({ nowMs: Date.now() }),
      vault_basename: vaultDisplayName(vault),
      preferences: rows,
      // Absent-when-empty keeps a reservation-free vault's bytes exactly
      // what they always were; absent under the override because nothing
      // was withheld.
      ...(denied.length > 0 && !includeReserved ? { preferences_omitted: denied } : {}),
      graph: exportVaultGraph(vault, opts.onViewPage),
      pages: projectPageContracts(vault),
      sources: aggregateSources(vault, opts.policy),
    },
    reserved: denied,
  };
}
