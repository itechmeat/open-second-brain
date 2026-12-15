/**
 * Per-use evaluation reports behind `o2b decision-model report --use <use>`.
 *
 * Every use has one entry. The generic summary in `diagnostics.ts` (calls,
 * outcome mix, latency, tokens, cost) covers every use; the entry adds the
 * use's own evaluation metric, the number `enforce` is judged by. The
 * rerank entry is the shadow agreement the generic summary already
 * computes, so it has no separate builder here.
 *
 * Every report is read-only and reads identifiers, closed values and
 * numbers only; no record carries text.
 */

import type { DecisionModelUse } from "../contract.ts";
import {
  buildAnswerableReport,
  renderAnswerableReport,
  type AnswerableReads,
} from "./answerable.ts";
import { buildExtractPrefilterReport, renderExtractPrefilterReport } from "./extract-prefilter.ts";
import { buildLabelsReport, renderLabelsReport } from "./labels.ts";
import {
  buildPairVerdictReport,
  renderPairVerdictReport,
  type PairVerdictReads,
} from "./pair-verdict.ts";
import { buildRecallInjectUseReport, renderRecallInjectUseReport } from "./recall-inject.ts";
import {
  buildSkillsDecisionReport,
  renderSkillsDecisionReport,
  type SkillsReads,
} from "./skills.ts";

/**
 * The subject reads the use reports join against, supplied by the
 * command that runs the report (`src/cli/decision-model.ts`) so the
 * builders import no later domain module (cut-remaining-cycles group 2).
 */
export interface ReportReads {
  readonly pair: PairVerdictReads;
  readonly answerable: AnswerableReads;
  readonly skills: SkillsReads;
}

export interface UseReportOptions {
  readonly since?: string;
}

/**
 * One use's report: `build` reads the vault, `render` turns what it built
 * into the text form. `render` accepts only what `build` of the same
 * entry returned.
 */
export interface UseReportEntry {
  readonly build: (vault: string, opts: UseReportOptions, reads: ReportReads) => unknown;
  readonly render: (report: unknown) => string;
}

function entry<R>(
  build: (vault: string, opts: UseReportOptions, reads: ReportReads) => R,
  render: (report: R) => string,
): UseReportEntry {
  return { build, render: (report) => render(report as R) };
}

/**
 * The per-use report builders; `null` for `rerank`, whose metric (shadow
 * agreement) is part of the generic summary.
 */
export const USE_REPORTS: Readonly<Record<DecisionModelUse, UseReportEntry | null>> = Object.freeze(
  {
    rerank: null,
    skills: entry(
      (vault, opts, reads) => buildSkillsDecisionReport(vault, opts, reads.skills),
      renderSkillsDecisionReport,
    ),
    extract_prefilter: entry(
      (vault, opts) => buildExtractPrefilterReport(vault, opts),
      renderExtractPrefilterReport,
    ),
    dedup: entry(
      (vault, opts, reads) => buildPairVerdictReport(vault, "dedup", opts, reads.pair),
      renderPairVerdictReport,
    ),
    tension: entry(
      (vault, opts, reads) => buildPairVerdictReport(vault, "tension", opts, reads.pair),
      renderPairVerdictReport,
    ),
    labels: entry((vault, opts) => buildLabelsReport(vault, opts), renderLabelsReport),
    answerable: entry(
      (vault, opts, reads) => buildAnswerableReport(vault, opts, reads.answerable),
      renderAnswerableReport,
    ),
    recall_inject: entry(
      (vault, opts) => buildRecallInjectUseReport(vault, opts),
      renderRecallInjectUseReport,
    ),
    // The topic and agent-context uses have no per-use report builder yet
    // (noted in the design "as built" section); the generic summary in
    // `diagnostics.ts` covers them.
    topic_route: null,
    event_kind: null,
    human_readable: null,
    topic_new: null,
    topic_same: null,
    question_resolved: null,
    milestone_done: null,
    head_select: null,
    neighbour_relevant: null,
    pulse_ask: null,
  },
);
