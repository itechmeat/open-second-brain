/**
 * What topics read from the dream and hand on as values: the one file of
 * the unit that loads them. A caller awaits a set at the point where it
 * needs it, before it reads or writes anything, and passes it to the
 * operation; an operation called without a member refuses by its name
 * (`requireOperationFacts` of the paths door).
 */

import type { TopicReviewOperations } from "./verdicts.ts";

/** What the topic review needs: the read of the queue whose merge verdicts stand. */
export async function loadTopicReviewOperations(): Promise<TopicReviewOperations> {
  const [{ readDreamWorkAt }, { DREAM_WORK_LIFE_OVER_NOTE }] = await Promise.all([
    import("../dream/queue/queue.ts"),
    import("../dream/queue/constants.ts"),
  ]);
  return { readDreamWorkAt, DREAM_WORK_LIFE_OVER_NOTE };
}
