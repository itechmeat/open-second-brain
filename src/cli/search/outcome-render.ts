/**
 * Presentation of a {@link SearchOutcome} for `o2b search <query>`: the
 * `--json` payload and the human transcript. Every byte either function
 * produces is a CLI contract.
 */

import { decisionModelSearchEnvelope } from "../../core/decision-model/answerable.ts";
import { terminalLine } from "./helpers.ts";
import type {
  BrainSearchResult,
  DuplicatePassageLocation,
  ExplainRequest,
  SearchGroupsOf,
  SearchLaneTiming,
  SearchOutcome,
} from "../../core/search/index.ts";

/** Field separator in the human transcript's header lines. */
const BULLET = "  •  ";

/** What an empty result set renders as, in both disclosure modes. */
const NO_RESULTS_LABEL = "no results";
const NO_RESULTS = `(${NO_RESULTS_LABEL})`;

/** Longest snippet body shown per hit before it is elided. */
const SNIPPET_MAX_CHARS = 140;

/**
 * The `--explain` overlapped-lane line (recall-lane-latency): how much of
 * the embed round trip the keyword lanes hid, printed only under the
 * flag, like the rest of the explain block.
 */
const OVERLAPPED_LINE_LABEL = "overlapped";

function overlappedLine(timing: SearchLaneTiming): string {
  return `    ${OVERLAPPED_LINE_LABEL}: ${timing.overlappedMs} ms`;
}

/**
 * Merged-away exact-duplicate locations for the `--json` payload, in the
 * snake_case grammar the rest of that payload uses.
 */
function jsonDuplicates(
  duplicates: ReadonlyArray<DuplicatePassageLocation>,
): ReadonlyArray<Record<string, unknown>> {
  return duplicates.map((d) => ({
    path: d.path,
    title: d.title,
    start_line: d.startLine,
    end_line: d.endLine,
    document_id: d.documentId,
    chunk_id: d.chunkId,
  }));
}

/**
 * The snippet body for one hit: whitespace-collapsed content, windowed on
 * the first significant query term it contains (task E). With no
 * occurrence the window is the head of the chunk — the same bytes this
 * line has always carried.
 *
 * The trailing marker is keyed on the COLLAPSED length, which is a
 * deliberate change from what this transcript used to do: keyed on the raw
 * length it claimed a cut whenever whitespace collapse alone had already
 * brought the chunk under the cap, promising more text than existed.
 *
 * A chunk that already fits under the cap is shown whole:
 * {@link windowStartWithin} opens it at the head rather than sliding the
 * window past text there was room to print. The start is then aligned to a
 * code-point boundary, because this surface slices UTF-16 units and an
 * anchored start can otherwise land inside a surrogate pair.
 */
function hitSnippet(
  content: string,
  query: string,
  {
    alignToCodePointStart,
    windowStartWithin,
    matchOffset,
    markWindow,
    ELLIPSIS,
  }: Pick<
    SearchGroupsOf<"lines">,
    "alignToCodePointStart" | "windowStartWithin" | "matchOffset" | "markWindow" | "ELLIPSIS"
  >,
): string {
  const collapsed = content.trim().replace(/\s+/g, " ");
  const start = alignToCodePointStart(
    collapsed,
    windowStartWithin(matchOffset(collapsed, query), SNIPPET_MAX_CHARS, collapsed.length),
  );
  // The trailing marker asks about the text the window is cut from, which
  // is the COLLAPSED string - keying it on the raw length claimed a cut
  // whenever whitespace collapse alone brought the chunk under the cap.
  return markWindow(
    collapsed.slice(start, start + SNIPPET_MAX_CHARS),
    start,
    collapsed.length > start + SNIPPET_MAX_CHARS,
    ELLIPSIS,
  );
}

/**
 * The transcript's merged-away-duplicates line, or no line at all when
 * nothing was folded. One builder for both disclosure modes: the full row
 * holds location records and the card holds ready-made pointers, but the
 * line the reader sees must not differ between them.
 */
function duplicatesLine(pointers: ReadonlyArray<string>): ReadonlyArray<string> {
  return pointers.length > 0 ? [`    duplicates: ${pointers.join(", ")}`] : [];
}

/**
 * Where a hit stands and when it is from, for a row and a card alike. No
 * lines at all when the search was not asked for them.
 */
