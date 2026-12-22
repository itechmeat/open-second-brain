/**
 * Shared time-bounds wrapper (truth-correctable-time-aware, Task 7):
 * one `since`/`until` resolution for every MCP recall surface.
 *
 * Bounds parse through the shared time-range grammar (`resolveTimeRange`:
 * ISO date/datetime, today/yesterday, last week/month, `<n>h`/`<n>d`/
 * `<n>w`; the upper edge is inclusive). A grammar refusal - an
 * unparseable point or an inverted range - surfaces as an
 * `MCPError(INVALID_PARAMS)` carrying the search error's typed data,
 * never as a silently ignored filter. The lifted form of the bounds
 * resolver `brain_session_grep` used to carry privately. The parse
 * itself, shared with the CLI truth verb, is `parseTimeBounds` in
 * `../../core/search/time-range.ts`.
 */

import { SearchError, type TimeBounds } from "../../core/search/index.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import { searchErrorData } from "../search-tools.ts";

/**
 * Resolve `since` / `until` through the shared time-range grammar,
 * mapping `SearchError` to `MCPError(INVALID_PARAMS)`. Absent bounds
 * stay open.
 */
export async function resolveTimeBounds(
  since: string | undefined,
  until: string | undefined,
): Promise<TimeBounds> {
  const { parseTimeBounds } = await (
    await import("../../core/search/index.ts")
  )
    .openSearch()
    .timeRange();
  try {
    return parseTimeBounds(since, until);
  } catch (exc) {
    if (exc instanceof SearchError) {
      throw new MCPError(INVALID_PARAMS, exc.message, searchErrorData(exc));
    }
    throw exc;
  }
}
