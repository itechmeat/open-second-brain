/**
 * The reads the link graph takes from an open search index.
 *
 * The index itself is a later module (`core/search`), so the link graph
 * names the methods it calls here and the open index satisfies this
 * shape structurally. Callers keep passing the open index unchanged.
 */

/** One indexed document as the link graph reads it. */
export interface LinkGraphDocument {
  readonly id: number;
}

/** One nearest-neighbour hit as the link graph reads it. */
export interface LinkGraphSemanticHit {
  readonly documentId: number;
  readonly distance: number;
}

/** The open search index, reduced to what the link graph reads. */
export interface LinkGraphStore {
  indexRevision(): number;
  listDocuments(): ReadonlyMap<string, LinkGraphDocument>;
  resolvedDocLinkPairs(): ReadonlyArray<{ readonly source: number; readonly target: number }>;
  vecLoaded(): boolean;
  countEmbeddings(): number;
  chunksForDocument(documentId: number): ReadonlyArray<{ id: number; chunkIndex: number }>;
  embeddingForChunk(chunkId: number): Float32Array | null;
  semanticTopK(
    queryVector: Float32Array,
    opts: { readonly limit: number },
  ): ReadonlyArray<LinkGraphSemanticHit>;
  entitiesForDocument(documentId: number): ReadonlyArray<string>;
  /** The value held under `key` for the lifetime of this open index. */
  slot<T extends { close(): void }>(key: symbol, create: () => T): T;
}
