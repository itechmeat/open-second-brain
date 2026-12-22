/**
 * The task the dream worker gives a session it starts (change
 * `dream-launched-agent`, design D2). The marker of such a session, the
 * names of its credentials and the names of its tools are kernel facts
 * (`src/core/paths/session-adapter.ts`). And the canary work a check of the
 * agent asks such a session.
 */

import {
  DREAM_WORK_ANSWER,
  DREAM_WORK_FINISH,
  DREAM_WORK_TAKE,
  dreamSessionLine,
} from "../../paths/index.ts";
import { dreamWorkOperation, registerDreamWorkOperation } from "./operations.ts";

/**
 * The fixed task of a dream session: the session line, then one
 * paragraph. It names no file, no tool but the three and no user data.
 * `batch` above 1 is the batch protocol (several items per take, one
 * answer call for them); 1 is the one-item task, word for word.
 */
export function dreamSessionTask(run: string, batch = 1): string {
  if (batch > 1) {
    return (
      `${dreamSessionLine(run)}\n` +
      "You answer work items of Open Second Brain's dream queue, several at a time, using only " +
      `the tools ${DREAM_WORK_TAKE}, ${DREAM_WORK_ANSWER} and ${DREAM_WORK_FINISH}. Call ` +
      `${DREAM_WORK_TAKE}: it returns up to ${batch} items. For each item, read its question ` +
      "and payload and produce the answer in its answer shape, judging each item on its own. " +
      `Then call ${DREAM_WORK_ANSWER} once with \`answers\`, one entry per item with the ` +
      "item's id and generation and your answer, and the name of the model you are. If an " +
      `answer is refused, correct it once. Repeat until ${DREAM_WORK_TAKE} returns no item, ` +
      `then call ${DREAM_WORK_FINISH} and stop. ` +
      "Do not use any other tool, do not read or write files, do not ask questions."
    );
  }
  return (
    `${dreamSessionLine(run)}\n` +
    "You answer work items of Open Second Brain's dream queue, one at a time, using only the " +
    `tools ${DREAM_WORK_TAKE}, ${DREAM_WORK_ANSWER} and ${DREAM_WORK_FINISH}. Call ` +
    `${DREAM_WORK_TAKE}. For the item it returns, read the question and the payload, produce ` +
    "the answer in the given answer shape, and call " +
    `${DREAM_WORK_ANSWER} with the item's id and generation, your answer and the name of the ` +
    "model you are. If the answer is refused, correct it once. Repeat until " +
    `${DREAM_WORK_TAKE} returns no item, then call ${DREAM_WORK_FINISH} and stop. ` +
    "Do not use any other tool, do not read or write files, do not ask questions."
  );
}

// ----- The canary work of an agent check -------------------------------------

export const AGENT_CHECK_OPERATION = "agent-check";
export const CANARY_WORD = "canary";
export const CANARY_OPTIONS = ["red", "blue", "green"] as const;
export const CANARY_CHOICE = "blue";

/**
 * Register the canary operation a check of the agent asks (`agent-check.ts`).
 * It is here, in a file every session's server loads, because that server
 * answers a check too and needs nothing else of it. Registered already, it
 * is left as it is.
 */
export function registerAgentCheckWork(): void {
  if (dreamWorkOperation(AGENT_CHECK_OPERATION) !== undefined) return;
  registerDreamWorkOperation({
    name: AGENT_CHECK_OPERATION,
    closedPredecessor: "release",
    validate(answer, item) {
      if (item.body.payload["kind"] === "closed") {
        return answer.value === CANARY_CHOICE ? null : `the answer is ${CANARY_CHOICE}`;
      }
      return typeof answer.text === "string" && answer.text.toLowerCase().includes(CANARY_WORD)
        ? null
        : `the answer is the word ${CANARY_WORD}`;
    },
    currentInput: (item) => ({ input_hash: item.body.input_hash }),
    apply: () => [],
  });
}
