/**
 * Test input built from Unicode properties, never from words of a
 * language.
 *
 * The project's tests use two kinds of literal text: English, and French
 * where a test needs text that is not English (accented letters, bytes
 * beyond ASCII, a capital beyond ASCII). A test that needs a property
 * French does not have (a letter outside the Latin script, a caseless
 * letter, a combining mark that survives composition, a letter of several
 * code units, a right-to-left letter, a sentence end beyond ASCII, a
 * script written without word spaces) builds its input here: each sample
 * is the first code points, counted upward from a code point, that match a
 * property expression. The samples carry no meaning; a test that needs
 * them computes its expectations from them.
 *
 * Every sample depends only on the Unicode data of the runtime, and is
 * taken from the low, long-assigned part of the code space, so it does not
 * move between runtime versions.
 */

/** A letter outside the Latin script and the scripts every script shares. */
export const OUTSIDE_LATIN_LETTER =
  /(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])\p{L}/u;

/** A code point that is assigned and not a surrogate, a private-use or a noncharacter. */
const USABLE = /[^\p{Cs}\p{Co}\p{Cn}\p{Noncharacter_Code_Point}]/u;

const cache = new Map<string, string[]>();

/**
 * The first `count` code points at or above `from` for which `accept`
 * holds, as strings of one code point each. Throws when the code space
 * holds fewer.
 */
export function codePointsWhere(
  accept: (ch: string) => boolean,
  count: number,
  from = 0x80,
  key?: string,
): string[] {
  const cacheKey = key === undefined ? undefined : `${key}@${from.toString(16)}#${count}`;
  const cached = cacheKey === undefined ? undefined : cache.get(cacheKey);
  if (cached !== undefined) return [...cached];
  const out: string[] = [];
  for (let cp = from; cp <= 0x10ffff && out.length < count; cp++) {
    const ch = String.fromCodePoint(cp);
    if (USABLE.test(ch) && accept(ch)) out.push(ch);
  }
  if (out.length < count) {
    throw new Error(`only ${out.length} code points from U+${from.toString(16)} match`);
  }
  if (cacheKey !== undefined) cache.set(cacheKey, out);
  return [...out];
}

/** The first `count` code points at or above `from` that match `pattern` (a one-character property expression). */
export function codePointsMatching(pattern: RegExp, count: number, from = 0x80): string[] {
  const one = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace("g", ""));
  return codePointsWhere((ch) => one.test(ch), count, from, `${pattern.source}/${pattern.flags}`);
}

/** NFC leaves the code point as it is. */
const nfcStable = (ch: string): boolean => ch.normalize("NFC") === ch;

/**
 * `count` letters outside the Latin script that NFC keeps as they are,
 * starting at `from`. Some are cased, some caseless, as the code space
 * orders them; use {@link casedLettersOutsideLatin} or
 * {@link caselessLetters} when the case matters.
 */
export function lettersOutsideLatin(count: number, from = 0x80): string[] {
  return codePointsWhere(
    (ch) => OUTSIDE_LATIN_LETTER.test(ch) && nfcStable(ch),
    count,
    from,
    "outside-latin",
  );
}

/** A cased letter outside the Latin script: its upper- and lowercase forms are one code point each and map to each other. */
export interface CasedPair {
  readonly upper: string;
  readonly lower: string;
}

/**
 * `count` cased letters outside the Latin script, each as an upper- and
 * lowercase pair that maps both ways, one code point each, with no
 * decomposition (stable under NFD and NFKC).
 */
export function casedLettersOutsideLatin(count: number, from = 0x80): CasedPair[] {
  return codePointsWhere(
    (ch) => {
      if (!/\p{Lu}/u.test(ch) || !OUTSIDE_LATIN_LETTER.test(ch)) return false;
      const lower = ch.toLowerCase();
      return (
        [...lower].length === 1 &&
        lower !== ch &&
        lower.toUpperCase() === ch &&
        ch.normalize("NFD") === ch &&
        lower.normalize("NFD") === lower &&
        ch.normalize("NFKC") === ch &&
        lower.normalize("NFKC") === lower
      );
    },
    count,
    from,
    "cased-outside-latin",
  ).map((upper) => ({ upper, lower: upper.toLowerCase() }));
}

/**
 * `count` caseless letters outside the Latin script (General Category
 * Other_Letter), stable under NFC and NFKC, that are not ideographs.
 */
export function caselessLetters(count: number, from = 0x80): string[] {
  return codePointsWhere(
    (ch) =>
      /\p{Lo}/u.test(ch) &&
      OUTSIDE_LATIN_LETTER.test(ch) &&
      !/\p{Ideographic}/u.test(ch) &&
      nfcStable(ch) &&
      ch.normalize("NFKC") === ch,
    count,
    from,
    "caseless",
  );
}

/** `count` ideographs (Unicode property Ideographic, letters only): a script written without word spaces. */
export function ideographs(count: number, from = 0x80): string[] {
  return codePointsWhere(
    (ch) =>
      /\p{Ideographic}/u.test(ch) &&
      OUTSIDE_LATIN_LETTER.test(ch) &&
      nfcStable(ch) &&
      ch.normalize("NFKC") === ch,
    count,
    from,
    "ideographs",
  );
}

/**
 * Words of letters outside the Latin script: `words` distinct words of
 * `length` letters each, taken in turn from one run of letters. `kind`
 * picks the letters: `"lower"` (the lowercase forms of cased letters),
 * `"upper"`, `"caseless"` or `"ideograph"`.
 */
