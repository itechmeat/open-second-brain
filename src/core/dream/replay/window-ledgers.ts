/**
 * The two ledgers a pass keeps between its windows as device-local files,
 * read apart from the planning that spends them: the day's cross-topic
 * allowance by owner, and the baselines of the rollup rungs. The replay
 * folds the same two from the records of the brain store (`ledgers.ts`),
 * and every reader of the owner role loads that fold, so nothing of the
 * planning is imported here. The writers stay beside the plans.
 */

import { existsSync, readFileSync } from "node:fs";

import { crossTopicLedgerPath, rollupLedgerPath } from "../../state/machine-state-paths.ts";

/** On-disk ledger schema version. */
export const CROSS_TOPIC_LEDGER_VERSION = 1;
/** On-disk ledger schema version. */
export const ROLLUP_LEDGER_VERSION = 1;

/**
 * Persisted daily budget: the last calendar date each owner token
 * promoted a cross-topic rule. Read fail-open (absent or unparseable
 * treats every owner as under budget - a corrupt ledger must never
 * block the pass it audits).
 */
export interface CrossTopicLedger {
  readonly version: number;
  readonly last_promoted: Readonly<Record<string, string>>;
}

/** Read the ledger, or null when absent or unparseable (treated as fresh). */
export function readCrossTopicLedger(
  vault: string | null,
  configPath?: string,
): CrossTopicLedger | null {
  const path = crossTopicLedgerPath(vault, configPath);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<CrossTopicLedger>;
    return Object.freeze({
      version: typeof parsed.version === "number" ? parsed.version : CROSS_TOPIC_LEDGER_VERSION,
      last_promoted: Object.freeze({ ...parsed.last_promoted }),
    });
  } catch {
    return null;
  }
}

/**
 * Persisted counter state. `baselines[tier]` is the rung's source count
 * the last time it fired; `produced[tier]` is the cumulative number of
 * rollups the rung has emitted (the next rung's source count).
 */
export interface RollupLedger {
  readonly version: number;
  readonly baselines: Readonly<Record<string, number>>;
  readonly produced: Readonly<Record<string, number>>;
}

/** Read the ledger, or null when absent or unparseable (treated as fresh). */
export function readRollupLedger(vault: string | null, configPath?: string): RollupLedger | null {
  const path = rollupLedgerPath(vault, configPath);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<RollupLedger>;
    return Object.freeze({
      version: typeof parsed.version === "number" ? parsed.version : ROLLUP_LEDGER_VERSION,
      baselines: Object.freeze({ ...parsed.baselines }),
      produced: Object.freeze({ ...parsed.produced }),
    });
  } catch {
    return null;
  }
}
