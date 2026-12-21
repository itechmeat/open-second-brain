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

// ----- Topic key and quote folds ------------------------------------------

/** A run of whitespace of any kind, collapsed to one space. */
const WHITESPACE_RUN_RE = /\s+/g;

/**
 * The one form every typographic quote variant folds to in the IDENTITY
 * kernel. U+0027 is the ASCII apostrophe, so the fold never rewrites an
 * ASCII byte: a label that is already ASCII keys exactly as it did before
 * the fold existed.
 *
 * The asymmetry that follows, stated because it is not obvious and because
 * a consumer that cannot live with it needs to know to reach for
 * {@link foldQuoteVariantsByClass}: EVERY quote class lands here, the
 * double-width ones included. So `«war»` and `'war'` are one identity while
 * `"war"` is another - the ASCII double quote is the one quote form this
 * fold cannot reach, because reaching it would mean rewriting an ASCII byte.
 * See {@link foldQuoteVariants} for why the kernel keeps it that way.
 */
export const QUOTE_VARIANT_FOLD_TARGET = "'";

/**
 * The target the class-aware fold uses for double-width quote marks. Also
 * ASCII, so that fold rewrites no ASCII byte either.
 */
export const QUOTE_VARIANT_FOLD_TARGET_DOUBLE = '"';

/**
 * The quote variants whose width is UNAMBIGUOUSLY double.
 *
 * Enumerated rather than derived because Unicode publishes no property for
 * quote width - `\p{Pi}`/`\p{Pf}` say a mark opens or closes a quotation,
 * never whether it stands for one quote or two. The list is therefore
 * confined to the marks whose width no reading disputes; every other member
 * of the class, including the editorial half-brackets U+2E02…U+2E21 whose
 * width Unicode does not state, keeps {@link QUOTE_VARIANT_FOLD_TARGET}.
 *
 * That default is what makes the enumeration safe to age: a code point
 * added to `\p{Pi}`/`\p{Pf}` in a future Unicode version behaves exactly as
 * it does today rather than acquiring a new, wrong classification. The
 * footprint is asserted over the whole code point space in
 * `tests/core/brain/topic-key-quote-classes.test.ts`.
 */
const DOUBLE_WIDTH_QUOTE_VARIANTS: ReadonlySet<string> = new Set([
  "«", // « LEFT-POINTING DOUBLE ANGLE QUOTATION MARK
  "»", // » RIGHT-POINTING DOUBLE ANGLE QUOTATION MARK
  "“", // “ LEFT DOUBLE QUOTATION MARK
  "”", // ” RIGHT DOUBLE QUOTATION MARK
  "‟", // ‟ DOUBLE HIGH-REVERSED-9 QUOTATION MARK
]);

/**
 * U+02BC MODIFIER LETTER APOSTROPHE. It is a LETTER by general category
 * (`\p{Lm}`), so it is outside the punctuation classes below and needs
 * its own entry - and it is an apostrophe by function, which is why an
 * editor or a paste can substitute it for U+0027 in a label. Built from
 * its code point so the OpenClaw bundle, which inlines string constants,
 * carries no literal letter beyond ASCII (quote punctuation stays allowed).
 */
const MODIFIER_LETTER_APOSTROPHE = String.fromCodePoint(0x02bc);

/**
 * Every typographic quote variant, DERIVED from Unicode general
 * categories rather than enumerated by hand: initial quote punctuation
 * (`\p{Pi}`), final quote punctuation (`\p{Pf}`), and the modifier-letter
 * apostrophe. The engine resolves the membership, so the rule tracks the
 * Unicode tables it names instead of a list that ages.
 *
 * The exact footprint is asserted exhaustively over the whole code point
 * space in `tests/core/brain/entities/quote-variant-fold.test.ts`, so a
 * widened class cannot land unmeasured.
 */
const QUOTE_VARIANT_RE = new RegExp(`[\\p{Pi}\\p{Pf}${MODIFIER_LETTER_APOSTROPHE}]`, "gu");

/**
 * Fold every typographic quote variant onto {@link QUOTE_VARIANT_FOLD_TARGET}.
 *
 * No Unicode normal form does this: NFC, NFD, NFKC and NFKD all leave
 * U+2019 exactly where it is, so `Taylor's` and `Taylor’s` were two
 * canonical entities in one registry, differing only in which key a text
 * editor happened to insert. Identity is the one place that distinction
 * carries no information, so this is where it is discarded - the same
 * kind of deliberate loss as lowercasing and whitespace collapse.
 *
 * ## Why the single target stays, asymmetry and all
 *
 * Sending double-width marks to `"` instead (what
 * {@link foldQuoteVariantsByClass} does) would be the more faithful fold,
 * and it is NOT applied here, because this function's output is persisted:
 * `truth/store.ts` writes `normalizeEntityName(entity)` and `(aspect)` into
 * an append-only claim log. Re-targeting would leave every claim already
 * written under the old key and every new claim under the new one, splitting
 * a history in a log that by construction cannot be rewritten. It would also
 * mint NEW duplicate refusals in the registry between ASCII-double and
 * typographic-double labels that coexist on disk today - the same upgrade
 * pain the fold's own introduction caused, for a second time.
 *
 * A consumer whose keys are ephemeral pays none of that and can afford the
 * faithful fold; `dream-plan.ts`'s `topicKey` is the one such consumer today.
 * Both folds live here so quote knowledge keeps a single home.
 */