function detailLines(hit: Pick<BrainSearchResult, "headingPath" | "dates">): ReadonlyArray<string> {
  const lines =
    hit.headingPath !== undefined ? [`    section: ${terminalLine(hit.headingPath)}`] : [];
  if (hit.dates !== undefined) {
    const { filed, filed_source, authored, authored_source, content, content_source } = hit.dates;
    const stated = [`filed ${filed} (${filed_source})`];
    stated.push(
      `authored ${authored}${authored_source !== undefined ? ` (${authored_source})` : ""}`,
    );
    if (content !== undefined) stated.push(`content ${content} (${content_source})`);
    lines.push(`    dates: ${stated.join(BULLET)}`);
  }
  return lines;
}

/** What is dated before the start of the search; no lines when there is nothing. */
function beforeWindowLines({ beforeWindow }: SearchOutcome): ReadonlyArray<string> {
  if (beforeWindow === undefined) return [];
  const entries = beforeWindow.map(
    ({ path, title, date, source, origin }) =>
      `    ${date} (${source})${BULLET}${terminalLine(path)}` +
      `${title !== null ? `${BULLET}${terminalLine(title)}` : ""}${originSuffix(origin)}`,
  );
  return ["dated before the window:", ...entries, ""];
}

/** Cross-vault origin label, appended only when the hit carries one. */
function originSuffix(origin: string | undefined): string {
  return origin !== undefined ? `${BULLET}${origin}` : "";
}

/**
 * A rendered transcript ends with a newline exactly once: the lines are
 * newline-joined, and an empty transcript contributes the newline itself.
 */
function joinLines(lines: ReadonlyArray<string>): string {
  return lines.join("\n") + (lines.length > 0 ? "" : "\n");
}

export function jsonForOutcome(
  o: SearchOutcome,
  {
    EXPLAIN_OFF,
    serializeSearchCard,
    serializeEvidencePack,
    retrievalTrailEnvelope,
    explainEnvelope,
  }: Pick<
    SearchGroupsOf<"render">,
    | "EXPLAIN_OFF"
    | "serializeSearchCard"
    | "serializeEvidencePack"
    | "retrievalTrailEnvelope"
    | "explainEnvelope"
  >,
  options: ExplainRequest = EXPLAIN_OFF,
  laneTiming?: SearchLaneTiming,
): unknown {
  return {
    results: o.results.map((r) => ({
      path: r.path,
      title: r.title,
      content: r.content,
      score: r.score,
      keyword_score: r.keywordScore,
      semantic_score: r.semanticScore,
      link_boost: r.linkBoost,
      recency_boost: r.recencyBoost,
      start_line: r.startLine,
      end_line: r.endLine,
      search_type: r.searchType,
      reasons: r.reasons,
      // Conversation chronology (S1): present only for a note carrying an
      // authored_at instant, so the shape stays byte-identical otherwise.
      ...(r.authoredAt !== undefined ? { authored_at: r.authoredAt } : {}),
      ...(r.headingPath !== undefined ? { heading_path: r.headingPath } : {}),
      ...(r.dates !== undefined ? { dates: r.dates } : {}),
      ...(r.origin !== undefined ? { origin: r.origin } : {}),
      ...(o.evidencePack ? { why_retrieved: r.reasons } : {}),
      document_id: r.documentId,
      chunk_id: r.chunkId,
      ...(r.relations && r.relations.length > 0 ? { relations: r.relations } : {}),
      // Exact-duplicate merge (task D): the locations this row was folded
      // from. Absent, never null, when nothing was merged.
      ...(r.duplicates && r.duplicates.length > 0
        ? { duplicates: jsonDuplicates(r.duplicates) }
        : {}),
    })),
    warnings: o.warnings,
    total: o.total,
    ...(o.beforeWindow !== undefined ? { before_window: o.beforeWindow } : {}),
    ...(o.cards ? { cards: o.cards.map(serializeSearchCard) } : {}),
    ...(o.evidencePack ? { evidence_pack: serializeEvidencePack(o.evidencePack) } : {}),
    ...(o.surface !== undefined ? { surface: o.surface } : {}),
    // Retrieval trail (evidence-at-the-boundary, C2): why this answer
    // narrowed, and why it is empty when it is. Absent - never null - on a
    // healthy non-empty answer, so that payload is byte-identical to the
    // pre-change one.
    ...retrievalTrailEnvelope(o),
    // Retrieval receipts (task F): the trace and the trust assessment the
    // gate already built, appended only when --explain asks. Absent, never
    // null, otherwise. The overlapped-lane timing rides the same flag-on
    // rule beside them.
    ...explainEnvelope(o, options, laneTiming),
    // Advisory decision-model answer (issue #213, Part 8); absent unless
    // the rerank request carried a valid `answerable` answer.
    ...decisionModelSearchEnvelope(o),
  };
}

