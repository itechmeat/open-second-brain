/**
 * The query-embed gateway (honest-query-embed-and-safe-upgrades).
 *
 * Every paid query embed answers the same question before it spends: what
 * text goes on the wire. This module answers it once, so the search lane
 * and the semantic belief order cannot disagree about it.
 *
 * A long query is embedded by its question. An agent puts its
 * instructions in front of what it asks, and embedded whole they decide
 * which notes are near. So a query of {@link LONG_QUERY_CHARS} characters
 * or more, or one that exceeds the model's window, is embedded by its last
 * question, else by its last sentence of two words, else by its last
 * {@link LONG_QUERY_CHARS} characters. Every other query is sent as it is.
 *
 * The fit then cuts the text to the effective input window
 * (`effectiveInputWindowTokens` in `presets.ts`), charging the prefix the
 * backend actually sends against it, and keeps the END: what is asked
 * stands there. The cut uses the CEILING estimate, the bound that cannot
 * under-count, so it never sends more than the window. Spend disclosure
 * keeps the shared floor-side `estimateTokens`, so a query receipt stays
 * comparable with every other spend surface. The ceiling over-cuts
 * non-ASCII text; that is the safe direction, and there is no real
 * tokenizer here on purpose (no dependency). An unknown window cuts
 * nothing.
 *
 * The gate decides whether the embed is sent at all. A caller that is not
 * local spends the operator's money on every request, so under a positive
 * `embedding_cost_gate_usd` a model nobody priced is refused before any
 * provider exists. That is v1.72.0's rule exactly (the unpriced arm only,
 * never an over-cap comparison for one query), and this is the one place
 * it lives. The gateway returns data rather than throwing, because its
 * callers report a refusal differently: the search lane has an explicit
 * and an implicit arm, the semantic belief order always refuses.
 */

import { resolvedTransportReach, TRANSPORT_REACH } from "../../paths/index.ts";
import type { TransportReach } from "../../paths/index.ts";
import { activeSpendQuote, COST_GATE_KEY } from "../embedding-spend.ts";
import type { ResolvedSearchConfig } from "../types.ts";
import {
  effectiveInputWindowTokens,
  INPUT_WINDOW_TOKENS_KEY,
  queryPrefixSentByProvider,
} from "./presets.ts";
import {
  EMBEDDING_PRICE_MODEL_KEY,
  EMBEDDING_PRICE_RATE_KEY,
  EMBEDDING_PRICE_SOURCE,
  type PriceQuote,
} from "./pricing.ts";
import { estimateTokens, textExtent, tokenEstimateCeiling } from "./signature.ts";

/** What a fit to the window decided: the text to send and what it costs. */
export interface QueryFit {
  /**
   * The query as it will be sent, without the prefix (the provider adds
   * the prefix itself). Empty when the prefix alone fills the window: the
   * caller must treat that as a degradation, never embed it.
   */
  readonly text: string;
  /** True when the window cut the text that was to be sent. */
  readonly truncated: boolean;
  /**
   * The spend estimate (`estimateTokens`) of what goes on the wire, prefix
   * included. Zero when nothing is sent.
   */
  readonly sentTokens: number;
}

/** UTF-8 byte length of one code point. */
function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/**
 * The longest run of code points at the end of `query` whose ceiling
 * estimate, with `prefix` in front, fits `windowTokens`. A `null` window
 * means unknown, and an unknown window cuts nothing.
 *
 * The cut is at a code-point boundary, so it never splits a surrogate
 * pair, and it is language-agnostic: no word or grapheme rule. The
 * ceiling never decreases as code points are added (each one adds at
 * most one non-ASCII slot and at most one remainder code point), so the
 * first code point that overflows, counted from the end, marks the cut.
 */
export function fitQueryToWindow(
  query: string,
  prefix: string,
  windowTokens: number | null,
): QueryFit {
  const whole = (): QueryFit =>
    Object.freeze({
      text: query,
      truncated: false,
      sentTokens: estimateTokens([prefix + query]),
    });
  if (windowTokens === null) return whole();

  const base = textExtent(prefix);
  const fits = (codePoints: number, utf8Bytes: number): boolean =>
    tokenEstimateCeiling({
      codePoints: base.codePoints + codePoints,
      utf8Bytes: base.utf8Bytes + utf8Bytes,
    }) <= windowTokens;

  const codePoints = [...query];
  let from = codePoints.length;
  let bytes = 0;
  while (from > 0) {
    const next = bytes + utf8Length(codePoints[from - 1]!.codePointAt(0)!);
    if (!fits(codePoints.length - from + 1, next)) break;
    from--;
    bytes = next;
  }
  if (from === 0) return whole();

  const text = codePoints.slice(from).join("");
  return Object.freeze({
    text,
    truncated: true,
    sentTokens: text === "" ? 0 : estimateTokens([prefix + text]),
  });
}

