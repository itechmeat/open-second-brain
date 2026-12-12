/**
 * Unicode-aware key normaliser used wherever the Brain layer
 * constructs a dedup or comparison key from user-supplied text.
 *
 * Two transforms applied in order:
 *
 * 1. `String.prototype.normalize("NFKC")` - compatibility composition.
 *    Folds visually-equivalent codepoint variants (fullwidth /
 *    halfwidth Latin, half-width vs full-width letters, composed vs
 *    decomposed accents, ligature decomposition, etc.) into one
 *    canonical form. NFC is too narrow - it keeps the fullwidth
 *    `H` (U+FF28) distinct from the halfwidth `H`. NFKC merges them.
 *
 * 2. `String.prototype.toLowerCase()` - Unicode-aware case folding.
 *    JavaScript's default `toLowerCase` performs locale-independent
 *    Unicode case mapping (per the spec it uses the
 *    `String.prototype.toLowerCase` algorithm from ECMA-262 §22.1).
 *    Not as exhaustive as Python's `str.casefold` but close enough
 *    for vault dedup: a capital letter of any cased script to its small
 *    form (U+0531 to U+0561, U+03A3 to U+03C3, U+00C4 to U+00E4), etc.
 *
 * The resulting string is suitable as the canonical input to a hash
 * function or as a comparison key for near-duplicate detection.
 * It is NOT suitable for display - the casefold step is lossy.
 */
export function normalizeForDedup(input: string): string {
  return input.normalize("NFKC").toLowerCase();
}
