/**
 * The untrusted-source vocabulary of Open Second Brain as pure text: the
 * delimiter tag, the fence that wraps vault-derived text for a model, and
 * the frontmatter facts a writer stamps on content of untrusted intake,
 * with the other trust stamps of a page: the entity-contamination marker
 * and the provenance level with the trust ordering it gives recall.
 * Policy, claims and the decision model take them from this door; the
 * policy file that wraps whole notes keeps its exports by importing them.
 */

import type { FrontmatterMap } from "./frontmatter.ts";
import { neutralizeUntrustedText } from "./neutralize-untrusted.ts";

/** The delimiter tag name. Exported so callers and tests share one source. */
export const UNTRUSTED_SOURCE_TAG = "untrusted_source";

/** Escape a value for safe inclusion in a double-quoted XML attribute. */
export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Fence AGGREGATE untrusted content that has no single source file - text
 * assembled from many vault notes at once, such as a recall brief built from
 * note titles. It uses the SAME delimiter tag and the SAME body
 * neutralization as {@link wrapUntrustedSource}, so a downstream model treats
 * the span identically as vault-derived untrusted content; it just carries an
 * `origin` label instead of a per-file `path`/`sha256` (there is no single
 * file to hash). The body is neutralized (control/bidi/zero-width strip plus
 * tag-like token escape) so embedded content can neither close the fence
 * early nor forge a second provenance frame. Only the body is escaped: the
 * fence's own opening and closing tags are written after it, intact.
 */
export function fenceUntrustedContent(text: string, origin: string): string {
  const body = neutralizeUntrustedText(text);
  const open = `<${UNTRUSTED_SOURCE_TAG} origin="${escapeAttribute(origin)}">`;
  return `${open}\n${body}\n</${UNTRUSTED_SOURCE_TAG}>`;
}

// ----- The untrusted-provenance marker, writer's half (`trust/untrusted-provenance.ts` keeps the reader)

/**
 * Whether content entering the vault carries the vault's own authority.
 *
 * Structural, and orthogonal to `ProvenanceLevel`: that vocabulary bands how
 * a conclusion was DERIVED (stated / deduced / inferred), which says nothing
 * about where the material came from. A scraped page states its claims just
 * as firmly as the operator states theirs; what differs is who is entitled
 * to have put them in the vault.
 */
export const INTAKE_TRUST = {
  /** Named a location inside the operator's own vault. */
  trusted: "trusted",
  /** Named an address outside it, or no location this vault owns. */
  untrusted: "untrusted",
} as const;

export type IntakeTrust = (typeof INTAKE_TRUST)[keyof typeof INTAKE_TRUST];

/**
 * The frontmatter key marking a page whose content entered under untrusted
 * provenance.
 *
 * Deliberately the same token as the delimiter tag: a page carrying the
 * marker and a span wrapped in `<untrusted_source>` are the same claim about
 * the same material, made at write time and at model-payload time, and the
 * gate already reads this name. Bound to the delimiter constant rather than
 * respelled so the two can never diverge.
 */
export const UNTRUSTED_SOURCE_FRONTMATTER_KEY = UNTRUSTED_SOURCE_TAG;

/**
 * The frontmatter key recording the SHA-256 of the source bytes a trusted
 * intake was classified against.
 *
 * An AUDIT RECORD, not a gate. Nothing in this release reads it back, and that
 * is deliberate rather than unfinished: the same shape as the preference
 * content hash in `content-hash.ts`, which is written on promotion and only
 * ever compared to report drift, never to refuse a read. Recording the digest
 * costs one frontmatter line and answers, later, which bytes the caller
 * claimed this extraction came from - a question that had no answer at all
 * while trust was decided from a path string. Turning it into a gate would be
 * a second decision (what does a changed source mean for entities already
 * written?) and is not made here.
 *
 * Declared beside {@link UNTRUSTED_SOURCE_FRONTMATTER_KEY} because the two
 * travel together: the same writer merges both into the same extras map, so
 * one place owns both spellings.
 */
export const SOURCE_CONTENT_HASH_FRONTMATTER_KEY = "source_content_hash";

