/**
 * The steps of a dream pass take the work of the task board from the queue,
 * where the entry that starts the pass registers it. In a process that
 * registered nothing, opening the inputs of the board is refused by the name
 * of the function, instead of a pass that folds a card with the traits of no
 * operation. Once the registration is loaded the same call is answered.
 */
import { expect, test } from "bun:test";

import { boardWorkAnswers } from "../../helpers/board-work-probe.ts";

test("the inputs of the board are refused by name until its work is registered", () => {
  const { before, after } = boardWorkAnswers("inputs");
  expect(before.error).toBe("MissingOperationError");
  expect(before.message).toContain("boardDreamInputs");
  expect(after).toEqual({ error: null, message: "" });
}, 30_000);
