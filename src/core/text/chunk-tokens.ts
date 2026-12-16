/**
 * Token counting for the chunker's budgets: one deterministic, dependency-free
 * rule shared with the table-note renderer, so a table group fits one chunk
 * without either module re-deriving the rule.
 */

/**
 * A character of one of the listed scripts, plus the ideographic
 * punctuation block (U+3000-303F) and halfwidth/fullwidth forms
 * (U+FF00-FFEF). Sticky, so it tests the code point AT `lastIndex`
 * without allocating. Every other script, cased or caseless, written
 * left to right or right to left, is deliberately absent: those keep the
 * word count. No Unicode property a regular expression can read says
 * which scripts a tokenizer reads per character, so the scripts are
 * listed.
 */
const UNSPACED_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\u3000-\u303f\uff00-\uffef]/uy;

/** A combining mark (a vowel sign, a voicing mark, ...). */
const MARK_RE = /\p{M}/uy;

/** Every code point `UNSPACED_RE` matches is at or above U+0E00. */
const FIRST_UNSPACED_CODE_POINT = 0x0e00;

/**
 * A whitespace-free run shorter than this many code units keeps the plain
 * word count: ordinary prose words, however long, stay one estimated
 * token, and the space-separated corpus hashes exactly as before. The
 * threshold sits above any real word with its punctuation attached, where
 * a run stops looking like prose and starts looking like a URL, a path or
 * a hash - the shapes that hide hundreds of real tokens behind a
 * one-"word" estimate.
 */
const DENSE_RUN_MIN_CHARS = 16;

/**
 * Code units charged per token inside a whitespace-free run of at least
 * {@link DENSE_RUN_MIN_CHARS}. Subword tokenizers break such text into
 * small fragments - about one token per two to four characters - so
 * counting a 3,700-character URL as one "word" under-reported reality by
 * three orders of magnitude and let a single chunk thousands of tokens
 * past the model's input window through the budget (issue #272). Three is
 * the conservative end of that range, chosen in the spirit of the
 * unspaced scripts' one token per character: over-charging only splits a
 * chunk earlier, while under-charging silently breaks the window.
 */
const DENSE_CHARS_PER_TOKEN = 3;

function matchesAt(re: RegExp, text: string, i: number): boolean {
  re.lastIndex = i;
  return re.test(text);
}

/**
 * End (exclusive) of the whitespace-free run of code points below
 * {@link FIRST_UNSPACED_CODE_POINT} that starts at `from`: the run stops
 * at whitespace or at the first character of an unspaced script - exactly
 * the places the word walk stops, so the measured run is the same span
 * the chunker's earlier word walk counted as one "word". The spaced scripts below U+0E00
 * take part, as they took part in the word they extended.
 */
function wordRunEnd(text: string, from: number): number {
  let end = from;
  while (end < text.length) {
    const c = text.charCodeAt(end);
    if (c >= FIRST_UNSPACED_CODE_POINT) break;
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) break;
    end++;
  }
  return end;
}

/**
 * Walk `text`'s tokens: a run of non-whitespace is one token, except that
 * each unspaced-script character is a token of its own (a combining mark
 * after one stays part of it), and a whitespace-free run of at least
 * {@link DENSE_RUN_MIN_CHARS} code units is charged one token per
 * {@link DENSE_CHARS_PER_TOKEN} code units, with a token start every few
 * characters so a cut can fall inside the run. Pushes each token's start
 * offset onto `starts` when given; returns the count.
 *
 * Whitespace is exactly space, tab, LF and CR, as it always was: text
 * with no unspaced-script character and no long unbroken run counts
 * exactly as before.
 */
function walkTokens(text: string, starts: number[] | null): number {
  let count = 0;
  let inWord = false;
  let afterUnspaced = false;
  for (let i = 0; i < text.length;) {
    const c = text.charCodeAt(i);
    if (c < FIRST_UNSPACED_CODE_POINT) {
      const isSpace = c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
      if (isSpace) {
        inWord = false;
        afterUnspaced = false;
        i++;
        continue;
      }
      if (afterUnspaced && c >= 0x0300 && matchesAt(MARK_RE, text, i)) {
        i++;
        continue;
      }
      if (!inWord) {
        const runEnd = wordRunEnd(text, i);
        if (runEnd - i >= DENSE_RUN_MIN_CHARS) {
          const runLen = runEnd - i;
          count += Math.ceil(runLen / DENSE_CHARS_PER_TOKEN);
          if (starts) {
            for (let p = i; p < runEnd; p += DENSE_CHARS_PER_TOKEN) starts.push(p);
          }
          i = runEnd;
          // The run stopped on whitespace or an unspaced-script
          // character; both start a fresh token, so the word state resets.
          inWord = false;
          afterUnspaced = false;
          continue;
        }
        count++;
        starts?.push(i);
        inWord = true;
      }
      afterUnspaced = false;
      i++;
      continue;
    }
    const cp = text.codePointAt(i)!;
    const width = cp > 0xffff ? 2 : 1;
    if (afterUnspaced && matchesAt(MARK_RE, text, i)) {
      // Stays with the character it modifies.
    } else if (matchesAt(UNSPACED_RE, text, i)) {
      count++;
      starts?.push(i);
      inWord = false;
      afterUnspaced = true;
    } else {
      if (!inWord) {
        count++;
        starts?.push(i);
        inWord = true;
      }
      afterUnspaced = false;
    }
    i += width;
  }
  return count;
}

/** UTF-16 offset of every token start in `text`, in order. */
export function chunkTokenStarts(text: string): number[] {
  const starts: number[] = [];
  walkTokens(text, starts);
  return starts;
}

/**
 * The chunker's token count of `text`, the same count every budget of
 * `search/chunker.ts` is measured with: a change here changes every chunk
 * and needs a `CHUNKER_VERSION` bump there. Exported so a renderer can
 * size a block to fit one chunk without re-deriving the rules.
 */
export function countChunkTokens(text: string): number {
  if (text.length === 0) return 0;
  return walkTokens(text, null);
}
