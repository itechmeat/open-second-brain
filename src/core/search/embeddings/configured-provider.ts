/**
 * Configured-provider resolution (semantic-retrieval-precision, parent
 * t_47fd9523).
 *
 * Resolves the vault's configured embedding provider through the full
 * `resolveSearchConfig` path. Split out from `provider-resolve.ts` so that
 * the low-level endpoint seam stays free of a dependency on the search
 * config barrel (`index.ts`); this module is the one that carries it.
 */

import { resolveSearchConfig } from "../search-config.ts";
import type { SearchConfigOperations } from "../types.ts";
import { makeProvider } from "./provider.ts";
import { providerProducesVectors } from "../../egress/provider-vectors.ts";
import type { EmbeddingProvider } from "./contract.ts";
import {
  type PlatformDirsEnv,
  type OwnerProtection,
  resolveDefaultConfigPath,
  MissingOperationError,
} from "../../paths/index.ts";

/**
 * Resolve the vault's configured embedding provider. Returns `null` when
 * semantic search is disabled (the sentinel provider) or when resolution
 * throws — callers then fall back to a deterministic path rather than
 * failing. Mirrors the inline guard in the hygiene dedup detector.
 *
 * The sentinel is recognised by the contract predicate, not by its name
 * (provenance-at-the-boundary, F2): a provider registered under any other
 * name used to slip past this guard and be handed to a caller that then
 * called `embed()` on it.
 */
export function resolveConfiguredEmbeddingProvider(
  vault: string,
  opts: {
    readonly configPath?: string;
    readonly protectToOwner: OwnerProtection;
    readonly searchOperations: SearchConfigOperations;
    readonly platformDirsEnv: PlatformDirsEnv;
  },
): EmbeddingProvider | null {
  try {
    const configPath = opts.configPath ?? resolveDefaultConfigPath(opts.platformDirsEnv);
    const config = resolveSearchConfig({
      vault,
      configPath,
      protectToOwner: opts.protectToOwner,
      searchOperations: opts.searchOperations,
      platformDirsEnv: opts.platformDirsEnv,
    });
    // The consent is read from the file the semantic configuration was
    // resolved FROM, not from whatever file the process happens to
    // default to: a decline is a decision about a configuration, and a
    // caller that named another file did not have this one in force.
    const provider = makeProvider({ ...config.semantic, configPath: config.configPath ?? null });
    return providerProducesVectors(provider) ? provider : null;
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    return null;
  }
}
