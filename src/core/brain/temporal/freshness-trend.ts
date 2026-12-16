/**
 * The freshness-trend classification now lives in the dream module, which
 * both the dream refresh and the belief-evolution report read downward.
 */

export {
  classifyFreshnessTrend,
  DEFAULT_TREND_WINDOWS,
  FRESHNESS_TRENDS,
  parseFreshnessTrend,
  type ClassifyFreshnessTrendInput,
  type FreshnessTrend,
  type FreshnessTrendReport,
  type TrendEvidenceEvent,
  type TrendWindows,
} from "../../dream/freshness-trend.ts";
