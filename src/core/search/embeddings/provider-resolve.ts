/**
 * Provider-resolution / no-op seam (semantic-retrieval-precision, parent
 * t_47fd9523).
 *
 * Two shared, dependency-light helpers modeled on `openai-compat.ts`'s
 * fail-closed-validation + graceful-no-op discipline:
 *
 *   - `resolveConfiguredEmbeddingProvider` resolves the vault's
 *     configured embedding provider, returning `null` (never throwing
 *     into the hot path) when semantic search is disabled or resolution
 *     fails. The entity semantic-dedup pass uses this for its cosine
 *     layer.
 *   - `resolveOpenAiCompatEndpoint` validates an OpenAI-compatible
 *     endpoint config (base_url + model + env-resolved api key) once,
 *     fail-closed when a feature is enabled but its endpoint is
 *     incomplete, and a graceful no-op (null) when the feature is off.
 *     This is THE SEAM the child cross-encoder rerank stage reuses so
 *     provider resolution is not re-implemented per feature.
 *
 * The endpoint body itself lives in `core/egress/http-endpoint.ts`, lowered
 * there so the decision model reads the same rules without importing the
 * search subject; this module keeps the search-facing export by wrapping
 * it and re-throwing its refusals as `SearchError` with the same codes
 * and messages search callers have always caught.
 */

import { SearchError } from "../types.ts";
import {
  EgressEndpointError,
  resolveOpenAiCompatEndpoint as resolveEgressOpenAiCompatEndpoint,
  type OpenAiCompatEndpoint,
  type ResolveEndpointInput as EgressResolveEndpointInput,
} from "../../egress/http-endpoint.ts";

export type { OpenAiCompatEndpoint } from "../../egress/http-endpoint.ts";

/**
 * The search-facing input: the egress input with the environment
 * optional, the shape search callers have always passed.
 */
export type ResolveEndpointInput = Omit<EgressResolveEndpointInput, "env"> & {
  /** Environment map; defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
};

/**
 * Resolve an OpenAI-compatible endpoint config, fail-closed. Returns
 * `null` when `enabled` is false (graceful no-op — zero cost, no
 * validation). When enabled, requires base_url, model, and a non-empty
 * api key (from `apiKey`, else `env[envKey]`), throwing a `SearchError`
 * with a `label`-prefixed message otherwise — the same discipline
 * `openai-compat.ts` applies when semantic is enabled without an
 * endpoint. `label` names the config family, e.g. `search_rerank`.
 */
export function resolveOpenAiCompatEndpoint(
  input: ResolveEndpointInput,
  label: string,
): OpenAiCompatEndpoint | null {
  try {
    return resolveEgressOpenAiCompatEndpoint({ ...input, env: input.env ?? process.env }, label);
  } catch (err) {
    if (err instanceof EgressEndpointError) throw new SearchError(err.code, err.message);
    throw err;
  }
}
