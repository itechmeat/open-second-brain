/** The decision model's operations as the end-of-turn ask check passes them, and its cuts. */
import { discoverConfig } from "../../src/core/config.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import {
  closingProse as closingUnderCut,
  openingProse as openingUnderCut,
} from "../../src/core/pulse/ask-prose.ts";

export const PULSE_ASK_MODEL = {
  ...(await openDecisionModel().groups("config", "thresholds", "run", "questions")),
  discoverConfig,
};

const LIMITS = PULSE_ASK_MODEL.PULSE_ASK_LIMITS;

/** The closing prose of an answer under the request's own cut, or another. */
export const closingProse = (message: string, max: number = LIMITS.answerClipChars): string =>
  closingUnderCut(message, max);

/** The head of the owner's message under the request's own cut, or another. */
export const openingProse = (
  message: string | null,
  max: number = LIMITS.promptClipChars,
): string | null => openingUnderCut(message, max);
