/**
 * The board's own routing rule (change task-board, WP14 14.2; design D8
 * item 3, D26; spec board-dream "Routing candidates follow the board's own
 * rule"). It needs nothing of the topic planner but the topics as
 * `readTopics` folds them, and counts words and topics, never records or
 * sessions: the planner's thresholds stay in the planner.
 *
 *  - {@link routeCandidates}: the topics an unrouted open card is asked
 *    about. A candidate is an active topic (not merged away) this machine
 *    holds at local reach, shared or private alike, whose name, goal or
 *    open milestone titles share at least one word of
 *    {@link BOARD_ROUTE_MIN_WORD} characters or more with the card's
 *    title; ranked by the number of such shared words, then by topic id;
 *    at most {@link BOARD_ROUTE_TOPICS_PER_CARD}. The card's project and
 *    the topic's scope play no part.
 *  - {@link routeSubjects}: every unrouted open card's candidates, the
 *    oldest card first, as `board-route` subjects (`<card id>|<topic id>`).
 *    The producer stops at {@link BOARD_ROUTE_ITEMS_PER_PASS} open items.
 *
 * The words are {@link titleWords}: the runtime segmenter's word segments
 * of the normalised text, with no word list and no rule of one language,
 * so a short word such as "the" never counts by its length alone.
 */

import type { TopicState } from "../topics/fold.ts";
import type { TopicRead } from "../topics/read.ts";
import { openForQuestion } from "./board-item-spec.ts";
import { BOARD_ROUTE_MIN_WORD, BOARD_ROUTE_TOPICS_PER_CARD } from "./constants.ts";
import type { BoardCard } from "./fold-types.ts";
import { titleWords } from "./normalise.ts";

/** The words of `text` of {@link BOARD_ROUTE_MIN_WORD} characters or more. */
function longWords(text: string): ReadonlySet<string> {
  return new Set([...titleWords(text)].filter((word) => [...word].length >= BOARD_ROUTE_MIN_WORD));
}

/** Whether `topic` may be routed to: active and not merged into another topic. */
const routable = (topic: TopicState): boolean =>
  topic.status === "active" && topic.mergedInto === null;

/** The long words of a topic's name, goal and open milestone titles. */
function topicWords(topic: TopicState): ReadonlySet<string> {
  const texts = [
    topic.title,
    topic.goal ?? "",
    ...topic.items
      .filter((item) => item.kind === "milestone" && item.done === undefined)
      .map((item) => item.text),
  ];
  return new Set(texts.flatMap((text) => [...longWords(text)]));
}

/**
 * The topic ids `card` is asked about (see the module docblock): none for
 * a card that is routed already or not open. `vault` names the brain the
 * caller works on; the rule reads only `topics`, folded at local reach
 * (`readTopics`, `readTopicsOf`).
 */
export function routeCandidates(
  vault: string | null,
  card: BoardCard,
  topics: TopicRead,
): string[] {
  void vault;
  if (card.topic !== null || !openForQuestion(card)) return [];
  const words = longWords(card.title);
  if (words.size === 0) return [];
  return [...topics.fold.topics.values()]
    .filter(routable)
    .map((topic) => {
      const theirs = topicWords(topic);
      return { id: topic.id, shared: [...words].filter((word) => theirs.has(word)).length };
    })
    .filter((candidate) => candidate.shared > 0)
    .toSorted((a, b) => b.shared - a.shared || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, BOARD_ROUTE_TOPICS_PER_CARD)
    .map((candidate) => candidate.id);
}

/**
 * The `board-route` subjects of `cards` (see the module docblock): each
 * card's candidates in rank order, the oldest card first (by its creation,
 * then by its id).
 */
export function routeSubjects(
  vault: string | null,
  cards: Iterable<BoardCard>,
  topics: TopicRead,
): string[] {
  return [...cards]
    .toSorted((a, b) => a.createdMs - b.createdMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((card) => routeCandidates(vault, card, topics).map((topic) => `${card.id}|${topic}`));
}