/**
 * The length, in code points, from which a query is embedded by its
 * question. Measured with the built-in embedder over this repository's
 * documents: with 500 characters of instructions in front of a question, at
 * most two of the ten chunks nearest to that question are still among them.
 */
const LONG_QUERY_CHARS = 500;

/** Words a question or a sentence needs to stand for the query. */
const MIN_SENTENCE_WORDS = 2;

/** Blank space around a query is not part of its length. */
function isLongQuery(query: string): boolean {
  const text = query.trim();
  // A code point is at most two units, and most queries are short.
  return text.length >= LONG_QUERY_CHARS && [...text].length >= LONG_QUERY_CHARS;
}

/** Which part of a query stands for it. */
export type QueryPart = "question" | "sentence" | "end";

/** What may follow a question mark at the end of a question: closing quotes, brackets, emphasis. */
const AFTER_QUESTION_MARK = /[\p{Quotation_Mark}\p{Pe}\p{Pf}!*_]/u;

/** Whether `sentence` ends in a question mark, a wide or a doubled one included. */
function endsInQuestionMark(sentence: string): boolean {
  for (const ch of [...sentence].toReversed()) {
    if (ch.normalize("NFKC").includes("?")) return true;
    if (!AFTER_QUESTION_MARK.test(ch)) return false;
  }
  return false;
}

/** The end of a sentence, closing quotes, brackets and emphasis included. */
const SENTENCE_END = /\p{Sentence_Terminal}[\p{Quotation_Mark}\p{Pe}\p{Pf}*_]*$/u;

/** Whether a sentence may go on after `line`: it holds text and does not end one. */
function endsOpen(line: string): boolean {
  const text = line.trimEnd();
  return text !== "" && !SENTENCE_END.test(text);
}

/**
 * `text` with its wrapped lines joined: `Intl.Segmenter` ends a sentence at
 * every line break. A line goes on in the next one when it ends no sentence
 * and the next begins in lower case. Any other line break stays the end of a
 * sentence, so a list or a heading does not run into the question below it.
 */
function unwrapped(text: string): string {
  const lines: string[] = [];
  let before = "";
  for (const line of text.trim().split(/\r?\n/)) {
    if (endsOpen(before) && /^\s*\p{Ll}/u.test(line)) {
      lines.push(`${lines.pop()!.trimEnd()} ${line.trimStart()}`);
    } else lines.push(line);
    before = line;
  }
  return lines.join("\n");
}

/**
 * The part of a long query that is embedded: of the sentences of
 * {@link MIN_SENTENCE_WORDS} words the last one that ends in a question
 * mark, else the last one, else the last {@link LONG_QUERY_CHARS} characters.
 * A shorter question takes in the open line above it, whose last word it may
 * be. Sentences and words are those of `Intl.Segmenter` without a locale, so
 * no language is read by a rule of its own.
 */
function focusOf(query: string): { readonly text: string; readonly part: QueryPart } {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
  const words = new Intl.Segmenter(undefined, { granularity: "word" });
  const saysEnough = (sentence: string): boolean => {
    let count = 0;
    for (const { isWordLike } of words.segment(sentence)) {
      if (isWordLike === true && ++count === MIN_SENTENCE_WORDS) return true;
    }
    return false;
  };
  const sentences = Array.from(segmenter.segment(query), ({ segment }) => segment.trim());
  for (let at = sentences.length - 1; at >= 0; at--) {
    let question = sentences[at]!;
    if (!endsInQuestionMark(question)) continue;
    for (let above = at - 1; !saysEnough(question) && endsOpen(sentences[above] ?? ""); above--) {
      question = `${sentences[above]} ${question}`;
    }
    if (saysEnough(question)) return { text: question, part: "question" };
  }
  const sentence = sentences.findLast(saysEnough);
  if (sentence !== undefined) return { text: sentence, part: "sentence" };
  return { text: [...query.trim()].slice(-LONG_QUERY_CHARS).join(""), part: "end" };
}

