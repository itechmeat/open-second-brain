/**
 * The shapes the maintenance collector (`src/core/brain/maintenance/`)
 * hands to the operator summary: a ranked action and a named scan
 * failure. The collector and the scorer re-export them by name; the
 * summary receives the collector itself as an operation
 * ({@link OperatorSummaryMaintenance}).
 */

export type ActionCategory = "dedup" | "lifecycle" | "merged-link" | "token-footprint";

export interface ActionItem {
  readonly id: string;
  readonly category: ActionCategory;
  readonly title: string;
  readonly impact: number;
  /** Optional target reference (page id, file path, etc). */
  readonly target?: string;
}

/** The maintenance scans this module collects, named for the failure report. */
export type MaintenanceCollectSignal = "dedup" | "lint" | "token-footprint";

/** One signal's collection failure: the named scan and the error it raised. */
export interface MaintenanceCollectError {
  readonly signal: MaintenanceCollectSignal;
  readonly message: string;
  /** The errno code the scan failed with, when the error carried one. */
  readonly code?: string;
}

/** What the operator summary hands the maintenance collector. */
export interface OperatorSummaryCollectOptions {
  readonly onError: (error: MaintenanceCollectError) => void;
  readonly storePagesIn: (
    vault: string,
    dir: string,
  ) => ReadonlyArray<{ readonly text: string; readonly path: string }>;
  readonly visible?: (ref: string | null | undefined) => boolean;
  readonly withholdsPrivate: boolean;
}

/**
 * The maintenance collector the operator summary ranks its top actions
 * from, and the closed form of a scan failure it shows a caller below
 * local reach. Supplied by the command and the tool that build the
 * summary.
 */
export interface OperatorSummaryMaintenance {
  readonly collect: (
    vault: string,
    opts: OperatorSummaryCollectOptions,
  ) => ReadonlyArray<ActionItem>;
  readonly closedError: (error: MaintenanceCollectError) => MaintenanceCollectError;
}
