/**
 * The read half of the knowledge-pack provenance stamp
 * (`src/core/brain/portability/pack-stamp.ts`, which documents the stamp
 * and re-exports these by name): the frontmatter key and the parser the
 * preference reader and the search layer use. Standalone, like the
 * stamp file.
 */

/** Frontmatter key carrying the stamp on installed preferences and pages. */
export const KNOWLEDGE_PACK_FIELD = "knowledge_pack";

const STAMP_RE = /^([a-z0-9][a-z0-9._-]{0,63})@([0-9a-f]{12})$/;

export interface KnowledgePackStamp {
  readonly name: string;
  /** First {@link KNOWLEDGE_PACK_STAMP_DIGEST_CHARS} hex chars of the digest. */
  readonly digest: string;
}

/** Parse a frontmatter value into a stamp, or `null` when it is not one. */
export function parseKnowledgePackStamp(value: unknown): KnowledgePackStamp | null {
  if (typeof value !== "string") return null;
  const m = STAMP_RE.exec(value.trim());
  return m ? { name: m[1]!, digest: m[2]! } : null;
}