/** What became of a query that was not embedded whole. */
export interface QueryShortening {
  /** The part that was embedded, or whose end was. */
  readonly part: QueryPart;
  /** Length of the query in code points, blank space around it left out. */
  readonly queryChars: number;
  /** Length of the text that was sent, in code points. */
  readonly embeddedChars: number;
}

/** The gateway refused: the embed must not be sent. */
export interface QueryEmbedRefused {
  readonly kind: "refused";
  readonly code: "EMBEDDING_COST_UNPRICED";
  /** The model the embed would have named, null when none is configured. */
  readonly model: string | null;
}

/** The gateway cleared the embed: send {@link text}, disclose the rest. */
interface QueryEmbedReadyBase extends QueryFit {
  readonly kind: "ready";
  /** The price quote every spend surface shares for {@link model}. */
  readonly quote: PriceQuote;
  /** The model the embed names, null when none is configured. */
  readonly model: string | null;
  /**
   * Null when the query is sent whole, when nothing is sent, and for a text
   * the caller declared, which only the window cuts.
   */
  readonly shortened: QueryShortening | null;
}

/** The text fits its window (or the window is unknown): it is sent uncut. */
export interface QueryEmbedWhole extends QueryEmbedReadyBase {
  readonly truncated: false;
  readonly emptyFit: false;
  /** The effective input window the text was fitted to; null when unknown. */
  readonly windowTokens: number | null;
}

/** The text was cut to its window; only a known window cuts. */
export interface QueryEmbedCut extends QueryEmbedReadyBase {
  readonly truncated: true;
  /**
   * True when the instruction prefix alone fills the window, so nothing of
   * the query survived the cut. Every caller must treat it as a
   * degradation and never embed the prefix by itself.
   */
  readonly emptyFit: boolean;
  /** The effective input window the text was cut to. */
  readonly windowTokens: number;
}

/** A cleared embed: uncut, or cut to a known window. */
export type QueryEmbedReady = QueryEmbedWhole | QueryEmbedCut;

/** What {@link prepareQueryEmbed} decided. */
export type QueryEmbedPreparation = QueryEmbedRefused | QueryEmbedReady;

/** The text a search prepared for the vector lane. */
export interface LaneText {
  readonly text: string;
  /**
   * True for the `vec` and `hyde` lanes a caller declared in place of the
   * query, false for an expansion, which begins with the query and adds to it.
   */
  readonly declared: boolean;
}

/**
 * Whether `query` may be embedded by a part of it: the condition that
 * names the rule in a cache key.
 */
export function queryMayBeShortened(
  config: ResolvedSearchConfig,
  query: string,
  lane: LaneText | null = null,
): boolean {
  if (isLongQuery(query)) return true;
  const { provider, queryPrefix } = config.semantic;
  const prefix = queryPrefixSentByProvider(provider, queryPrefix);
  const windowTokens = effectiveInputWindowTokens(config.semantic);
  return fitQueryToWindow(lane?.text ?? query, prefix, windowTokens).truncated;
}

/**
 * Decide whether, and with what text, a query is embedded.
 *
 * `lane` is the text the search prepared for the vector lane, when
 * there is one. The length of the query decides, never the length of that
 * text: what an expansion adds to a short query does not make it long, and
 * a query that is shortened is sent without what the expansion added. A
 * text the caller declared for the lane is what the caller wants embedded,
 * so only the window shortens it.
 *
 * Pure over the config: no provider is constructed and nothing is sent.
 * An omitted reach resolves through `resolvedTransportReach` (remote), as
 * everywhere else in the tree. The local hashing embedder is priced at 0
 * by the builtin table, so it is never refused; a self-hosted model is
 * unpriced until the operator declares its price (0 for free).
 */
