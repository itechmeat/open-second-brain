/**
 * Advisory decision-model verdicts on entity alias-merge candidates in
 * the doctor output (issue #213, Part 5, use `dedup`).
 *
 * The doctor check (`entity-checks.ts`) is synchronous and embeds
 * nothing, so it nominates `entity-alias-candidate` warnings from the
 * lexical layer. The asynchronous doctor surfaces (`o2b brain doctor`,
 * `brain_doctor`) hand their warnings to this pass, which re-derives the
 * same candidates, matches each warning to its candidate by the exact
 * message the check wrote, and asks whether the two names are the `same`
 * entity, `related` ones or `different` ones.
 *
 *   - `off` or no active config, or no alias candidate in the warnings:
 *     null, and the caller's output is unchanged.
 *   - `shadow`: sent and recorded, output unchanged.
 *   - `enforce`: each matched warning gains `decision_model`; a confident
 *     `different` is listed last with `decision_model_low_priority: true`.
 *
 * Never writes an entity file; the merge stays the operator's.
 */

import type {
  BrainEntity,
  ClaimsDiagnosticReadsGroup,
  EntityAliasCandidate,
} from "../../claims/index.ts";
import type {
  AdvisoryDecisionOptions,
  AnnotatedItem,
  PairVerdict,
  VerdictPairInput,
} from "../../decision-model/index.ts";
import {
  MissingOperationError,
  requireOperationFacts,
  requirePlatformDirsEnv,
  requirePolicyOperations,
  type PlatformDirsEnv,
} from "../../paths/index.ts";
import type { DedupVerdictPort } from "../../upkeep/index.ts";
import { ENTITY_ALIAS_CANDIDATE_CODE, entityAliasCandidateMessage } from "./entity-checks.ts";

interface IssueLike {
  readonly code: string;
  readonly message: string;
}

type DecisionOperations = Awaited<ReturnType<DedupVerdictPort["decisionOperations"]>>;

function entitySide(
  entity: BrainEntity | undefined,
  name: string,
  { pageEgressFacts }: Pick<DecisionOperations, "pageEgressFacts">,
  to: Parameters<DecisionOperations["pageEgressFacts"]>[1],
): VerdictPairInput["sideA"] {
  if (entity === undefined) return { text: "", visibility: null, privateRegions: null };
  const facts = pageEgressFacts(entity.path, to);
  return { text: name, visibility: facts.visibility, privateRegions: facts.privateRegions };
}

/**
 * The options of {@link annotateEntityAliasIssues}: the decision model's,
 * with the platform directories required, not null, because the dedup
 * configuration is read from them as well as the mark reader.
 */
export interface EntityAliasVerdictOptions extends AdvisoryDecisionOptions {
  readonly markSource: PlatformDirsEnv;
  /**
   * The records the warnings were taken over, as the entity check asked it:
   * the candidates are capped, so over other records a reported pair may be
   * missing here.
   */
  readonly keep?: (entity: BrainEntity) => boolean;
}

/** What the verdicts on alias candidates read of the claims and of the decision model. */
export interface EntityAliasVerdictPort
  extends
    Pick<
      ClaimsDiagnosticReadsGroup,
      | "ENTITY_STATUS_SCOPE"
      | "buildEntityIndex"
      | "entityLexicalAliasCandidates"
      | "entityStatusInScope"
      | "resolveEntitySemanticDedupConfig"
    >,
    Pick<DedupVerdictPort, "decisionOperations"> {}

/**
 * Annotate the `entity-alias-candidate` entries of a doctor warning
 * list. Returns null when there is nothing to do (use off, no candidate);
 * otherwise every warning, in the order to show, with its verdict.
 */
export async function annotateEntityAliasIssues<T extends IssueLike>(
  vault: string,
  warnings: ReadonlyArray<T>,
  opts: EntityAliasVerdictOptions,
  configPath: string,
  operations: EntityAliasVerdictPort,
): Promise<ReadonlyArray<AnnotatedItem<T>> | null> {
  requirePolicyOperations(
    operations,
    [
      "buildEntityIndex",
      "decisionOperations",
      "entityLexicalAliasCandidates",
      "entityStatusInScope",
      "resolveEntitySemanticDedupConfig",
    ],
    "annotateEntityAliasIssues",
  );
  requireOperationFacts(operations, ["ENTITY_STATUS_SCOPE"], "annotateEntityAliasIssues");
  if (!warnings.some((w) => w.code === ENTITY_ALIAS_CANDIDATE_CODE)) return null;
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
    "annotateEntityAliasIssues",
  );
  requireOperationFacts(decisions, ["DEDUP_QUESTIONS"], "annotateEntityAliasIssues");
  const { DEDUP_QUESTIONS, advisoryUseActive, orderByVerdicts, runPairVerdicts } = decisions;
  const { ENTITY_STATUS_SCOPE, entityStatusInScope } = operations;
  const cfg = decisions.advisoryDecisionConfig(vault, opts, configPath);
  if (!advisoryUseActive(cfg, "dedup")) return null;

  let byMessage: Map<string, EntityAliasCandidate>;
  let entities: Map<string, BrainEntity>;
  try {
    const dedupCfg = operations.resolveEntitySemanticDedupConfig(
      requirePlatformDirsEnv(opts.markSource, "annotateEntityAliasIssues"),
    );
    byMessage = new Map(
      operations
        .entityLexicalAliasCandidates(vault, {
          threshold: dedupCfg.lexicalThreshold,
          ...(opts.keep !== undefined ? { keep: opts.keep } : {}),
        })
        .map((c) => [entityAliasCandidateMessage(c), c]),
    );
    // Only records the canonical read scope admits may be sent; the
    // candidates come from that scope already.
    entities = new Map(
      operations
        .buildEntityIndex(vault)
        .entities.filter((e) => entityStatusInScope(e.status, ENTITY_STATUS_SCOPE.canonical))
        .map((e) => [e.id, e]),
    );
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return null;
  }

  const to = { config: cfg, env: opts.env };
  const matched: Array<{ index: number; pair: VerdictPairInput }> = [];
  warnings.forEach((warning, index) => {
    if (warning.code !== ENTITY_ALIAS_CANDIDATE_CODE) return;
    const c = byMessage.get(warning.message);
    if (c === undefined) return;
    matched.push({
      index,
      pair: {
        id: c.id,
        a: c.a,
        b: c.b,
        sideA: entitySide(entities.get(c.a), c.name_a, decisions, to),
        sideB: entitySide(entities.get(c.b), c.name_b, decisions, to),
      },
    });
  });
  if (matched.length === 0) return null;

  const run = await runPairVerdicts(
    matched.map((m) => m.pair),
    {
      use: "dedup",
      pairKind: "entity",
      options: DEDUP_QUESTIONS.options,
      clipChars: DEDUP_QUESTIONS.clipChars,
      question: DEDUP_QUESTIONS.entity,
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
  const verdicts: (PairVerdict | null)[] = warnings.map(() => null);
  matched.forEach((m, k) => {
    verdicts[m.index] = run.verdicts[k] ?? null;
  });
  return orderByVerdicts(warnings, verdicts, run.mode, DEDUP_QUESTIONS.lowPriority);
}
