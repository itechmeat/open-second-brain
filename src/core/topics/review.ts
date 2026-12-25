/**
 * What the brief and the digest ask the user about topics (spec `topics`
 * "Quiet topic", "Two topics look the same"; task 3.4): the merge
 * proposals and the quiet topics of the configured store, read for the
 * caller of the work running now (a caller below local reach is asked
 * only about shared topics), and their Markdown section. Nothing is
 * written: a proposal is applied only when the user confirms it with the
 * topic tool.
 */

import { SETTING_TOPIC_QUIET_DAYS } from "../store/constants.ts";
import { settingValue } from "../store/fold-settings.ts";
import { configuredStore } from "../store/read/store-entities.ts";
import { reviewTopics, type TopicReview } from "./plan.ts";
import { readTopics, readTopicsOf } from "./read.ts";
import {
  standingMergeHints,
  TOPIC_REVIEW_MEMBERS,
  type TopicReviewOperations,
  sharedSettingsOf,
} from "./verdicts.ts";
import type { TopicFold } from "./fold.ts";
import { requireOperationFacts } from "../paths/index.ts";
import { plainText } from "../text/index.ts";

export interface TopicReviewRead {
  readonly review: TopicReview;
  readonly fold: TopicFold;
  /** The topics or the hints about them could not be read in full: nothing is asked. */
  readonly incomplete?: true;
}

/** The review of the store the machine config at `configPath` names; `null` without one. */
export function readTopicReview(
  nowMs: number,
  configPath: string | undefined,
  operations: TopicReviewOperations,
): TopicReviewRead | null {
  requireOperationFacts(operations, TOPIC_REVIEW_MEMBERS, "the topic review");
  const store = configuredStore(configPath);
  if (store !== null && !store.partitions.has("shared")) return null;
  const read = store === null ? readTopics(configPath) : readTopicsOf(store);
  const { fold, unreadable } = read;
  // A fold over a partial read may miss topics: nothing is asked from it.
  const unasked = { review: { merges: [], quiet: [] }, fold, incomplete: true } as const;
  if (unreadable.length > 0) return unasked;
  if (store === null) return null;
  const quietDays = settingValue(sharedSettingsOf(store), SETTING_TOPIC_QUIET_DAYS) as number;
  // The merge hints that stand in the dream work queue (`topic-same`).
  const hints = standingMergeHints(store.root, read.partitions, operations);
  if (hints === null) return unasked;
  return { review: reviewTopics(fold, nowMs, quietDays, hints), fold };
}

/**
 * The `## Topics` section of a digest or brief; empty when there is nothing to ask,
 * and one line when the topics or the hints about them could not be read in full.
 */
export function renderTopicReview(read: TopicReviewRead | null): string {
  if (read === null) return "";
  const { review, fold } = read;
  if (read.incomplete === true) {
    return [
      "## Topics",
      "",
      "- The topics or the merge hints about them could not be read in full, so nothing is asked about them. Run `o2b brain doctor`.",
      "",
    ].join("\n");
  }
  if (review.merges.length === 0 && review.quiet.length === 0) return "";
  // One line per title: a title is caller text and must not open a new block.
  const title = (id: string): string => plainText(fold.topics.get(id)?.title ?? id);
  const lines = ["## Topics", ""];
  for (const merge of review.merges) {
    const [a, b] = merge.topics;
    const judged =
      merge.judged === undefined
        ? ""
        : ` A decision model judged them ${merge.judged === "same" ? "the same subject" : "different subjects"}.`;
    lines.push(
      `- These topics look like one: "${title(a)}" and "${title(b)}".${judged} To merge them: ` +
        `\`o2b topic merge ${b} --into ${a}\`.`,
    );
  }
  for (const quiet of review.quiet) {
    lines.push(
      `- "${title(quiet.topic)}" has had no news for ${quiet.days} days. Keep it, put it on hold, ` +
        `mark it done or close it: \`o2b topic status ${quiet.topic} <active|on-hold|done|closed>\`.`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
