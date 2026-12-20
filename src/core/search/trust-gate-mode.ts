/**
 * The search side of the retrieval trust gate's mode: the resolver the
 * search options call, which refuses an invalid mode with a
 * `SearchError`. The mode vocabulary, its keys and the legacy boolean
 * stay with the gate (`src/core/rules/trust/retrieval-gate.ts`).
 */

import { envOrConfig } from "../validate.ts";
import {
  isSearchTrustGateMode,
  resolveSearchTrustGateLegacyEnabled,
  SEARCH_TRUST_GATE_MODE,
  SEARCH_TRUST_GATE_MODE_CONFIG,
  SEARCH_TRUST_GATE_MODE_ENV,
  type SearchTrustGateMode,
} from "../rules/trust/retrieval-gate.ts";
import { SearchError } from "./search-error.ts";

/**
 * Resolve the gate's mode: an explicit mode key wins (env over machine
 * config; an invalid value is a misconfiguration refused with a
 * `SearchError` naming the key actually in force - never silently
 * defaulted); absent the mode key, the legacy boolean maps `true` to
 * `enforce` - the excluding behavior it switched on before the mode
 * existed, so a vault that opted in keeps excluding across the upgrade -
 * and `false` to `off`; with neither set the default is `off`. Measuring
 * first is an explicit `search_trust_gate_mode: shadow`.
 */
export function resolveSearchTrustGateMode(input: {
  readonly env?: NodeJS.ProcessEnv;
  readonly config?: Readonly<Record<string, string>>;
}): SearchTrustGateMode {
  const env = input.env ?? {};
  const config = input.config ?? {};
  const raw = envOrConfig(env, config, SEARCH_TRUST_GATE_MODE_ENV, SEARCH_TRUST_GATE_MODE_CONFIG);
  if (raw !== null) {
    if (isSearchTrustGateMode(raw)) return raw;
    const inForce = env[SEARCH_TRUST_GATE_MODE_ENV]
      ? SEARCH_TRUST_GATE_MODE_ENV
      : SEARCH_TRUST_GATE_MODE_CONFIG;
    throw new SearchError(
      "INVALID_INPUT",
      `${inForce} must be 'off', 'shadow' or 'enforce', got '${raw}'`,
    );
  }
  return resolveSearchTrustGateLegacyEnabled({ env, config })
    ? SEARCH_TRUST_GATE_MODE.enforce
    : SEARCH_TRUST_GATE_MODE.off;
}
