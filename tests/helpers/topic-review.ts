/** The production operations of the topic review, and the digest called with them. */
import "../../src/core/maintenance/board-dream-work.ts";
import { renderDigest as render } from "../../src/core/delivery/digest.ts";
import { openDream } from "../../src/core/dream/index.ts";
import { openTopics } from "../../src/core/topics/index.ts";

const topics = await openTopics().review();

/** The review group with what its read takes, as the callers of the digest hand it over. */
export const topicReview = {
  ...topics,
  ...(await topics.loadTopicReviewOperations()),
  dreamWorkOperation: (await openDream().queue()).dreamWorkOperation,
};

type DigestArguments = Parameters<typeof render>;

export function renderDigest(
  vault: DigestArguments[0],
  opts: Omit<DigestArguments[1], "topicReview">,
  configPath: DigestArguments[2],
): ReturnType<typeof render> {
  return render(vault, { topicReview, ...opts }, configPath);
}
