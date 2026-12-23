/**
 * The digest reads the work queue for its topic section, and the queue holds
 * the work of the task board. The entry that renders a digest registers that
 * work. In a process that registered nothing, the digest is refused by the
 * name of the function before it reads the vault, instead of an answer that
 * folds a board item with the traits of no operation. Once the registration
 * is loaded the same call goes past the check.
 */
import { expect, test } from "bun:test";

import { boardWorkAnswers } from "../../helpers/board-work-probe.ts";

test("a digest is refused by name until the work of the board is registered", () => {
  const { before, after } = boardWorkAnswers("digest");
  expect(before.error).toBe("MissingOperationError");
  expect(before.message).toContain("renderDigest");
  expect(before.message).toContain("work operations of the board");
  expect(after.error).toBe("other");
  expect(after.message).toContain("must be valid Dates");
}, 30_000);
