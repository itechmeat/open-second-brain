/**
 * The page a topic `show` answer carries: the caller that wants a page
 * asks the view, which renders it from the material the topic read gave.
 */

import { DELIVERY_TREATMENT, shapeStoredTextForDelivery } from "../answers/delivery-shaping.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { TOPIC_TEXT_ORIGIN } from "../topics/index.ts";
import type { TopicActionContext, TopicActionInput, TopicShowPage } from "../topics/index.ts";
import { VIEW_STRINGS } from "./i18n.ts";
import { isTopicMainPage } from "../paths/index.ts";
import {
  requireTopicPageOperations,
  type ViewTopicPageOperations,
  type ViewTopicPages,
} from "./ports.ts";
import { topicPages } from "./topic-pages.ts";

/** The Markdown of one topic's page, delivered as the caller's reach allows. */
export function renderTopicShowPage(page: TopicShowPage, topics: ViewTopicPages): string {
  const pages = topicPages(page.storeId, page.read.fold, VIEW_STRINGS, topics, {
    includePrivate: page.includePrivate,
    ...(page.rules !== undefined ? { rules: page.rules } : {}),
  });
  const found = pages.find((p) => p.topic === page.topic.id && isTopicMainPage(p.page));
  const text = found === undefined ? "" : `${found.lines.map((l) => l.text).join("\n")}\n`;
  // Topic text is written by agents: below local reach it is delivered
  // fenced, as every other stored text that agents wrote.
  if (!privateWithheld()) return text;
  return shapeStoredTextForDelivery(text, {
    treatment: DELIVERY_TREATMENT.fenced,
    origin: TOPIC_TEXT_ORIGIN,
  }).text;
}

/** A `show` answer with its page rendered by the view; `topics` is refused by name before the read. */
export function runTopicShowWithPage(
  input: TopicActionInput,
  context: TopicActionContext,
  topics: ViewTopicPageOperations,
): Record<string, unknown> {
  requireTopicPageOperations(topics, "runTopicShowWithPage");
  const shown = topics.runTopicShow(input, context);
  return { ...shown.answer, page: renderTopicShowPage(shown.page, topics) };
}
