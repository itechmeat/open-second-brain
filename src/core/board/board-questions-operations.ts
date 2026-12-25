/**
 * The board's two closed questions of the dream work queue (change
 * task-board, WP14; design D8 items 2 and 3, "One terminal path", L1,
 * L7): `board-same` (are two open cards the same work) and `board-route`
 * (does a card belong to an active topic). Both register an `ask` with no
 * `use`: only the launched agent answers them.
 *
 *  - **Production** ({@link offerBoardQuestions}, the board step's
 *    `questions` part, on the dream owner's device). `board-same`: two
 *    open cards (Inbox included, design D7 item 5) of one project, or both
 *    without one, whose title words ({@link titleWords}) hold at least
 *    {@link BOARD_SAME_WORD_SHARE} of the longer title's words in common,
 *    the oldest pair first (a pair's age is its newer card's); a pass
 *    examines at most {@link BOARD_SAME_PAIRS_PER_PASS} pairs, going on after
 *    the last pair the pass before it examined, kept in this device's scan
 *    ledger (review of WP14, ruling 9). `board-route`:
 *    {@link routeSubjects}. Each operation stops once
 *    {@link BOARD_SAME_ITEMS_PER_PASS} or {@link BOARD_ROUTE_ITEMS_PER_PASS}
 *    of its items of this device are open. A pair already answered (or
 *    acknowledged) has a finished item under the same input and is not
 *    asked again until a title (or the topic's name) changes. Nothing is
 *    produced while this device's board or the queue is not read whole,
 *    and no route while the topics are not. `board.capture` plays no part:
 *    these ask about cards that exist.
 *  - **Serve.** The stored payload names the cards and the topic by id and
 *    identity only; the titles and the topic's goal are read on the
 *    producing device when the item is handed (`boardQuestionServed`), and
 *    nothing is served for an input that changed.
 *  - **Recheck.** `currentInput` builds the item again through
 *    `boardItemSpec` with the queue context's store: a changed card or
 *    topic, or another device than the one the payload names, answers
 *    `null` (cancelled, no successor); a board read that is not whole
 *    answers `unavailable`.
 *  - **Apply.** On the producing device, against the cards and the topic as
 *    they are now: `same` writes a merge proposal on both cards, never a
 *    merge; a route's `yes` sets the card's topic with `rule: routed`, and
 *    nothing else of it. A card or topic changed or closed since the
 *    question ends the item `rejected:stale` with nothing written; an
 *    item of another device ends `rejected:other-device`.
 */

import type {
  DreamPlace,
  DreamWorkAnswer,
  DreamWorkContext,
  DreamWorkInput,
  DreamWorkItem,
  DreamWorkOperation,
} from "../dream/index.ts";
import { requireBoardHost, requirePolicyOperations } from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readLocal, seenFor } from "./action-writes.ts";
import {
  BOARD_ROUTE_OPERATION,
  BOARD_SAME_OPERATION,
  BOARD_TOPIC_READS,
  boardItemSpec,
  boardQuestionServed,
  openForQuestion,
  PRODUCE_DREAM,
  produceBoardItem,
  requireBoardDream,
  requireDreamWork,
  boardTopicsOf,
  requireBoardWorkDeps,
  subjectParts,
  type BoardDreamFunctions,
  type BoardItemRead,
  type BoardItemRequest,
  type BoardWorkDeps,
  type BoardTopicReads,
} from "./board-item-spec.ts";
import {
  BOARD_ROUTE_ITEMS_PER_PASS,
  BOARD_SAME_ITEMS_PER_PASS,
  BOARD_SAME_PAIRS_PER_PASS,
  BOARD_SAME_WORD_SHARE,
  CARD_EDIT_KIND,
  CARD_PROPOSAL_KIND,
  RULE_ROUTED,
} from "./constants.ts";
import type { BoardCard } from "./fold-types.ts";
import { groupOfRecord } from "./heads.ts";
import { titleWords } from "./normalise.ts";
import { sameProject } from "./project.ts";
import { boardHeld } from "./read.ts";
import { routeSubjects } from "./route-candidates.ts";
import { readScanLedger, writeScanLedger } from "./scan-ledger.ts";
import { writeBoardRecords, type BoardWrite } from "./write.ts";

