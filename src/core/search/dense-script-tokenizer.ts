/**
 * Extra full-text tokens for text in scripts written without word spaces
 * (and one caseless script that writes them), so a query can match a word
 * inside a run that has no spaces. A run of ideographs goes to an optional
 * dictionary segmenter, a run of the two syllabaries to another, and every
 * run also gets overlapping pairs (single letters for the caseless spaced
 * script) as a fallback when the segmenter is absent.
 *
 * The scripts are told apart by their Unicode script values below and the
 * segmenters are made for particular languages: no Unicode property covers
 * what they do, so this module stays as it is until the owner decides (the
 * language law in `CLAUDE.md`).
 */

const HAN_RE = /\p{Script=Han}/u;
const HIRAGANA_RE = /\p{Script=Hiragana}/u;
const KATAKANA_RE = /\p{Script=Katakana}/u;
const HANGUL_RE = /\p{Script=Hangul}/u;
const LATINISH_RE = /[\p{L}\p{N}_-]/u;

let jiebaCut: ((text: string) => string[]) | null | undefined;
let tinySegment: ((text: string) => string[]) | null | undefined;

export function containsDenseScript(text: string): boolean {
  for (const char of text) {
    if (isDense(char)) return true;
  }
  return false;
}

export function tokenizeDenseScriptText(text: string): string[] {
  const primaryTokens: string[] = [];
  const fallbackTokens: string[] = [];
  let index = 0;
  while (index < text.length) {
    const char = charAt(text, index);
    const kind = denseKind(char);
    if (kind !== null) {
      const start = index;
      index += char.length;
      while (index < text.length) {
        const next = charAt(text, index);
        if (denseKind(next) !== kind) break;
        index += next.length;
      }
      const segmented = segmentDenseRun(text.slice(start, index), kind);
      primaryTokens.push(...segmented.primary);
      fallbackTokens.push(...segmented.fallback);
      continue;
    }

    if (LATINISH_RE.test(char) && !isDense(char)) {
      const start = index;
      index += char.length;
      while (index < text.length) {
        const next = charAt(text, index);
        if (!LATINISH_RE.test(next) || isDense(next)) break;
        index += next.length;
      }
      const token = text.slice(start, index).trim();
      if (token.length > 0) primaryTokens.push(token);
      continue;
    }

    index += char.length;
  }
  return unique([...primaryTokens, ...fallbackTokens]);
}

export function expandTextForDenseScriptFts(text: string): string {
  if (!containsDenseScript(text)) return text;
  const tokens = tokenizeDenseScriptText(text);
  if (tokens.length === 0) return text;
  return `${text}\n${tokens.join(" ")}`;
}

function segmentDenseRun(run: string, kind: DenseKind): DenseSegmentedRun {
  if (kind === "han") {
    const cut = loadJiebaCut();
    if (cut) return withFallbackTokens(run, cut(run), 2);
  }
  if (kind === "kana") {
    const segment = loadTinySegmenter();
    if (segment) return withFallbackTokens(run, segment(run), 2);
  }
  const fallback = fallbackDenseTokens(run, kind === "hangul" ? 1 : 2);
  return { primary: fallback.primary, fallback: fallback.fallback };
}

function withFallbackTokens(
  run: string,
  segmented: ReadonlyArray<string>,
  ngramSize: number,
): DenseSegmentedRun {
  const clean = segmented.map((token) => token.trim()).filter((token) => token.length > 0);
  const fallback = fallbackDenseTokens(run, ngramSize);
  return {
    primary: unique([...clean, ...fallback.primary]),
    fallback: fallback.fallback,
  };
}

function fallbackDenseTokens(run: string, ngramSize: number): DenseSegmentedRun {
  const chars = Array.from(run).filter((char) => isDense(char));
  const primary: string[] = [];
  if (ngramSize > 1 && chars.length >= ngramSize) {
    for (let index = 0; index <= chars.length - ngramSize; index++) {
      primary.push(chars.slice(index, index + ngramSize).join(""));
    }
  }
  if (primary.length === 0) primary.push(...chars);
  return { primary: unique(primary), fallback: unique(chars) };
}

function loadJiebaCut(): ((text: string) => string[]) | null {
  if (jiebaCut !== undefined) return jiebaCut;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("@node-rs/jieba") as {
      cut?: (text: string) => string[];
      default?: { cut?: (text: string) => string[] };
    };
    jiebaCut = mod.cut ?? mod.default?.cut ?? null;
  } catch {
    jiebaCut = null;
  }
  return jiebaCut;
}

function loadTinySegmenter(): ((text: string) => string[]) | null {
  if (tinySegment !== undefined) return tinySegment;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("tiny-segmenter") as {
      new (): { segment(text: string): string[] };
      default?: new () => { segment(text: string): string[] };
    };
    const Segmenter = mod.default ?? mod;
    const segmenter = new Segmenter();
    tinySegment = (text: string) => segmenter.segment(text);
  } catch {
    tinySegment = null;
  }
  return tinySegment;
}

type DenseKind = "han" | "kana" | "hangul";

interface DenseSegmentedRun {
  readonly primary: ReadonlyArray<string>;
  readonly fallback: ReadonlyArray<string>;
}

function denseKind(char: string): DenseKind | null {
  if (HAN_RE.test(char)) return "han";
  if (HIRAGANA_RE.test(char) || KATAKANA_RE.test(char)) return "kana";
  if (HANGUL_RE.test(char)) return "hangul";
  return null;
}

function isDense(char: string): boolean {
  return denseKind(char) !== null;
}

function charAt(text: string, index: number): string {
  const codePoint = text.codePointAt(index);
  return codePoint === undefined ? "" : String.fromCodePoint(codePoint);
}

function unique(tokens: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}
