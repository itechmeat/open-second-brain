/**
 * An operator's own record of an embedding-model announcement they have
 * read: the model named explicitly, and its announced sunset date.
 *
 * A leaf of the policy module, below both readers: the `embeddings:`
 * block resolves a vault's declaration into this shape, and the sunset
 * survey (`search/embeddings/sunset.ts`) classifies against it and
 * re-exports the type, so every importer keeps its path. A declaration
 * that meant "whatever is configured" would silently re-target itself
 * when `embedding_model` changed, asserting one vendor's shutdown date
 * about a different vendor's model.
 */

export interface EmbeddingSunsetDeclaration {
  readonly model: string;
  readonly sunsetAt: string;
}