export function wordsOutsideLatin(
  words: number,
  length: number,
  kind: "lower" | "upper" | "caseless" | "ideograph" = "lower",
  from = 0x80,
): string[] {
  const n = words * length;
  const letters =
    kind === "caseless"
      ? caselessLetters(n, from)
      : kind === "ideograph"
        ? ideographs(n, from)
        : casedLettersOutsideLatin(n, from).map((p) => (kind === "upper" ? p.upper : p.lower));
  return Array.from({ length: words }, (_, i) =>
    letters.slice(i * length, (i + 1) * length).join(""),
  );
}

/** `word` with its first letter in uppercase and the rest as given. */
export const capitalised = (word: string): string => {
  const [first = "", ...rest] = [...word];
  return first.toUpperCase() + rest.join("");
};

/**
 * A cased letter outside the Latin script that NFD writes as a base letter
 * and a combining mark, and NFC composes back: `composed` is one code
 * point, `decomposed` two or more.
 */
export function composedLetterOutsideLatin(
  index = 0,
  from = 0x80,
): {
  readonly composed: string;
  readonly decomposed: string;
} {
  const composed = codePointsWhere(
    (ch) =>
      /\p{Ll}/u.test(ch) &&
      OUTSIDE_LATIN_LETTER.test(ch) &&
      nfcStable(ch) &&
      [...ch.normalize("NFD")].length >= 2 &&
      /\p{M}/u.test(ch.normalize("NFD")),
    index + 1,
    from,
    "composed",
  )[index]!;
  return { composed, decomposed: composed.normalize("NFD") };
}

/**
 * The combining marks (General Category Mn, not the marks every script
 * shares) nearest to `base` in the code space, nearest first: the marks of
 * the base letter's own block.
 */
function marksNear(base: string): string[] {
  const at = base.codePointAt(0)!;
  const near: string[] = [];
  for (let cp = Math.max(0x300, at - 0x80); cp <= at + 0x80; cp++) {
    const ch = String.fromCodePoint(cp);
    if (/\p{Mn}/u.test(ch) && !/\p{Script=Inherited}/u.test(ch)) near.push(ch);
  }
  return near.toSorted(
    (a, b) => Math.abs(a.codePointAt(0)! - at) - Math.abs(b.codePointAt(0)! - at),
  );
}

/**
 * A caseless letter outside the Latin script followed by a combining mark
 * of its own block (General Category Mn) that no precomposed letter
 * absorbs: NFC and NFKC keep the two code points, and they form one
 * grapheme.
 */
export function letterWithLastingMark(from = 0x80): {
  readonly base: string;
  readonly mark: string;
  readonly text: string;
} {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const base of caselessLetters(400, from)) {
    for (const mark of marksNear(base)) {
      const text = base + mark;
      if (text.normalize("NFC") !== text || text.normalize("NFKC") !== text) continue;
      if ([...segmenter.segment(text)].length !== 1) continue;
      return { base, mark, text };
    }
  }
  throw new Error("no letter with a lasting mark found");
}

/** `count` letters of more than one UTF-16 code unit (above U+FFFF) outside the Latin script. */
export function astralLetters(count: number): string[] {
  return codePointsWhere(
    (ch) => OUTSIDE_LATIN_LETTER.test(ch) && nfcStable(ch) && ch.normalize("NFKC") === ch,
    count,
    0x10000,
    "astral",
  );
}

/**
 * One grapheme of `codePoints` code points: a caseless letter followed by
 * combining marks of its own block that NFC and NFKC keep, one grapheme
 * by `Intl.Segmenter`.
 */
export function graphemeOfCodePoints(codePoints: number, from = 0x80): string {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const { base, mark } = letterWithLastingMark(from);
  const out = [base, mark];
  for (const next of marksNear(base)) {
    if (out.length >= codePoints) break;
    if (out.includes(next)) continue;
    const candidate = out.join("") + next;
    if (candidate.normalize("NFC") !== candidate || candidate.normalize("NFKC") !== candidate)
      continue;
    if ([...segmenter.segment(candidate)].length !== 1) continue;
    out.push(next);
  }
  if (out.length !== codePoints)
    throw new Error(`built ${out.length} of ${codePoints} code points`);
  return out.join("");
}

/** `count` sentence ends beyond ASCII (Unicode property Sentence_Terminal). */
export function sentenceTerminalsBeyondAscii(count: number, from = 0x80): string[] {
  return codePointsMatching(/\p{Sentence_Terminal}/u, count, from);
}

/**
 * `count` letters of the right-to-left part of the code space: the range
 * U+0590 to U+08FF, which Unicode's bidirectional data classes as
 * right-to-left by default.
 */
export function rightToLeftLetters(count: number): string[] {
  const letters = codePointsWhere(
    (ch) => OUTSIDE_LATIN_LETTER.test(ch) && nfcStable(ch) && ch.normalize("NFKC") === ch,
    count,
    0x5d0,
    "rtl",
  );
  if (letters.some((ch) => ch.codePointAt(0)! > 0x8ff)) {
    throw new Error("the right-to-left range holds fewer letters than asked");
  }
  return letters;
}

/** Each code point of `text` as `U+XXXX`, for messages and titles. */
export const codePointsOf = (text: string): string =>
  [...text]
    .map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`)
    .join(" ");
