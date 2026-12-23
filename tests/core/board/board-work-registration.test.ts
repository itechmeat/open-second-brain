/**
 * The steps of a dream pass take the work of the task board from the queue,
 * where the entry that starts the pass registers it. This file registers
 * nothing: opening the inputs of the board is then refused by the name of
 * the function, instead of a pass that folds a card with the traits of no
 * operation. Once the registration is loaded the same call is answered.
 */
import { expect, test } from "bun:test";

import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";

test("the inputs of the board are refused by name until its work is registered", async () => {
  const { boardDreamInputs } = await openUpkeep().dreamSteps();
  const host = {} as Parameters<typeof boardDreamInputs>[0];
  const source = {} as Parameters<typeof boardDreamInputs>[1];

  const refusal = await boardDreamInputs(host, source).then(
    () => null,
    (error: unknown) => error,
  );
  expect(refusal).toBeInstanceOf(MissingOperationError);
  expect((refusal as Error).message).toContain("boardDreamInputs");

  await import("../../../src/core/maintenance/board-dream-work.ts");
  const inputs = await boardDreamInputs(host, source);
  expect(inputs.boardHost).toBe(host);
  expect(inputs.source).toBe(source);
});
