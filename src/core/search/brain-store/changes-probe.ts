/**
 * The change probe over the brain store as both front doors run it (design
 * D5, task 1.9): the `brain_changes` tool and `o2b brain changes --since
 * <watermark>`. See `./changes.ts` for the watermark contract.
 *
 * Below local reach it answers nothing, by name: brain store records reach
 * local callers only, the same rule search applies to them
 * (`isPathReadableAtReach`).
 */

import { TRANSPORT_REACH, type TransportReach } from "../../graph/transport-reach.ts";
import type { SearchConfigOperations } from "../types.ts";
import { resolveSearchConfig } from "../search-config.ts";
import { brainChanges, type BrainChanges } from "./changes.ts";
import type { PlatformDirsEnv, OwnerProtection } from "../../paths/index.ts";

/** The reason a probe below local reach names. */
export const CHANGES_REACH_REASON = "reach" as const;

/** The answer a caller below local reach receives. */
export interface BrainChangesRefusal {
  readonly measured: false;
  readonly reason: typeof CHANGES_REACH_REASON;
  readonly detail: string;
}

export type BrainChangesView = (BrainChanges & { readonly measured: true }) | BrainChangesRefusal;

export interface BuildBrainChangesOptions {
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The vault, or `null` with none: the index is then keyed by the store id (D14). */
  readonly vault: string | null;
  readonly reach: TransportReach;
  readonly configPath: string;
  readonly since?: string;
  readonly limit?: number;
}

/** Run the probe, or name the reach refusal. Throws `SearchError` for bad input. */
export async function buildBrainChanges(opts: BuildBrainChangesOptions): Promise<BrainChangesView> {
  if (opts.reach !== TRANSPORT_REACH.local) {
    return {
      measured: false,
      reason: CHANGES_REACH_REASON,
      detail: "brain store records are reported at local reach only",
    };
  }
  const config = resolveSearchConfig({
    vault: opts.vault,
    configPath: opts.configPath,
    protectToOwner: opts.protectToOwner,
    searchOperations: opts.searchOperations,
    platformDirsEnv: opts.platformDirsEnv,
  });
  const changes = await brainChanges(config, {
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
  });
  return { measured: true, ...changes };
}