/** The questions the launched agent is shown. */
export const BOARD_SAME_QUESTION =
  "Are these two cards of one board the same piece of work? Answer `same` or `different`.";
export const BOARD_ROUTE_QUESTION = "Does the card belong to the topic? Answer `yes` or `no`.";

/** Why a closed answer does not fit the item's options, or `null`. */
function choiceRejection(answer: { readonly value?: unknown }, item: DreamWorkItem): string | null {
  const value = answer.value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the answer must be an object";
  }
  const choice = (value as Record<string, unknown>)["choice"];
  const options = item.body.answer_schema["options"];
  if (typeof choice !== "string" || !Array.isArray(options) || !options.includes(choice)) {
    return "the choice is not one of the item's options";
  }
  return null;
}

/** The item's input as the store holds it now (see the module docblock). */
function currentInput(item: DreamWorkItem, context: DreamWorkContext): DreamWorkInput | null {
  const { dreamWorkInputHash } = requireDreamWork(context.work, "board question input");
  const topics = boardTopicsOf(context, "board question input");
  if (item.body.payload["device"] !== context.store.device) return null;
  // A read that cannot be made now is no subject gone (review of WP14, ruling 8).
  if (privateWithheld() || !boardHeld(context.store)) {
    return { unavailable: true, input_hash: item.body.input_hash };
  }
  const built = boardItemSpec(context.store, item.body.operation, item.body.subject, topics);
  if (built === null) return null;
  if ("unavailable" in built) return { unavailable: true, input_hash: item.body.input_hash };
  return dreamWorkInputHash(built.input) === item.body.input_hash
    ? { input_hash: item.body.input_hash }
    : null;
}

/** What the launched agent is handed for a question: its titles read now, on the producing device. */
async function serveQuestion(
  item: DreamWorkItem,
  context: DreamWorkContext,
): Promise<Readonly<Record<string, unknown>> | null> {
  const work = requireDreamWork(context.work, "board question serve");
  const topics = boardTopicsOf(context, "board question serve");
  if (item.body.payload["device"] !== context.store.device) return null;
  return boardQuestionServed(
    context.store,
    item.body.operation,
    item.body.subject,
    item.body.input_hash,
    work,
    topics,
  );
}

/** The chosen option of a closed answer. */
const choiceOf = (answer: DreamWorkAnswer): string =>
  String((answer.value as Record<string, unknown> | undefined)?.["choice"] ?? "");

/**
 * Write `writes` on `channel` (`queue`, or `rule` for a record that names
 * its rule); the ids written. A refusal throws: the item stays accepted.
 */
function write(
  context: DreamWorkContext,
  writes: BoardWrite[],
  channel: "queue" | "rule" = "queue",
): string[] {
  const written = writeBoardRecords(context.vault, writes, {
    channel,
    store: context.store,
    configPath: context.place.configPath,
    foldTopics: boardTopicsOf(context, "board question apply").foldTopics,
    boardHost: requireBoardHost(context.boardHost, "board question apply", ["agentName"]),
  });
  if ("refused" in written) throw new Error(`board question: ${written.refused}`);
  return written.written.map((done) => done.record.id);
}

/**
 * The apply of `operation`: the device and the input checked again, then
 * `act` with the cards of the subject; `rejected:<reason>` otherwise.
 */
function applyOf(
  { rejected }: BoardWorkDeps,
  act: (item: DreamWorkItem, answer: DreamWorkAnswer, context: DreamWorkContext) => string[],
) {
  return (item: DreamWorkItem, answer: DreamWorkAnswer, context: DreamWorkContext): string[] => {
    requireBoardHost(context.boardHost, "board question apply", ["agentName"]);
    boardTopicsOf(context, "board question apply");
    if (item.body.payload["device"] !== context.store.device) return [rejected("other-device")];
    const input = currentInput(item, context);
    // A board read that is not whole: not the answer's fault, applied again later.
    if (input?.unavailable === true) throw new Error("the board is not read whole");
    if (input === null) return [rejected("stale")];
    return act(item, answer, context);
  };
}

