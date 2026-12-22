/** The production operations of the topic review, and the digest called with them. */
import { renderDigest as render } from "../../src/core/delivery/digest.ts";
import { loadTopicReviewOperations } from "../../src/core/topics/dream-operations.ts";

export const topicReview = await loadTopicReviewOperations();

type DigestArguments = Parameters<typeof render>;

export function renderDigest(
  vault: DigestArguments[0],
  opts: Omit<DigestArguments[1], "topicReview">,
  configPath: DigestArguments[2],
): ReturnType<typeof render> {
  return render(vault, { topicReview, ...opts }, configPath);
}