/**
 * The frontmatter fragment a writer merges in for the given trust. Trusted
 * content adds NOTHING - an absent marker is the untouched, pre-existing
 * shape, so a trusted write stays byte-identical to one that never knew
 * about trust at all.
 */
export function untrustedSourceFrontmatter(trust: IntakeTrust): FrontmatterMap {
  return trust === INTAKE_TRUST.untrusted ? { [UNTRUSTED_SOURCE_FRONTMATTER_KEY]: true } : {};
}

/**
 * The frontmatter fragment recording the source content hash, when there is
 * one. An absent hash adds NOTHING rather than an empty key: a page whose
 * source had no bytes to hash should not carry a field claiming it was
 * hashed, and the page then stays byte-identical to one written before this
 * record existed.
 */
export function sourceContentHashFrontmatter(contentHash: string | undefined): FrontmatterMap {
  return contentHash === undefined ? {} : { [SOURCE_CONTENT_HASH_FRONTMATTER_KEY]: contentHash };
}

// ----- Contamination marker ------------------------------------------------

/**
 * Frontmatter marker key stamped on a page whose synthesized conclusion
 * failed the entity-contamination check (asserted provenance for an
 * entity absent from every cited source). This module owns the name so
 * contamination stays a single boundary: the detector here and any
 * read-time trust consumer (the retrieval trust gate) agree on the one
 * structural key rather than each hardcoding it. Structural, not lexical.
 */
export const ENTITY_CONTAMINATION_FRONTMATTER_KEY = "entity_contamination";

/**
 * True when a raw frontmatter map carries a truthy entity-contamination
 * marker (boolean `true` or the string `"true"`). A missing or falsey
 * value is clean. Reads only the one structural key - never note prose.
 */
export function hasEntityContaminationMarker(meta: Readonly<Record<string, unknown>>): boolean {
  const value = meta[ENTITY_CONTAMINATION_FRONTMATTER_KEY];
  return value === true || value === "true";
}

// ----- Provenance level ----------------------------------------------------

/**
 * Trust band of a piece of knowledge, ordered most-trusted first:
 *   - `stated`   - asserted by the operator (or promoted from operator signals),
 *   - `deduced`  - a logically-entailed conclusion from stated premises,
 *   - `inferred` - a machine-generalized pattern, the least authoritative.
 */
export type ProvenanceLevel = "stated" | "deduced" | "inferred";

/** Every level exactly once, most-trusted first. The trust rank is the index. */
export const PROVENANCE_LEVELS: readonly ProvenanceLevel[] = Object.freeze([
  "stated",
  "deduced",
  "inferred",
]);

/**
 * Narrow an arbitrary value to a {@link ProvenanceLevel}, or null when it is
 * not one. Case- and whitespace-insensitive. Returns null for non-strings so
 * a frontmatter read never needs an `as` cast to satisfy the type.
 */
export function asProvenanceLevel(value: unknown): ProvenanceLevel | null {
  if (typeof value !== "string") return null;
  const token = value.trim().toLowerCase();
  for (const level of PROVENANCE_LEVELS) {
    if (level === token) return level;
  }
  return null;
}

/**
 * Trust rank: the position of the level in {@link PROVENANCE_LEVELS}. Lower is
 * more trusted (`stated` = 0). Recall sorts ascending by this rank so that an
 * operator-stated rule outranks a machine-inferred one.
 */
export function provenanceTrustRank(level: ProvenanceLevel): number {
  return PROVENANCE_LEVELS.indexOf(level);
}

// ----- Provenance trust ordering -------------------------------------------

/** The provenance level of a record; absent reads as the most-trusted `stated`. */
export function provenanceLevelOf(record: {
  readonly provenance?: ProvenanceLevel;
}): ProvenanceLevel {
  return record.provenance ?? "stated";
}

/**
 * Stable-sort records by provenance trust (most-trusted first) when enabled.
 * Returns the input order unchanged when disabled.
 */
export function sortByProvenanceTrust<T extends { readonly provenance?: ProvenanceLevel }>(
  records: readonly T[],
  enabled: boolean,
): T[] {
  if (!enabled) return [...records];
  return [...records].toSorted(
    (a, b) => provenanceTrustRank(provenanceLevelOf(a)) - provenanceTrustRank(provenanceLevelOf(b)),
  );
}