/** The `board-same` operation, its terminal effect spelled by `rejected`. */
export function boardSameOperation(deps: BoardWorkDeps): DreamWorkOperation {
  requireBoardWorkDeps(deps, "boardSameOperation");
  return {
    name: BOARD_SAME_OPERATION,
    closedPredecessor: "release",
    deviceBound: true,
    checksInputItself: true,
    serve: serveQuestion,
    ask: { question: BOARD_SAME_QUESTION, answer: "choice" },
    validate: choiceRejection,
    currentInput,
    apply: applyOf(deps, (item, answer, context) => {
      if (choiceOf(answer) !== "same") return [];
      const [a, b] = subjectParts(item.body.subject)!;
      return write(context, [
        { kind: CARD_PROPOSAL_KIND, body: { card: a, proposal: "merge", into: b, seen: {} } },
        { kind: CARD_PROPOSAL_KIND, body: { card: b, proposal: "merge", into: a, seen: {} } },
      ]);
    }),
  };
}

/** The `board-route` operation, its terminal effect spelled by `rejected`. */
export function boardRouteOperation(deps: BoardWorkDeps): DreamWorkOperation {
  requireBoardWorkDeps(deps, "boardRouteOperation");
  return {
    name: BOARD_ROUTE_OPERATION,
    closedPredecessor: "release",
    deviceBound: true,
    checksInputItself: true,
    serve: serveQuestion,
    ask: { question: BOARD_ROUTE_QUESTION, answer: "choice" },
    validate: choiceRejection,
    currentInput,
    apply: applyOf(deps, (item, answer, context) => {
      if (choiceOf(answer) !== "yes") return [];
      const [cardId, topic] = subjectParts(item.body.subject)!;
      const local = readLocal(
        context.store,
        boardTopicsOf(context, "board question apply").foldTopics,
      );
      const card = local.fold.cards.get(cardId)!;
      const body = { card: card.id, topic, rule: RULE_ROUTED };
      const groups = groupOfRecord(CARD_EDIT_KIND, body);
      return write(
        context,
        [{ kind: CARD_EDIT_KIND, body: { ...body, seen: seenFor(local, card, groups) } }],
        "rule",
      );
    }),
  };
}

/** Order two strings by their code units. */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The `board-same` subjects of `cards` (see the module docblock): every
 * pair of open cards of one project whose title words hold enough in
 * common, the oldest pair first, then by subject. A title with no word
 * pairs with nothing.
 */
export function sameSubjects(cards: Iterable<BoardCard>): string[] {
  const open = [...cards]
    .filter(openForQuestion)
    .map((card) => ({ card, words: titleWords(card.title) }))
    .filter(({ words }) => words.size > 0);
  const pairs: Array<{ subject: string; ageMs: number }> = [];
  for (let i = 0; i < open.length; i += 1) {
    for (let j = i + 1; j < open.length; j += 1) {
      const a = open[i]!;
      const b = open[j]!;
      if (!sameProject(a.card.project, b.card.project)) continue;
      const shared = [...a.words].filter((word) => b.words.has(word)).length;
      if (shared < BOARD_SAME_WORD_SHARE * Math.max(a.words.size, b.words.size)) continue;
      pairs.push({
        subject: [a.card.id, b.card.id].toSorted(byText).join("|"),
        ageMs: Math.max(a.card.createdMs, b.card.createdMs),
      });
    }
  }
  return pairs
    .toSorted((x, y) => x.ageMs - y.ageMs || byText(x.subject, y.subject))
    .map((pair) => pair.subject);
}

/**
 * The pairs of `pairs` (the oldest first) a pass examines (review of WP14,
 * ruling 9): every pair when there are no more than `bound`; otherwise
 * `bound` of them from the one after `after` (the last pair the pass before
 * examined; from the oldest when it is no pair any more), round to the
 * oldest.
 */
