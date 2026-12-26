/**
 * Advisory decision-model verdicts on preference dedup findings (issue
 * #213, Part 5, use `dedup`).
 *
 * The dedup detector nominates near-duplicate preference pairs from
 * embedding cosine or Jaccard similarity. This pass asks the decision
 * model whether each pair is the `same` rule, a `related` one or a
 * `different` one, and annotates the finding in the `scan` output only.
 *
 *   - `off` or no active config: nothing is read, built or sent; the
 *     caller gets null and keeps its listing unchanged.
 *   - `shadow`: requests are sent and recorded, the listing is returned
 *     exactly as without the feature.
 *   - `enforce`: each dedup finding with a verdict gains
 *     `decision_model`; a confident `different` is listed last and marked
 *     `decision_model_low_priority: true`. Nothing is hidden or removed.
 *
 * Verdicts never reach disk: not the preference pages, not the findings
 * (`scan` writes none), and `apply` never consults them.
 */

import { join } from "node:path";

import type {
  AdvisoryDecisionOptions,
  AnnotatedItem,
  VerdictPairInput,
} from "../../decision-model/index.ts";
import {
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN } from "../../paths/index.ts";
import type { StoreMemoryPage } from "../../rules/index.ts";
import type { DedupDecisionPort, DedupVerdictPort } from "../ports.ts";
import { brainDirs } from "../../brain/paths.ts";
import type { HygieneFinding } from "./types.ts";

/** Path of a preference page by id, or null when the id is not a page name. */
function preferencePagePath(vault: string, id: string): string | null {
  if (!/^pref-[A-Za-z0-9._-]+$/u.test(id) || id.includes("..")) return null;
  return join(brainDirs(vault).preferences, `${id}.md`);
}

/** What the sides of a pair are read with: the decision model's page rule and the model. */
interface SideReads extends Pick<DedupDecisionPort, "pageEgressFacts"> {
  readonly to: NonNullable<Parameters<DedupDecisionPort["pageEgressFacts"]>[1]>;
}

/**
 * {@link pageEgressFacts} of a preference the store holds (task 2.10): the
 * same tokens and regions read from the page the fold rebuilds, and a
 * record of the `private` partition reserved like a private page.
 */
function storeEgressFacts(
  path: string,
  page: StoreMemoryPage,
  { pageEgressFacts, to }: SideReads,
): Pick<VerdictPairInput["sideA"], "visibility" | "privateRegions"> {
  const { visibility, privateRegions } = pageEgressFacts(path, to, page.text);
  return {
    visibility:
      page.private && visibility !== null
        ? [...visibility, REMOTE_DENY_VISIBILITY_TOKEN]
        : visibility,
    privateRegions,
  };
}

function storePreferenceSide(
  vault: string,
  id: string,
  { parsePreferenceMeta, storePagesIn }: DedupVerdictPort,
  reads: SideReads,
): VerdictPairInput["sideA"] {
  const path = preferencePagePath(vault, id);
  const page =
    path === null
      ? undefined
      : storePagesIn(vault, brainDirs(vault).preferences).find((p) => p.id === id);
  if (path === null || page === undefined) {
    return { text: "", visibility: null, privateRegions: null };
  }
  const facts = storeEgressFacts(path, page, reads);
  try {
    return { text: parsePreferenceMeta(page.meta, path).principle, ...facts };
  } catch (error) {
    if (error instanceof MissingOperationError) throw error;
    return { text: "", visibility: null, privateRegions: null };
  }
}

function preferenceSide(
  vault: string,
  id: string,
  operations: DedupVerdictPort,
  reads: SideReads,
): VerdictPairInput["sideA"] {
  if (operations.memoryFromStore(vault)) return storePreferenceSide(vault, id, operations, reads);
  const path = preferencePagePath(vault, id);
  const facts = reads.pageEgressFacts(path, reads.to);
  let principle = "";
  if (path !== null && facts.visibility !== null) {
    try {
      principle = operations.parsePreference(path).principle;
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      return { text: "", visibility: null, privateRegions: null };
    }
  }
  return { text: principle, visibility: facts.visibility, privateRegions: facts.privateRegions };
}

/**
 * Annotate the dedup findings of a scan listing. Returns null when the
 * `dedup` use is off (the caller renders its listing as it always has);
 * otherwise every finding, in the order to show, with its verdict.
 */
export async function annotateDedupFindings(
  vault: string,
  findings: ReadonlyArray<HygieneFinding>,
  opts: AdvisoryDecisionOptions,
  configPath: string,
  operations: DedupVerdictPort,
): Promise<ReadonlyArray<AnnotatedItem<HygieneFinding>> | null> {
  requirePolicyOperations(
    operations,
    [
      "decisionOperations",
      "memoryFromStore",
      "parsePreference",
      "parsePreferenceMeta",
      "storePagesIn",
    ],
    "annotateDedupFindings",
  );
  if (!findings.some((f) => f.detector === "dedup" && f.targets.length === 2)) return null;
  const decisions = await operations.decisionOperations();
  requirePolicyOperations(
    decisions,
    [
      "advisoryDecisionConfig",
      "advisoryUseActive",
      "orderByVerdicts",
      "pageEgressFacts",
      "runPairVerdicts",
    ],
    "annotateDedupFindings",
  );
  requireOperationFacts(decisions, ["DEDUP_QUESTIONS"], "annotateDedupFindings");
  const { DEDUP_QUESTIONS, advisoryUseActive, orderByVerdicts, runPairVerdicts } = decisions;
  const cfg = decisions.advisoryDecisionConfig(vault, opts, configPath);
  if (!advisoryUseActive(cfg, "dedup")) return null;

  const reads: SideReads = {
    pageEgressFacts: decisions.pageEgressFacts,
    to: { config: cfg, env: opts.env },
  };
  const candidates: Array<{ index: number; pair: VerdictPairInput }> = [];
  findings.forEach((finding, index) => {
    if (finding.detector !== "dedup" || finding.targets.length !== 2) return;
    const [a, b] = finding.targets as [string, string];
    candidates.push({
      index,
      pair: {
        id: finding.id,
        a,
        b,
        sideA: preferenceSide(vault, a, operations, reads),
        sideB: preferenceSide(vault, b, operations, reads),
      },
    });
  });
  const run = await runPairVerdicts(
    candidates.map((c) => c.pair),
    {
      use: "dedup",
      pairKind: "preference",
      options: DEDUP_QUESTIONS.options,
      clipChars: DEDUP_QUESTIONS.clipChars,
      question: DEDUP_QUESTIONS.preference,
    },
    {
      config: cfg,
      protectToOwner: opts.protectToOwner,
      env: opts.env,
      resolveSecret: opts.resolveSecret,
      ...(opts.provider !== undefined ? { provider: opts.provider } : {}),
    },
  );
  if (run.status === "off") return null;
  const verdicts = findings.map(() => null as (typeof run.verdicts)[number]);
  candidates.forEach((c, k) => {
    verdicts[c.index] = run.verdicts[k] ?? null;
  });
  return orderByVerdicts(findings, verdicts, run.mode, DEDUP_QUESTIONS.lowPriority);
}