/**
 * The empty-result line: bare, or naming what the retrieval trail
 * attributes the empty to.
 *
 * The first degradation wins, because the lanes push in pipeline order
 * and the earliest narrowing is the one that produced the ones after it.
 * With nothing degraded the corpus statement is the answer - which is a
 * claim about this vault's index, not about the query - and with neither
 * the line is exactly what it always was.
 *
 * This is the only caller of the English mapping in the tree: the machine
 * surfaces carry codes.
 */
function noResultsLine(
  o: SearchOutcome,
  { describeRetrievalDegradation }: Pick<SearchGroupsOf<"render">, "describeRetrievalDegradation">,
): string {
  const trail = o.retrievalTrail;
  if (trail === undefined) return NO_RESULTS;
  const first = trail.degraded[0];
  if (first !== undefined) {
    return `(${NO_RESULTS_LABEL}: ${describeRetrievalDegradation(first.code)})`;
  }
  if (trail.empty === undefined) return NO_RESULTS;
  const why =
    trail.empty.unknownReason !== undefined
      ? `${trail.empty.state} [${trail.empty.unknownReason}]`
      : trail.empty.state;
  return `(${NO_RESULTS_LABEL}: ${why} - ${trail.empty.reason})`;
}

/**
 * The transcript's refusal-count segment for the explain lead line, from
 * the trust assessment's per-lane aggregates: `refused 2 (arm 1, pool 1)`.
 * Present whenever refusal records ride the receipts - the shadow mode's
 * would-be refusals and, since the arm lane receipts its drops, an
 * enforce run's arm-lane drops alike - and absent otherwise, so a receipt
 * without refusal records renders exactly as it always did.
 */
function refusalSummary(assessment: SearchOutcome["memoryTrustAssessment"]): string {
  if (assessment?.refused === undefined) return "";
  const lanes = Object.entries(assessment.refusals_by_lane ?? {})
    .map(([lane, count]) => `${lane} ${count}`)
    .join(", ");
  return `${BULLET}refused ${assessment.refused}${lanes !== "" ? ` (${lanes})` : ""}`;
}

/**
 * The `--explain` block of the human transcript: the decision trace as
 * counts plus one line per excluded candidate, or the single line naming
 * why there is no trace to show. The trust assessment is the same
 * exclusion set folded into a reason histogram, so the transcript renders
 * the trace (the superset) and `--json` carries both receipts verbatim.
 *
 * When the gate is measuring - shadow, the mode the rollout recommends
 * first - nothing is excluded, so the enforce-shaped lead line alone
 * would read exactly like a clean run. The mode and the measured
 * refusals (per lane) are therefore named on the lead line, and every
 * refusal record prints as a row the way exclusions do; an enforce run
 * whose arm dropped an arrival renders the same refusal rows without the
 * mode stamp.
 */
function explainLines(
  o: SearchOutcome,
  request: ExplainRequest,
  {
    retrievalTraceUnavailableReason,
  }: Pick<SearchGroupsOf<"render">, "retrievalTraceUnavailableReason">,
  laneTiming?: SearchLaneTiming,
): ReadonlyArray<string> {
  const trace = o.retrievalDecisionTrace;
  const assessment = o.memoryTrustAssessment;
  // The overlapped-lane line rides the explain block, after its lead
  // line, only when the caller captured a timing record.
  const overlap = laneTiming !== undefined ? [overlappedLine(laneTiming)] : [];
  // The trailing empty entry terminates the block with a newline, the way
  // a result entry does - `joinLines` adds no separator of its own.
  if (trace === undefined || assessment === undefined) {
    const why = retrievalTraceUnavailableReason(request.crossVault, request.trustGateEnabled);
    return [`explain: ${why}`, ...overlap, ""];
  }
  const lines = [
    `explain: evaluated ${trace.evaluated}${BULLET}surfaced ${trace.surfaced}${BULLET}excluded ${trace.excluded}` +
      (trace.mode !== undefined ? `${BULLET}mode ${trace.mode}` : "") +
      refusalSummary(assessment),
    ...overlap,
  ];
  for (const exclusion of trace.exclusions) {
    lines.push(`    excluded: ${exclusion.path}${BULLET}${exclusion.reasons.join(", ")}`);
  }
  for (const refusal of trace.refusals ?? []) {
    lines.push(
      `    refused: ${refusal.path}${BULLET}${refusal.lane}${BULLET}${refusal.reasons.join(", ")}`,
    );
  }
  lines.push("");
  return lines;
}

