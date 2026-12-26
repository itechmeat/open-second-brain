/**
 * Recall-telemetry read facts (cut-remaining-cycles group 2): the mode
 * and status vocabularies, the record filter, the vault listing over
 * the continuity store and the summary fold over an already-listed set.
 * Each body is pure over the continuity records it is handed, so the
 * facts live in this audit-owned continuity unit; `recall-telemetry.ts`
 * imports them downward and keeps its exports, and its emit and signal
 * lanes stay where they are.
 */

import { isRecallChannel, type RecallChannel } from "../gate-telemetry.ts";
import { listContinuityRecords } from "./store.ts";
import { CONTINUITY_CHANNEL_KEY, type ContinuityRecord } from "./types.ts";

/**
 * The retrieval shape a record describes.
 *
 * Converted from a bare union plus a hand-rolled equality chain, which is
 * how `query` came to be a mode the server records and three separate
 * copies of the list did not know about - one of them a tool-schema enum
 * that rejected it at the boundary. The members list below is now the
 * only place the words are written down.
 */
export const RECALL_TELEMETRY_MODE = Object.freeze({
  search: "search",
  contextPack: "context_pack",
  preCompress: "pre_compress",
  query: "query",
} as const);

/** Closed union over {@link RECALL_TELEMETRY_MODE}. */
export type RecallTelemetryMode =
  (typeof RECALL_TELEMETRY_MODE)[keyof typeof RECALL_TELEMETRY_MODE];

/** Membership list; every surface renders its enum from this array. */
export const RECALL_TELEMETRY_MODES: ReadonlyArray<RecallTelemetryMode> = Object.freeze([
  RECALL_TELEMETRY_MODE.search,
  RECALL_TELEMETRY_MODE.contextPack,
  RECALL_TELEMETRY_MODE.preCompress,
  RECALL_TELEMETRY_MODE.query,
]);

/** How a recall attempt ended. The injecting hook maps onto these too. */
export const RECALL_TELEMETRY_STATUS = Object.freeze({
  /** Something was returned and delivered. */
  ok: "ok",
  /** The attempt ran to completion and returned nothing. */
  empty: "empty",
  /** The attempt failed. */
  error: "error",
  /** The attempt exceeded its time budget. */
  timeout: "timeout",
} as const);

/** Closed union over {@link RECALL_TELEMETRY_STATUS}. */
export type RecallTelemetryStatus =
  (typeof RECALL_TELEMETRY_STATUS)[keyof typeof RECALL_TELEMETRY_STATUS];

/** Membership list; every surface renders its enum from this array. */
export const RECALL_TELEMETRY_STATUSES: ReadonlyArray<RecallTelemetryStatus> = Object.freeze([
  RECALL_TELEMETRY_STATUS.ok,
  RECALL_TELEMETRY_STATUS.empty,
  RECALL_TELEMETRY_STATUS.error,
  RECALL_TELEMETRY_STATUS.timeout,
]);

export interface RecallTelemetryFilter {
  readonly mode?: RecallTelemetryMode;
  readonly status?: RecallTelemetryStatus;
  readonly host?: string;
  readonly channel?: RecallChannel;
  readonly since?: string;
  readonly until?: string;
  readonly limit?: number;
}

export interface RecallTelemetrySummary {
  readonly total: number;
  readonly by_mode: Partial<Record<RecallTelemetryMode, number>>;
  readonly by_status: Partial<Record<RecallTelemetryStatus, number>>;
  /**
   * Deliveries per transport. A channel with no record at all is ABSENT
   * rather than zero, the same way `by_mode` reports only what arrived:
   * whether a silent channel should have delivered is a question about
   * its install state, which only the doctor check holds.
   */
  readonly by_channel: Partial<Record<RecallChannel, number>>;
  readonly total_results: number;
  readonly empty_runs: number;
  readonly gap_counts: Record<string, number>;
}

