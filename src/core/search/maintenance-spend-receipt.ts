/**
 * The model spend one maintenance pass recorded on its journal row.
 * Shared downward so the search indexer and backfill can report the same
 * receipt shape without importing the upkeep journal.
 */

import type { EmbeddingPriceSource } from "./embeddings/pricing.ts";

/**
 * What one model-spending pass spent, as the cost kernel priced it
 * before the provider was called. The journal row persists it as the
 * audit unit the lane renders; this file is its single definition, below
 * both the upkeep journal, which re-exports it, and the search indexer,
 * so the shape cannot grow a second definition.
 */
export interface MaintenanceSpendReceipt {
  /** The model the pass named; null when the config leaves it unset. */
  readonly model: string | null;
  readonly tokens: number;
  /**
   * Null when nobody stated the model's price. A row written before price
   * sources existed keeps the number it was written with.
   */
  readonly estimatedUsd: number | null;
  /** True when `--force-cost` overrode a positive gate that would have blocked the run. */
  readonly forced: boolean;
  /**
   * Who stated the price the estimate used. Absent on rows written before
   * price sources existed: such a row's source is unrecorded, not known.
   */
  readonly priceSource?: EmbeddingPriceSource;
}
