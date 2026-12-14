/**
 * Hybrid logical clock (design D3): pure arithmetic, no I/O.
 *
 * The rules live in the store engine (`src/core/store-engine/`), which owns
 * the store protocol; this file keeps the old import path for the callers
 * that have not moved to the engine's door yet, as named re-exports.
 * Persistence of the local clock per device lives in `clock-store.ts`.
 */

export {
  compareHlc,
  formatHlc,
  HLC_MAX_DRIFT_MS,
  HLC_ZERO,
  maxHlc,
  parseHlc,
  receiveHlc,
  receiveRaises,
  sendHlc,
} from "../store-engine/index.ts";
export type { Hlc } from "../store-engine/index.ts";