export function samePairsToExamine(
  pairs: ReadonlyArray<string>,
  after: string | undefined,
  bound: number,
): string[] {
  if (pairs.length <= bound) return [...pairs];
  const start = after === undefined ? 0 : pairs.indexOf(after) + 1;
  return [...pairs.slice(start), ...pairs.slice(0, start)].slice(0, bound);
}

/**
 * Produce the items of `operation` for `subjects`, in order, until `bound`
 * items of it from this device are open; how many were produced, and the
 * last subject examined.
 */
function offerSubjects(
  store: StoreHandle,
  at: Pick<BoardItemRequest, "vault" | "place" | "dream" | "topics">,
  operation: string,
  subjects: ReadonlyArray<string>,
  bound: number,
  read: BoardItemRead & { readonly queue: NonNullable<BoardItemRead["queue"]> },
): { readonly produced: number; readonly last: string | undefined } {
  let open = [...read.queue.items.values()].filter(
    (item) =>
      item.body.operation === operation &&
      item.record.device === store.device &&
      item.state !== "finished" &&
      item.state !== "closed",
  ).length;
  let produced = 0;
  let last: string | undefined;
  for (const subject of subjects) {
    if (open >= bound) break;
    last = subject;
    if (produceBoardItem(store, { ...at, operation, subject, read }).status === "produced") {
      produced += 1;
      open += 1;
    }
  }
  return { produced, last };
}

/**
 * The board step's `questions` part (see the module docblock): the
 * `board-same` and `board-route` items of this device's board, on the
 * dream owner's device; how many were produced. Nothing below local reach
 * or where the private partition is not held, before anything is read;
 * otherwise reads the board, the topics and the queue once.
 */
export function offerBoardQuestions(input: {
  readonly vault: string | null;
  readonly place: DreamPlace;
  readonly store: StoreHandle;
  readonly dream: Pick<BoardDreamFunctions, (typeof PRODUCE_DREAM)[number]>;
  readonly topics: BoardTopicReads;
}): { readonly produced: number } {
  const dream = requireBoardDream(input.dream, "offerBoardQuestions", PRODUCE_DREAM);
  requirePolicyOperations(input.topics, BOARD_TOPIC_READS, "offerBoardQuestions");
  const { vault, store } = input;
  const at = { vault, place: input.place, dream, topics: input.topics };
  if (privateWithheld() || !boardHeld(store)) return { produced: 0 };
  const local = readLocal(store, input.topics.foldTopics);
  if (local.incomplete.length > 0) return { produced: 0 };
  const queue = dream.readDreamWork(store);
  if (queue.unreadable.length > 0) return { produced: 0 };
  const topics = input.topics.readTopicsOf(store);
  const cards = local.fold.cards;
  const read = { cards, topics, queue };
  // The pairs this pass examines, and its place kept for the next (ruling 9).
  const pairs = sameSubjects(cards.values());
  const ledger = readScanLedger(store.storeId);
  const same = offerSubjects(
    store,
    at,
    BOARD_SAME_OPERATION,
    samePairsToExamine(pairs, ledger.sameAfter, BOARD_SAME_PAIRS_PER_PASS),
    BOARD_SAME_ITEMS_PER_PASS,
    read,
  );
  const place =
    pairs.length > BOARD_SAME_PAIRS_PER_PASS ? (same.last ?? ledger.sameAfter) : undefined;
  if (place !== ledger.sameAfter && ledger.warning === undefined) {
    const { sameAfter: _kept, ...rest } = ledger;
    writeScanLedger(store.storeId, place === undefined ? rest : { ...rest, sameAfter: place });
  }
  let produced = same.produced;
  if (topics.unreadable.length === 0) {
    produced += offerSubjects(
      store,
      at,
      BOARD_ROUTE_OPERATION,
      routeSubjects(vault, cards.values(), topics),
      BOARD_ROUTE_ITEMS_PER_PASS,
      read,
    ).produced;
  }
  return { produced };
}