export function listRecallTelemetry(
  vault: string | null,
  filter: RecallTelemetryFilter = {},
): ReadonlyArray<ContinuityRecord> {
  let records = listContinuityRecords(vault, {
    kind: "recall_telemetry",
    ...(filter.since !== undefined ? { since: filter.since } : {}),
    ...(filter.until !== undefined ? { until: filter.until } : {}),
  }).filter((record) => matchesTelemetryFilter(record, filter));
  records = records.toReversed();
  if (filter.limit !== undefined) records = records.slice(0, Math.max(0, Math.floor(filter.limit)));
  return Object.freeze(records);
}

/**
 * What a record names: its source references and the artifacts it surfaced,
 * each by its path and by its id, since an emitter may have only one of them.
 */
export function recordArtifactRefs(record: ContinuityRecord): ReadonlyArray<string> {
  const surfaced = record.payload["top_artifacts"];
  const named: ReadonlyArray<{ readonly id?: unknown; readonly path?: unknown } | null> = [
    ...record.sourceRefs,
    ...(Array.isArray(surfaced) ? surfaced : []),
  ];
  return named
    .flatMap((each) => [each?.path, each?.id])
    .filter((ref): ref is string => typeof ref === "string" && ref !== "");
}

/**
 * The summary fold over an already-listed set of records. Split from
 * {@link summarizeRecallTelemetry} so a reader that must apply its own
 * record boundary first (the MCP tool applies the caller's reach and
 * ownership view, dropping withheld records BEFORE the counts) folds the
 * same numbers over the same shape without a second disk read.
 */
export function summarizeRecallTelemetryRecords(
  records: ReadonlyArray<ContinuityRecord>,
): RecallTelemetrySummary {
  const byMode: Partial<Record<RecallTelemetryMode, number>> = {};
  const byStatus: Partial<Record<RecallTelemetryStatus, number>> = {};
  const byChannel: Partial<Record<RecallChannel, number>> = {};
  const gapCounts: Record<string, number> = {};
  let totalResults = 0;
  let emptyRuns = 0;

  for (const record of records) {
    const mode = record.payload["mode"];
    if (isRecallTelemetryMode(mode)) byMode[mode] = (byMode[mode] ?? 0) + 1;
    const status = record.payload["status"];
    if (isRecallTelemetryStatus(status)) {
      byStatus[status] = (byStatus[status] ?? 0) + 1;
      if (status === "empty") emptyRuns += 1;
    }
    const channel = record.payload[CONTINUITY_CHANNEL_KEY];
    if (isRecallChannel(channel)) byChannel[channel] = (byChannel[channel] ?? 0) + 1;
    const resultCount = record.payload["result_count"];
    if (typeof resultCount === "number") totalResults += resultCount;
    const gaps = record.payload["gaps"];
    if (Array.isArray(gaps)) {
      for (const gap of gaps) {
        if (typeof gap !== "string" || gap.length === 0) continue;
        gapCounts[gap] = (gapCounts[gap] ?? 0) + 1;
      }
    }
  }

  return Object.freeze({
    total: records.length,
    by_mode: Object.freeze(byMode),
    by_status: Object.freeze(byStatus),
    by_channel: Object.freeze(byChannel),
    total_results: totalResults,
    empty_runs: emptyRuns,
    gap_counts: Object.freeze(gapCounts),
  });
}

/** Narrow a mode read back off disk or across a tool boundary. */
export function isRecallTelemetryMode(value: unknown): value is RecallTelemetryMode {
  return (
    typeof value === "string" && (RECALL_TELEMETRY_MODES as ReadonlyArray<string>).includes(value)
  );
}

/** Narrow a status read back off disk or across a tool boundary. */
export function isRecallTelemetryStatus(value: unknown): value is RecallTelemetryStatus {
  return (
    typeof value === "string" &&
    (RECALL_TELEMETRY_STATUSES as ReadonlyArray<string>).includes(value)
  );
}

function matchesTelemetryFilter(record: ContinuityRecord, filter: RecallTelemetryFilter): boolean {
  const payload = record.payload;
  if (filter.mode !== undefined && payload["mode"] !== filter.mode) return false;
  if (filter.status !== undefined && payload["status"] !== filter.status) return false;
  if (filter.host !== undefined && payload["host"] !== filter.host) return false;
  if (filter.channel !== undefined && payload[CONTINUITY_CHANNEL_KEY] !== filter.channel) {
    return false;
  }
  return true;
}
