/**
 * What the `pulse_ask` use takes from the decision model: types alone.
 * The caller fills the record from the groups `config`, `thresholds`,
 * `run` and `questions` of the decision model's handle.
 */

import type {
  DecisionModelConfigGroup,
  DecisionModelQuestionsGroup,
  DecisionModelRunGroup,
  DecisionModelThresholdsGroup,
} from "../decision-model/index.ts";

/** What tells whether the use runs, before any text is prepared. */
export interface PulseModelConfigOperations
  extends
    Pick<DecisionModelConfigGroup, "decisionModelModeFor" | "resolveDecisionModelConfig">,
    Pick<DecisionModelThresholdsGroup, "decisionThresholdsPath"> {}

/** What prepares and asks the one question. */
export interface PulseModelAskOperations
  extends
    Pick<DecisionModelConfigGroup, "decisionModelModeFor">,
    Pick<DecisionModelThresholdsGroup, "appliedThreshold">,
    Pick<DecisionModelRunGroup, "mayStartRequest" | "runDecision">,
    Pick<DecisionModelQuestionsGroup, "PULSE_ASK_LIMITS" | "PULSE_ASK_QUESTIONS"> {}

/** Every operation of the use. */
export interface PulseModelOperations extends PulseModelConfigOperations, PulseModelAskOperations {}
