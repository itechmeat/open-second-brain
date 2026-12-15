/**
 * The page a topic `show` answer carries: the caller that wants a page
 * asks the view, which renders it from the material the topic read gave.
 */

import { DELIVERY_TREATMENT, shapeStoredTextForDelivery } from "../brain/delivery-shaping.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import {
  runTopicShow,
  type TopicActionContext,
  type TopicActionInput,
  type TopicShowPage,
} from "../topics/actions.ts";
import { VIEW_STRINGS } from "./i18n.ts";
import { isTopicMainPage } from "./page-path.ts";
import { topicPages } from "./topic-pages.ts";

const TOPIC_TEXT_ORIGIN = "stored text: agent-authored (topic records)";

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
