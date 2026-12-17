/**
 * The append path's side of the store requirements (`requirements.ts`):
 * refuse a record kind a store requirement reserves for a newer version.
 * It reads only the small device-local file `repairs/requirements.json`
 * (one stat per append; the file is read again only when it changed), so
 * the append path never reads the store for it.
 *
 * The file holds the folded requirements themselves, not a verdict for
 * one version: every version computes what it must not write from them,
 * so a file a newer version wrote still gates this one after a downgrade.
 *
 * Some records are never gated, whatever a requirement or the file says:
 * every record of the `settings` stream (settings, the view writer's and
 * the dream owner's claims, requests and releases, device retirements and
 * releases, the requirements and their withdrawals) and the owner's undo
 * of a repair, a topic undo and a compaction: a machine needs them to
 * keep itself and the store coherent, and to undo what went wrong.
 */

// The requirement gate lives in the storage row
// (`core/store/requirement-gate.ts`); storage owns the append refusal.
// This file keeps its exports by name for the content repairs.
export {
  NEVER_GATED_KINDS,
  NEVER_GATED_STREAM,
  StoreRequirementError,
  assertKindsAllowed,
  blockedFor,
  readBlockedKinds,
  readKeptRequirements,
} from "../store/requirement-gate.ts";
export type { GatedInput, KeptRequirement } from "../store/requirement-gate.ts";
