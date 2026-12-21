/**
 * The untrusted-provenance marker: one spelling, one reader, one writer.
 *
 * The retrieval trust gate has always branched on an `untrusted_source`
 * frontmatter key, and until this unit nothing in the repository wrote it -
 * the only other occurrences were two tests hand-constructing the field. A
 * gate branch reachable only from a key no writer produces is not a gate.
 * This module is the seam that closes it: the intake boundary stamps the
 * marker through {@link untrustedSourceFrontmatter}, and the gate reads it
 * through {@link hasUntrustedSourceMarker}, so the two halves cannot drift
 * apart over the spelling of a token.
 *
 * A deliberate leaf: it imports the delimiter module for the token name and
 * nothing else, so both the trust layer (which reads) and the entity
 * registry (which writes) can depend on it without an initialisation-order
 * loop.
 */

import {
  INTAKE_TRUST,
  SOURCE_CONTENT_HASH_FRONTMATTER_KEY,
  UNTRUSTED_SOURCE_FRONTMATTER_KEY,
  sourceContentHashFrontmatter,
  untrustedSourceFrontmatter,
  type IntakeTrust,
} from "../../text/index.ts";

// The writer's half of the marker (the trust vocabulary, both frontmatter
// keys and the fragments a writer merges in) lives with the delimiter
// token it is bound to, so the entity registry, an earlier module than
// this trust layer, writes the marker without importing it. This module
// keeps the reader and names the writer's half by name.
export {
  INTAKE_TRUST,
  SOURCE_CONTENT_HASH_FRONTMATTER_KEY,
  sourceContentHashFrontmatter,
  UNTRUSTED_SOURCE_FRONTMATTER_KEY,
  untrustedSourceFrontmatter,
  type IntakeTrust,
} from "../../text/index.ts";

/**
 * Does this frontmatter declare untrusted provenance? Tolerant of the
 * boolean the writer emits and of the string form a hand edit or a YAML
 * round-trip can leave behind.
 */
export function hasUntrustedSourceMarker(meta: Readonly<Record<string, unknown>>): boolean {
  const value = meta[UNTRUSTED_SOURCE_FRONTMATTER_KEY];
  return value === true || value === "true";
}
