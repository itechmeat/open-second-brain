import { defaultConfigPath } from "../core/config.ts";
import { MissingOperationError } from "../core/paths/index.ts";
import { searchConfigOperations } from "./rule-claims-operations.ts";
/**
 * Shared handling of the optional `decision_answerable` argument of
 * `brain_recall_gate` and `brain_context_pack` (issue #213, Part 8).
 *
 * Resolved only when a caller passed the argument, so a call without it
 * reads no extra config and changes nothing.
 */

import { openDecisionModel } from "../core/decision-model/index.ts";
import type {
  DecisionAnswerableVerdict,
  DecisionModelAnswerableGroup,
} from "../core/decision-model/index.ts";
import type { RecallAdequacyLevel } from "../core/audit/receipts/answer-quote-facts.ts";
import type { ServerContext } from "./tool-contract.ts";
import { restrictToOwner } from "../core/runtime/index.ts";
import { processDirsEnv } from "../core/runtime/index.ts";

export type DecisionAnswerableOutcome =
  | { readonly kind: "annotated"; readonly verdict: DecisionAnswerableVerdict }
  | { readonly kind: "ignored"; readonly warning: string };

/**
 * Annotate a deterministic level with the caller's advisory probability,
 * or ignore it with a warning when the `answerable` use is off (or the
 * search config cannot be resolved, which is off too).
 */
export async function decisionAnswerableFor(
  ctx: ServerContext,
  level: RecallAdequacyLevel,
  probability: number,
): Promise<DecisionAnswerableOutcome> {
  const { answerableModeFor, DECISION_ANSWERABLE_OFF_WARNING, assessDecisionAnswerable } =
    await openDecisionModel().answerable();
  let mode: ReturnType<DecisionModelAnswerableGroup["answerableModeFor"]> = "off";
  const configPath = ctx.configPath ?? defaultConfigPath();
  const searchOperations = await searchConfigOperations(configPath);
  const { resolveSearchConfig } = await (
    await import("../core/search/index.ts")
  )
    .openSearch()
    .config();
  try {
    const config = resolveSearchConfig({
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: ctx.vault,
      configPath,
      searchOperations,
    });
    mode = answerableModeFor(config.rerank);
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    mode = "off";
  }
  if (mode === "off") return { kind: "ignored", warning: DECISION_ANSWERABLE_OFF_WARNING };
  return { kind: "annotated", verdict: assessDecisionAnswerable(level, probability) };
}