export function prepareQueryEmbed(
  config: ResolvedSearchConfig,
  query: string,
  reach: TransportReach | undefined,
  lane: LaneText | null = null,
): QueryEmbedPreparation {
  const { model, quote } = activeSpendQuote(config);
  if (
    resolvedTransportReach(reach) !== TRANSPORT_REACH.local &&
    config.semantic.costGateUsd > 0 &&
    quote.source === EMBEDDING_PRICE_SOURCE.unknown
  ) {
    return Object.freeze({ kind: "refused", code: "EMBEDDING_COST_UNPRICED", model });
  }
  const windowTokens = effectiveInputWindowTokens(config.semantic);
  const prefix = queryPrefixSentByProvider(config.semantic.provider, config.semantic.queryPrefix);
  const declared = lane?.declared === true;
  let fit = fitQueryToWindow(lane?.text ?? query, prefix, windowTokens);
  if (fit.truncated && !declared) fit = fitQueryToWindow(query, prefix, windowTokens);
  let shortened: QueryShortening | null = null;
  if (!declared && (isLongQuery(query) || fit.truncated) && fit.text !== "") {
    const source = unwrapped(query);
    const focus = focusOf(source);
    // A query of one sentence is that sentence: only the window shortens it.
    const oneSentence = focus.text === source;
    if (!oneSentence || fit.truncated) fit = fitQueryToWindow(focus.text, prefix, windowTokens);
    if (!oneSentence || fit.truncated) {
      shortened = Object.freeze({
        part: focus.part,
        queryChars: [...query.trim()].length,
        embeddedChars: [...fit.text].length,
      });
    }
  }
  if (fit.truncated && windowTokens !== null) {
    return Object.freeze({
      kind: "ready",
      ...fit,
      truncated: true,
      emptyFit: fit.text === "",
      windowTokens,
      quote,
      model,
      shortened,
    });
  }
  return Object.freeze({
    kind: "ready",
    ...fit,
    truncated: false,
    emptyFit: false,
    windowTokens,
    quote,
    model,
    shortened,
  });
}

/**
 * The operator-facing sentence for a refused query embed: the model, the
 * gate key, and the price pair that clears it. Shared so every caller
 * that surfaces the refusal names the same lever.
 *
 * The gate amount is the operator's budget and the gateway refuses only
 * callers that are not local, so the sentence says the gate is positive
 * and never states the amount.
 */
export function queryEmbedRefusalMessage(refused: QueryEmbedRefused): string {
  return (
    `embedding model ${refused.model ?? "(unset)"} has no known price and ` +
    `${COST_GATE_KEY} is positive, so a query embed for a caller ` +
    `that is not local is refused. Declare its price with ${EMBEDDING_PRICE_MODEL_KEY} ` +
    `and ${EMBEDDING_PRICE_RATE_KEY} (0 for a free self-hosted model).`
  );
}

/**
 * The operator-facing sentence for an empty fit: the window, and the key
 * that raises it when the model accepts more. Shared so the search lane
 * and the semantic belief order name the same lever.
 */
export function queryEmbedEmptyFitMessage(cut: QueryEmbedCut): string {
  return (
    `the ${cut.windowTokens}-token embedding input window leaves no room for the query ` +
    `after the instruction prefix; raise ${INPUT_WINDOW_TOKENS_KEY} if the model accepts ` +
    `more, or shorten the query prefix`
  );
}

/** How the operator-facing sentence names each {@link QueryPart}. */
const PART_NAMES: Readonly<Record<QueryPart, string>> = Object.freeze({
  question: "last question",
  sentence: "last sentence",
  end: "end",
});

/**
 * The operator-facing sentence for a query that was not embedded whole:
 * the part that was, how much of the query it is, and, when the window cut
 * it, the key that raises the window. A text the caller declared for the
 * vector lane is named when the window cut it. Null when all was sent.
 */
export function queryEmbedShortenedMessage(ready: QueryEmbedReady): string | null {
  if (ready.shortened === null) {
    if (!ready.truncated || ready.emptyFit) return null;
    return (
      `text for the vector search cut to the ${ready.windowTokens}-token embedding input ` +
      `window: ${[...ready.text].length} code point(s) embedded, its end; ` +
      `raise ${INPUT_WINDOW_TOKENS_KEY} if the model accepts more`
    );
  }
  const { part, queryChars, embeddedChars } = ready.shortened;
  const amount = `${embeddedChars} of ${queryChars} code point(s) embedded`;
  if (!ready.truncated) return `long query embedded by its ${PART_NAMES[part]}: ${amount}`;
  const kept = part === "end" ? "its end" : `the end of its ${PART_NAMES[part]}`;
  return (
    `query cut to the ${ready.windowTokens}-token embedding input window: ` +
    `${amount}, ${kept}; raise ${INPUT_WINDOW_TOKENS_KEY} if the model accepts more`
  );
}
