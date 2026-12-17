// The pure freshness-trend classifier lives in the search module
// (`core/search/freshness-trend.ts`), below the dream and search callers
// that share it; this path keeps its exports by name.
export {
  FRESHNESS_TRENDS,
  DEFAULT_TREND_WINDOWS,
  classifyFreshnessTrend,
  parseFreshnessTrend,
} from "../search/freshness-trend.ts";
export type {
  FreshnessTrend,
  TrendEvidenceEvent,
  TrendWindows,
  ClassifyFreshnessTrendInput,
  FreshnessTrendReport,
} from "../search/freshness-trend.ts";
