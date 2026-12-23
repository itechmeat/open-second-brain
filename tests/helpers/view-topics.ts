/**
 * The functions of the door of the human view that take operations of the topics, with
 * those operations bound as production fills them, for tests that call the
 * functions themselves; and the names of the topic pages from the same door.
 */
import { openTopics } from "../../src/core/topics/index.ts";
import type { TopicActionContext, TopicActionInput } from "../../src/core/topics/index.ts";
import { openView } from "../../src/core/view/index.ts";

const accept = await openView().accept();
const topicShow = await openView().topicPage();
const topics = await openTopics().groups("fold", "pages", "show", "viewWriter");

export const { projectHubNames, topicArchivePath, topicFolders, topicPagePath } = topics;

type Args<F extends (...args: never[]) => unknown> = Parameters<F>;

export function runTopicShowWithPage(
  input: TopicActionInput,
  context: TopicActionContext = {},
): Record<string, unknown> {
  return topicShow.runTopicShowWithPage(input, context, topics);
}

export function keptLargeEdit(
  store: Args<typeof accept.keptLargeEdit>[0],
  page: string,
  now?: () => number,
): ReturnType<typeof accept.keptLargeEdit> {
  return accept.keptLargeEdit(store, page, topics, now);
}

export function applyLargeEdit(
  store: Args<typeof accept.applyLargeEdit>[0],
  page: string,
  id: string,
  options: Args<typeof accept.applyLargeEdit>[4],
): ReturnType<typeof accept.applyLargeEdit> {
  return accept.applyLargeEdit(store, page, id, topics, options);
}
