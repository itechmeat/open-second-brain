/**
 * The digest reads the work queue for its topic section, and the queue holds
 * the work of the task board. The entry that renders a digest registers that
 * work. This file registers nothing: the digest is then refused by the name
 * of the function before it reads the vault, instead of an answer that folds
 * a board item with the traits of no operation. Once the registration is
 * loaded the same call goes past the check.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";

import { renderDigest } from "../../../src/core/delivery/digest.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { openTopics } from "../../../src/core/topics/index.ts";

type Options = Parameters<typeof renderDigest>[1];

test("a digest is refused by name until the work of the board is registered", async () => {
  const { loadTopicReviewOperations, ...sections } = await openTopics().review();
  const { dreamWorkOperation } = await openDream().queue();
  const missingVault = join(import.meta.dir, "no-such-vault");
  // The window is refused right after the check, so a call that passes it reads no vault either.
  const options = {
    topicReview: { ...sections, ...(await loadTopicReviewOperations()), dreamWorkOperation },
    since: new Date(Number.NaN),
  } as unknown as Options;
  const outcome = (): unknown => {
    try {
      return renderDigest(missingVault, options, join(missingVault, "config.yaml"));
    } catch (error) {
      return error;
    }
  };

  const refusal = outcome();
  expect(refusal).toBeInstanceOf(MissingOperationError);
  expect((refusal as Error).message).toContain("renderDigest");
  expect((refusal as Error).message).toContain("work operations of the board");

  await import("../../../src/core/maintenance/board-dream-work.ts");
  const answered = outcome();
  expect(answered).not.toBeInstanceOf(MissingOperationError);
  expect((answered as Error).message).toContain("must be valid Dates");
});
