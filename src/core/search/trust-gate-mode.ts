/**
 * The mode of the retrieval trust gate as search configures it: the mode
 * vocabulary, its keys, the legacy boolean and the resolver the search
 * options call, which refuses an invalid mode with a `SearchError`. The
 * gate itself (`src/core/rules/trust/retrieval-gate.ts`) takes a resolved
 * active mode.
 */

import { envOrConfig, parseBool } from "../validate.ts";
import { SearchError } from "./search-error.ts";

/**
 * The resolved posture of the gate (session-mining-economy, t_05a0eaa4):
 *   - `off`     - the gate does not run; ranking and the outcome shape
 *                 stay byte-identical,
 *   - `shadow`  - the classification runs, nothing is excluded, and every
 *                 would-be refusal is recorded with its structural reasons
 *                 into the receipts,
 *   - `enforce` - today's excluding behavior, made explicit.
 */
export const SEARCH_TRUST_GATE_MODE = Object.freeze({
  off: "off",
  shadow: "shadow",
  enforce: "enforce",
} as const);

export type SearchTrustGateMode =
  (typeof SEARCH_TRUST_GATE_MODE)[keyof typeof SEARCH_TRUST_GATE_MODE];

/** True when `value` is one of the three mode tokens. */
export function isSearchTrustGateMode(value: string): value is SearchTrustGateMode {
  return (Object.values(SEARCH_TRUST_GATE_MODE) as string[]).includes(value);
}

/** Environment variable for the trust gate mode. */
export const SEARCH_TRUST_GATE_MODE_ENV = "OPEN_SECOND_BRAIN_SEARCH_TRUST_GATE_MODE";
/** Machine-config key for the trust gate mode. */
export const SEARCH_TRUST_GATE_MODE_CONFIG = "search_trust_gate_mode";
/** Environment variable of the legacy boolean enable flag. */
export const SEARCH_TRUST_GATE_LEGACY_ENV = "OPEN_SECOND_BRAIN_SEARCH_TRUST_GATE";
/** Machine-config key of the legacy boolean enable flag. */
export const SEARCH_TRUST_GATE_LEGACY_CONFIG = "search_trust_gate_enabled";

/**
 * The legacy boolean enable flag, env over machine config, default
 * false. An invalid value is refused naming the key actually in force,
 * so an operator who set the env var is not sent to a config key they
 * never wrote.
 */
export function resolveSearchTrustGateLegacyEnabled(input: {
  readonly env?: NodeJS.ProcessEnv;
  readonly config?: Readonly<Record<string, string>>;
}): boolean {
  const env = input.env ?? {};
  const legacy = envOrConfig(
    env,
    input.config ?? {},
    SEARCH_TRUST_GATE_LEGACY_ENV,
    SEARCH_TRUST_GATE_LEGACY_CONFIG,
  );
  const inForce = env[SEARCH_TRUST_GATE_LEGACY_ENV]
    ? SEARCH_TRUST_GATE_LEGACY_ENV
    : SEARCH_TRUST_GATE_LEGACY_CONFIG;
  return parseBool(legacy, false, inForce);
}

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
