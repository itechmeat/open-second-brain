/**
 * The substitution-safety ordering for resolved secret values: dedupe,
 * drop sub-floor entries, and order longest-first.
 *
 * The order is the safety rule, not cosmetics: when one resolved value
 * contains another, a shorter-first replacement would destroy the longer
 * value's match and leak its head as a fragment, so every caller that
 * substitutes literal values into text goes through this. The minimum
 * length is the over-redaction guard: a one- or two-character resolved
 * value would blank every occurrence of those characters in the
 * surrounding text. A credential shorter than the floor is not scrubbed
 * - accepted, because real credentials clear the floor and the
 * collateral damage of a short literal dwarfs its leak value.
 *
 * A leaf of the egress module, below the secret-reference module
 * (`core/secret-ref.ts`) which re-exports these names: the egress guard
 * is the one caller that must not reach up into the secrets module for
 * an ordering rule.
 */

export const MIN_REDACTED_LITERAL_LENGTH = 8;

export function sortedDistinctLiterals(values: Iterable<string>): string[] {
  return [...new Set(values)]
    .filter((value) => value.length >= MIN_REDACTED_LITERAL_LENGTH)
    .sort((a, b) => b.length - a.length);
}
