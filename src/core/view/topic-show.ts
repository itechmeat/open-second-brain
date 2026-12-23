/**
 * The page a topic `show` answer carries: the caller that wants a page
 * asks the view, which renders it from the material the topic read gave.
 */

import { DELIVERY_TREATMENT, shapeStoredTextForDelivery } from "../brain/delivery-shaping.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { runTopicShow } from "../topics/actions.ts";
import { TOPIC_TEXT_ORIGIN } from "../topics/constants.ts";
import type { TopicActionContext, TopicActionInput, TopicShowPage } from "../topics/index.ts";
import { VIEW_STRINGS } from "./i18n.ts";
import { isTopicMainPage } from "./page-path.ts";
import { topicPages } from "./topic-pages.ts";

/** The Markdown of one topic's page, delivered as the caller's reach allows. */
export function renderTopicShowPage(page: TopicShowPage): string {
  const pages = topicPages(page.storeId, page.read.fold, VIEW_STRINGS, {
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

/** A `show` answer with its page rendered by the view. */
export function runTopicShowWithPage(
  input: TopicActionInput,
  context: TopicActionContext = {},
): Record<string, unknown> {
  const shown = runTopicShow(input, context);
  return { ...shown.answer, page: renderTopicShowPage(shown.page) };
}