export function foldQuoteVariants(raw: string): string {
  return raw.replace(QUOTE_VARIANT_RE, QUOTE_VARIANT_FOLD_TARGET);
}

/**
 * Fold every typographic quote variant onto the ASCII mark of its own
 * WIDTH: double-width marks to `"`, everything else in the class to `'`.
 *
 * The same population as {@link foldQuoteVariants} - this is a re-targeting,
 * never a widening - and the same "rewrites no ASCII byte" guarantee, now
 * held for both ASCII quote forms rather than one. What it buys: `“strict”`
 * keys with `"strict"` rather than with `'strict'`, so two labels that use
 * different quote MARKS stay two subjects while two spellings of the same
 * mark become one.
 *
 * For a caller whose keys are computed per run and never written down. A
 * caller whose keys are persisted must use {@link normalizeEntityName}; see
 * its fold for what re-targeting a stored key would cost.
 */
export function foldQuoteVariantsByClass(raw: string): string {
  return raw.replace(QUOTE_VARIANT_RE, (mark) =>
    DOUBLE_WIDTH_QUOTE_VARIANTS.has(mark)
      ? QUOTE_VARIANT_FOLD_TARGET_DOUBLE
      : QUOTE_VARIANT_FOLD_TARGET,
  );
}

/**
 * The kernel's shape pass, WITHOUT the quote fold: NFC, trim, collapse
 * whitespace runs, lowercase. Separated from {@link normalizeEntityName}
 * so {@link differsOnlyByQuoteVariant} can name the difference the fold
 * makes rather than re-deriving it from a second copy of these steps -
 * and exported so a caller that pairs it with
 * {@link foldQuoteVariantsByClass} (`dream-plan.ts`'s `topicKey`) shares
 * these steps rather than copying them.
 */
export function normalizeEntityShape(raw: string): string {
  return raw.normalize("NFC").trim().replace(WHITESPACE_RUN_RE, " ").toLowerCase();
}

/**
 * The key one topic owns in the consolidation pass.
 *
 * The read path canonicalises an entity reference before it compares it
 * (`search/entity-alias.ts` folds query entities through
 * `normalizeEntityName`); the consolidation path compared raw bytes, so two
 * signals whose topics differed only by Unicode normal form, letter case, an
 * internal whitespace run, or a curly-versus-straight quote were consolidated
 * as unrelated subjects. The shape pass is the identity kernel's own -
 * `normalizeEntityShape` is NFC, trim, whitespace collapse, lowercase, every
 * step structural, so the rule behaves identically for a script with no case
 * distinction and for one that has it.
 *
 * The quote step is the kernel's OTHER fold, and deliberately so. The kernel
 * sends every quote class to the ASCII single quote, which merges a
 * typographic DOUBLE quote with an apostrophe: `prefer-“single”-quotes` and
 * `prefer-'single'-quotes` became one key, contended, and the pass then
 * planned nothing for either - two live rules inert and an inbox that only
 * grows. A topic key is computed per run and written nowhere, so it can
 * afford the faithful fold that a persisted identity key cannot; see
 * `foldQuoteVariantsByClass` and the note on `foldQuoteVariants` for what
 * re-targeting a stored key would cost.
 *
 * A key is an index, never a label. Everything an operator reads back keeps
 * the raw spelling a signal actually used - see `preferredTopicDisplay` in
 * `dream-plan-topics.ts`.
 *
 * NOT every raw topic comparison in the Brain goes through this function, and
 * the ones that do not are named rather than left implied: `query.ts`'s
 * preference lookup and `intent-review.ts`'s pre-dream clustering both
 * compare raw bytes, so the review can cluster signals differently from the
 * plan that acts on them. Folding those is a behaviour change to the read
 * path and to a report shape, which is a separate unit; what this release
 * adds is a doctor check (`topic-key-collision` in
 * `doctor/preference-hygiene.ts`) so the contention warning's remedy - find
 * the near-duplicate pair and give the key one owner - has a tool behind it.
 */
export function topicKey(rawTopic: string): string {
  return foldQuoteVariantsByClass(normalizeEntityShape(rawTopic));
}