/**
 * `query` is the query text the outcome answers. It anchors each hit's
 * snippet window on the match (task E) and is required, not optional: a
 * transcript that silently fell back to the head of the chunk is the
 * defect this parameter exists to prevent.
 */
export function renderOutcomeHuman(
  o: SearchOutcome,
  verbose: boolean,
  query: string,
  {
    EXPLAIN_OFF,
    formatLinePointer,
    alignToCodePointStart,
    windowStartWithin,
    matchOffset,
    markWindow,
    ELLIPSIS,
    describeRetrievalDegradation,
    retrievalTraceUnavailableReason,
  }: Pick<
    SearchGroupsOf<"lines" | "render">,
    | "EXPLAIN_OFF"
    | "formatLinePointer"
    | "alignToCodePointStart"
    | "windowStartWithin"
    | "matchOffset"
    | "markWindow"
    | "ELLIPSIS"
    | "describeRetrievalDegradation"
    | "retrievalTraceUnavailableReason"
  >,
  options: ExplainRequest = EXPLAIN_OFF,
  laneTiming?: SearchLaneTiming,
): string {
  // Progressive disclosure layer 1: render compact cards. The agent
  // drills a hit with `o2b search expand --chunk <chunk_id>`.
  if (o.cards !== undefined) {
    const lines: string[] = [];
    if (o.cards.length === 0) lines.push(noResultsLine(o, { describeRetrievalDegradation }));
    o.cards.forEach((c, i) => {
      lines.push(`[${i + 1}] ${c.pointer}${BULLET}${c.score.toFixed(2)}${originSuffix(c.origin)}`);
      lines.push(...detailLines(c));
      lines.push(`    ${c.snippet}`);
      lines.push(`    expand: o2b search expand --chunk ${c.chunkId}`);
      if (verbose && c.reasons.length > 0) lines.push(`    why: ${c.reasons.join(", ")}`);
      // Exact-duplicate merge (task D): the same bytes live at these other
      // locations. The card carries them as pointers already.
      lines.push(...duplicatesLine(c.duplicatePointers ?? []));
      lines.push("");
    });
    lines.push(...beforeWindowLines(o));
    for (const w of o.warnings) lines.push(`warning: ${w}`);
    if (options.explain)
      lines.push(...explainLines(o, options, { retrievalTraceUnavailableReason }, laneTiming));
    return joinLines(lines);
  }
  const lines: string[] = [];
  if (o.results.length === 0) {
    lines.push(noResultsLine(o, { describeRetrievalDegradation }));
  }
  o.results.forEach((r, i) => {
    const score = r.score.toFixed(2);
    lines.push(`[${i + 1}] ${r.path}${BULLET}${score}${originSuffix(r.origin)}`);
    // Conversation chronology (S1): show the authoring instant only for a
    // note that carries one; a note without stays byte-identical.
    const authoredSuffix =
      r.authoredAt !== undefined
        ? `${BULLET}authored ${new Date(r.authoredAt * 1000).toISOString()}`
        : "";
    lines.push(
      `    line ${r.startLine}-${r.endLine}${BULLET}${r.searchType}${authoredSuffix}` +
        (verbose
          ? `${BULLET}kw=${r.keywordScore.toFixed(2)} sem=${r.semanticScore.toFixed(2)} link=${r.linkBoost.toFixed(2)} rec=${r.recencyBoost.toFixed(2)}`
          : ""),
    );
    lines.push(...detailLines(r));
    lines.push(
      `    ${hitSnippet(r.content, query, { alignToCodePointStart, windowStartWithin, matchOffset, markWindow, ELLIPSIS })}`,
    );
    if (verbose && r.reasons.length > 0) {
      lines.push(`    why: ${r.reasons.join(", ")}`);
    }
    if (r.relations && r.relations.length > 0) {
      const rel = r.relations.map((x) => `${x.relation} ${x.target}`).join(", ");
      lines.push(`    relations: ${rel}`);
    }
    // Exact-duplicate merge (task D): the same bytes live at these other
    // locations. Rendered only when the merge actually folded something.
    lines.push(
      ...duplicatesLine(
        (r.duplicates ?? []).map((d) => formatLinePointer(d.path, d.startLine, d.endLine)),
      ),
    );
    lines.push("");
  });
  lines.push(...beforeWindowLines(o));
  for (const w of o.warnings) lines.push(`warning: ${w}`);
  if (options.explain)
    lines.push(...explainLines(o, options, { retrievalTraceUnavailableReason }, laneTiming));
  return joinLines(lines);
}
