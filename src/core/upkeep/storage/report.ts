/**
 * The storage report: one measured-or-refused answer about what this
 * vault's storage holds and where it is heading.
 *
 * One builder serves both front doors - `o2b brain storage` and this
 * `brain_storage` tool - so the two surfaces cannot disagree about the
 * census, the forecast or the tier: the report object IS the shared
 * source, and each surface only decides how to render it.
 *
 * ## What one invocation does
 *
 * The invocation takes ONE census and puts it to all three uses the
 * report has: the per-surface reading the caller sees, the fresh
 * `latestUsage` reading the forecast tiers on (the two-truths rule in
 * `./forecast.ts` - a stored aggregate is advisory,
 * a fresh census is the fact), and the one `storage_usage` sample the
 * invocation records. Each report therefore appends exactly one sample;
 * the series keeps accumulating precisely because the report was asked
 * for. A caller that may only read (`unrecorded`) gets the same report,
 * and its sample says `appended: false`.
 *
 * ## Reach honesty
 *
 * The census is a whole-vault byte figure: it counts every page,
 * withheld pages included, so its totals move when a page the caller may
 * not read appears or goes, and no filtered form of it exists. Below
 * local reach the number is therefore not taken at all - the
 * `link_integrity` model (`src/mcp/brain/hygiene-tools.ts`) - and the report answers
 * `measured: false` with the named reason. No sample is recorded on a
 * refused call: the sample would require taking the very census the
 * refusal withholds.
 *
 * ## No cap means unbounded
 *
 * An absent `storage.cap_bytes` is the default and is reported as the
 * tier it is: `unbounded`. Bytes are reported, no days-to-exhaustion is
 * invented, nothing pauses and nothing refuses - a forecast against an
 * invented default cap would be exactly the misleading number the
 * storage lifecycle removes.
 */

import { requirePolicyOperations, type PlatformDirsEnv } from "../../paths/index.ts";
import type { StorageReportPort } from "../ports.ts";
import { forecastStorageUsage, sampleStorageUsage, type StorageForecast } from "./forecast.ts";
import type { StorageUsage } from "./usage.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../paths/index.ts";

/**
 * The reason a report below local reach names, beside the reasons the
 * measurement itself returns (`surface_unreadable`): the census was not
 * taken at all because of who was asking, not because it failed.
 */
export const STORAGE_REACH_REASON = "reach" as const;

/** Every reason a report can name for answering without a measurement. */
export type StorageReportRefusalReason = typeof STORAGE_REACH_REASON;

/** The report a caller below local reach receives: no bytes, a named reason. */
export interface StorageReportRefusal {
  readonly measured: false;
  readonly reason: StorageReportRefusalReason;
  /** Why the census is local-reach-only, stated for the caller. */
  readonly detail: string;
}

/** The report a local-reach caller receives: census, forecast, sample. */
export interface StorageReport {
  readonly measured: true;
  /** The census the invocation took; refused surfaces are in `unmeasured`. */
  readonly usage: StorageUsage;
  /** The forecast over the configured cap, tiered on the fresh census. */
  readonly forecast: StorageForecast;
  /** The sample this invocation recorded, named when the append failed. */
  readonly sample: {
    readonly runId: string;
    readonly appended: boolean;
    readonly appendError?: string;
  };
}

/** Either a measured report or the named refusal to take one. */
export type StorageReportView = StorageReport | StorageReportRefusal;

export interface BuildStorageReportOptions {
  readonly vault: string;
  /** How far the caller had to reach; the census answers at local reach only. */
  readonly reach: TransportReach;
  /** The readers of the storage block. */
  readonly policy: StorageReportPort;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** Report without recording the sample, for a caller that may only read. */
  readonly unrecorded?: boolean;
}

/**
 * Build one storage report, or the named reach refusal.
 *
 * A vault whose brain config cannot be read throws the named
 * `BrainConfigError`: a report about an uninitialized vault has no cap to
 * forecast against, and answering as an unbounded empty vault would be
 * the misleading default this subsystem refuses to invent.
 */
export function buildStorageReport(
  opts: BuildStorageReportOptions,
  /** The machine config the cap and the census resolve from. */
  configPath: string,
): StorageReportView {
  requirePolicyOperations(
    opts?.policy,
    ["loadBrainConfigDetailedAt", "resolveStorage"],
    "buildStorageReport",
  );
  if (opts.reach !== TRANSPORT_REACH.local) {
    return {
      measured: false,
      reason: STORAGE_REACH_REASON satisfies StorageReportRefusalReason,
      detail: "storage usage is measured over the whole vault and is reported at local reach only",
    };
  }
  const storage = opts.policy.resolveStorage(
    opts.policy.loadBrainConfigDetailedAt(opts.vault, configPath).config,
  );
  // One census, three uses: the reading, the forecast's fresh truth,
  // and the sample. Fail-soft by the sampler's contract - an append
  // failure is carried on the report, not swallowed.
  const sample = sampleStorageUsage(opts.vault, {
    configPath,
    platformDirsEnv: opts.platformDirsEnv,
    ...(opts.unrecorded === true ? { unrecorded: true } : {}),
  });
  const forecast = forecastStorageUsage(opts.vault, {
    capBytes: storage.cap_bytes,
    latestUsage: sample.usage,
    warnPercent: storage.warn_percent,
    criticalPercent: storage.critical_percent,
    warnDays: storage.warn_days,
    criticalDays: storage.critical_days,
  });
  return {
    measured: true,
    usage: sample.usage,
    forecast,
    sample: {
      runId: sample.runId,
      appended: sample.appended,
      ...(sample.appendError !== undefined ? { appendError: sample.appendError } : {}),
    },
  };
}
