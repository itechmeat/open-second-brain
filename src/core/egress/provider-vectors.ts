/**
 * Whether an embedding provider produces vectors (provenance-at-the-
 * boundary, F2): the single predicate that tells a real provider from the
 * configuration sentinel. A pure fact over the provider's own
 * `producesVectors` field, so the claims and the search lane read it from
 * here; `search/embeddings/contract.ts` re-exports it by name.
 */

/** The fields of an embedding provider the predicate is asked about. */
export interface VectorProducingProvider {
  /** The provider's registered label (`EmbeddingProvider.name`). */
  readonly name: string;
  /** Absent means the provider produces vectors. */
  readonly producesVectors?: boolean;
}

/**
 * True when `provider` embeds text. The single predicate every site that
 * needs to tell a real provider from the configuration sentinel calls -
 * `resolveConfiguredEmbeddingProvider`, the hygiene dedup detector, and
 * the readiness probe.
 */
export function providerProducesVectors(provider: VectorProducingProvider): boolean {
  return provider.producesVectors ?? true;
}
