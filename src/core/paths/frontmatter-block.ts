/**
 * The leading-frontmatter-block matcher and the key grammar it shares
 * with the parser (cut-remaining-cycles group 2). Pure text facts with
 * no vault read, living in this declared kernel directory so the
 * host-memory facts may import them; `core/vault.ts` imports them
 * downward and keeps its exports.
 */

/**
 * A leading frontmatter block, its body captured. The opening fence takes
 * horizontal whitespace only before its line end: with `\s*` there, a run
 * of blank lines after an unclosed `---` was re-scanned to the end of the
 * text once per blank line, quadratic in its length. Blank lines after the
 * fence still open the block; they are the first lines of its body.
 */
const FRONTMATTER_RE = /^---[^\S\n]*\n([\s\S]*?)\n---\s*\n?/;
/**
 * An EMPTY frontmatter block, the shape {@link formatFrontmatter} writes
 * for an empty map (`---\n---\n\n<body>`). {@link FRONTMATTER_RE} cannot
 * read that back - its lazy body needs at least one line between the
 * fences - so an empty block used to hide its body, gain a second empty
 * pair on the next append, and be refused as lossy on the one after. The
 * opener and the closer are two consecutive fence lines (horizontal
 * whitespace allowed on either, and a carriage return counts as
 * horizontal, as in {@link FRONTMATTER_RE}); what follows the closer must
 * be the end of the text or a blank line. Anything else that merely looks
 * like a pair (`---` then `---x: 1`, or a `visibility:` line right after
 * the pair with no blank line between) keeps the reading
 * {@link FRONTMATTER_RE} has always given it. Like the main pattern, the
 * opener takes horizontal whitespace only, so a long run of blank or
 * space lines after an unclosed `---` fails in linear time.
 */
const EMPTY_FRONTMATTER_RE = /^---[^\S\n]*\n---[^\S\n]*(?:\n|$)(?=$|[^\S\n]*(?:\n|$))/;

/**
 * Does an old-style frontmatter block hold a line the parser reads as a
 * key? Decided with the parser's own key-line grammar
 * ({@link KEY_VALUE_RE}) on each trimmed line, one linear pass - not a
 * substring search, which would answer yes for a sentence that merely
 * contains a colon. Any key counts, never a list of chosen keys: many
 * readers act on a page's metadata (visibility, provenance, owner,
 * review state, trust markers, status), and a list of them could not
 * stay complete.
 */
function blockHoldsKeyLine(block: string): boolean {
  for (const line of block.split("\n")) {
    if (KEY_VALUE_RE.test(line.trim())) return true;
  }
  return false;
}

/**
 * The leading frontmatter block of `text`, or `null` when there is none.
 * `block` is the text between the fences (`""` for an empty block) and
 * `length` is the number of UTF-16 code units of the whole leading block,
 * so `text.slice(length)` is everything after the block. Every reader of
 * the block goes through here; the empty-block rule lives only in this
 * one place.
 *
 * ## The ambiguity rule: an ambiguous page keeps its earlier reading
 *
 * A page whose text after an empty fence pair holds key lines before a
 * later fence - typically imported Markdown whose template wrapped a
 * YAML document that already carried its own `---` - matches BOTH
 * patterns: the empty rule reads `{}` and the pre-401 pattern reads the
 * keys out of the run between the first fence and the next one. When
 * the old block holds ANY line the parser reads as a key, the OLD match
 * wins here, block and length exactly as {@link FRONTMATTER_RE} gave
 * them: an ambiguous page whose old reading yields any metadata keeps
 * that reading, so nothing a filter reads (visibility, provenance, an
 * owner, a review state, a trust marker, a status) can be lost by
 * turning it into `{}`, and such a page keeps today's refusal on write.
 * Only a run with no key line at all (`---\n---\n\nTitle\n---\ntext`, a
 * setext heading; plain prose; a heading and text) is an empty block,
 * the only reading that reads the body back. The rule costs one extra
 * regex pass on the rare shape where the empty rule matched at all.
 */
export function matchFrontmatterBlock(text: string): { block: string; length: number } | null {
  const empty = EMPTY_FRONTMATTER_RE.exec(text);
  if (empty !== null) {
    const legacy = FRONTMATTER_RE.exec(text);
    if (legacy !== null && blockHoldsKeyLine(legacy[1]!)) {
      return { block: legacy[1]!, length: legacy[0].length };
    }
    return { block: "", length: empty[0].length };
  }
  const match = FRONTMATTER_RE.exec(text);
  if (match === null) return null;
  return { block: match[1]!, length: match[0].length };
}

/**
 * Where the text below the leading block of `text` begins, 0 without a block.
 * The matcher also takes in the indentation of the first line that holds
 * something; it belongs to the text, where it makes a line code.
 */
export function noteTextStart(text: string): number {
  const length = matchFrontmatterBlock(text)?.length ?? 0;
  const lineStart = text.lastIndexOf("\n", length - 1) + 1;
  return length > 0 && text.slice(lineStart, length).trim() === "" ? lineStart : length;
}

/**
 * The key grammar, written once and used by BOTH directions.
 *
 * The scanner has only ever recognised this shape, so it is also the
 * only shape the emitter may write: a key outside it is a key the
 * emitter would put on disk and the parser would then drop or, worse,
 * read as something else. Deriving `KEY_VALUE_RE` from the same source
 * is what makes "round-trips" a fact rather than a claim two regexes
 * happen to agree on.
 */
const FRONTMATTER_KEY_PATTERN = "[a-zA-Z_][a-zA-Z0-9_-]*";
export const FRONTMATTER_KEY_RE = new RegExp(`^${FRONTMATTER_KEY_PATTERN}$`);
/**
 * A key line: the key, and its value without the spaces around it. The value
 * is taken to its last character that is no space, and the spaces before it
 * are never given back, so a long run of them is read once and not again from
 * each of its places.
 */
export const KEY_VALUE_RE = new RegExp(
  `^(${FRONTMATTER_KEY_PATTERN})\\s*:\\s*(?!\\s)((?:\\S|\\S.*\\S)?)\\s*$`,
);
