/**
 * The structural neutralizers of untrusted text: the strip of invisible
 * and control characters, the escape of tag-like tokens and the
 * single-line collapse. Lower code than the delimiting of
 * `../untrusted-source.ts`, which wraps a span in its provenance frame:
 * storage neutralizes a recorded value to one line with the same rule
 * (design Decision 2 of the change `decouple-storage-and-diagnostics`),
 * so the rule lives here, in kernel text code, and both take it from
 * here.
 *
 * Language-agnostic by construction: every transform keys off structure
 * - invisible or control characters and tag-like tokens - never off
 * natural-language vocabulary.
 */

/**
 * Characters that have no place in plain note prose but enable injection
 * or display spoofing, matched as a single class. Built from explicit
 * code-point escapes (not literal invisible characters in source) so the
 * set is auditable and the file stays readable:
 *   - C0 controls except TAB (U+0009) and LF (U+000A): U+0000-0008 and
 *     U+000B-001F (this also strips CR U+000D; the body uses LF newlines).
 *   - DEL + C1 controls: U+007F-009F.
 *   - Zero-width, joiners, bidi marks, word joiner, BOM: U+200B-200F,
 *     U+2060, U+FEFF.
 *   - Bidirectional embeddings / overrides / isolates (text-direction
 *     spoofing): U+202A-202E, U+2066-2069.
 * The set is structural, not lexical - it is identical for every human
 * language.
 */
const INJECTION_CONTROL_CHARS = new RegExp(
  "[" +
    "\\u0000-\\u0008\\u000B-\\u001F" + // C0 except TAB, LF
    "\\u007F-\\u009F" + // DEL + C1
    "\\u200B-\\u200F\\u2060\\u202A-\\u202E\\u2066-\\u2069\\uFEFF" + // zero-width / bidi / BOM
    "]",
  "gu",
);

/**
 * The `<` that opens a tag-like token: one followed by a letter (an
 * opening element, this module's own delimiter included), by `/` and a
 * letter (a closing element), by `!` (a comment, CDATA or doctype) or by
 * `?` (a processing instruction). Letters are matched as the Unicode
 * letter class, so the rule holds in any script and in any case. A `<`
 * followed by anything else - a space, a digit, a dash - is prose
 * (`a < b`, `<3`, `<-`) and is left alone. Format characters and
 * combining marks that survive the strip above (a soft hyphen, a
 * variation selector) may sit between the `<`, the `/` and the name
 * without hiding the token: a reader that skips them would see a tag.
 */
const TAG_LIKE_OPENER = /<(?=[\p{Cf}\p{M}]*(?:\/[\p{Cf}\p{M}]*)?\p{L}|[\p{Cf}\p{M}]*[!?])/giu;

/**
 * Neutralize an untrusted text span without altering its visible prose.
 *
 * Two structural transforms, in this exact order:
 *   1. Strip invisible / control characters (see INJECTION_CONTROL_CHARS).
 *      This MUST run first: a stripped character placed between the `<`
 *      and the rest of a tag (e.g. `<<U+200B>/name>`) would slip past the
 *      tag pattern and then be reassembled into a live tag by a later
 *      strip. Stripping before escaping closes that reassembly path.
 *   2. Escape the `<` of every tag-like token to `&lt;` (see
 *      TAG_LIKE_OPENER): the opening and closing forms of this module's
 *      own delimiter, and of any other element, comments and processing
 *      instructions alike. Content can therefore neither close the real
 *      wrapper early, nor forge a second provenance frame, nor close or
 *      open any other block boundary the text is later placed inside.
 *
 * Every other visible character - in any language - passes through
 * unchanged, so the function is a no-op on prose without tags and
 * idempotent on its own output (the escaped `&lt;` no longer starts a
 * tag-like token, and a second strip finds no control characters to
 * remove).
 */
export function neutralizeUntrustedText(text: string): string {
  return stripInjectionControls(text).replace(TAG_LIKE_OPENER, "&lt;");
}

/** Strip the invisible and control characters of {@link INJECTION_CONTROL_CHARS}. */
export function stripInjectionControls(text: string): string {
  return text.replace(INJECTION_CONTROL_CHARS, "");
}

/**
 * Structural single-line neutralizer for untrusted vault strings: the
 * {@link neutralizeUntrustedText} transforms, then any surviving
 * newline/tab run collapsed to one space, so the value can never break a
 * consumer's one-item-per-line structure or smuggle a forged block
 * boundary past review.
 *
 * The collapse also catches U+2028 (LINE SEPARATOR) and U+2029 (PARAGRAPH
 * SEPARATOR): the control strip does not remove them, but many consumers
 * treat them as line breaks, so a value carrying one is not one line
 * whatever its LF count says.
 *
 * Promoted here from two byte-identical private copies (recall-inject,
 * navmap) so every lane neutralizes single-line values the same way.
 */
export function neutralizeSingleLine(text: string): string {
  return neutralizeUntrustedText(text).replace(/[\n\t\u2028\u2029]+/g, " ");
}
