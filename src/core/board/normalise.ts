/**
 * The normalised title of a card (change task-board, WP8; design D6.4.1,
 * D7.1, D7.2): the one comparison form behind the retry identity, the
 * equivalence of a capture, the echo of a closed card and the join of a
 * dream candidate.
 *
 * In this order: NFC; case folded; every run of whitespace one space;
 * punctuation and whitespace trimmed at both ends. Case folding is the
 * locale-independent Unicode mapping to upper case and back to lower case,
 * so a sharp s folds to `ss` and a ligature to its letters, in every cased
 * script alike. There are no word lists and no rule of one language: a
 * filler, an article or a prefix stays a word of the title, and a title in
 * a script without case keeps every letter and mark. Symbols (a currency
 * sign, an emoji) are not punctuation and stay. Comparison only: no stored
 * title is ever rewritten through this function.
 */

/** A run of whitespace, any script's. */
const WHITESPACE_RUN_RE = /\s+/gu;

/** Punctuation and whitespace at the start or the end. */
const EDGE_RE = /^[\p{P}\s]+|[\p{P}\s]+$/gu;

/** The comparison form of the title `text` (see the module docblock). */
export function normaliseTitle(text: string): string {
  const folded = text.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC");
  return folded.replace(WHITESPACE_RUN_RE, " ").replace(EDGE_RE, "");
}

/** Word segmentation by the Unicode rules, as the quote rule uses it (dictionary-based for scripts written without spaces). */
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * The words of the title `text`: the word segments of its normalised form
 * ({@link normaliseTitle}) that the runtime's segmenter marks word-like,
 * each once, in order. Punctuation and spaces are no words; a number is
 * one; a script written without spaces is cut by the segmenter's
 * dictionary. There is no word list: the same rule in every language. A
 * title whose normalised form is empty has no word.
 */
export function titleWords(text: string): ReadonlySet<string> {
  const words = new Set<string>();
  for (const segment of WORD_SEGMENTER.segment(normaliseTitle(text))) {
    if (segment.isWordLike === true) words.add(segment.segment);
  }
  return words;
}
