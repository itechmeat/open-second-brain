/**
 * The board's own routing rule (task-board WP14 14.2; design D8 item 3,
 * D26; spec board-dream "Routing candidates follow the board's own
 * rule"; lead ruling on the report of WP14's third part, part B points 2
 * and 4): `routeCandidates` reads the active topics this machine holds at
 * local reach, shared and private alike, and pairs a card with those
 * whose name, goal or open milestone titles share a word of
 * `BOARD_ROUTE_MIN_WORD` characters or more with its normalised title;
 * the words of a title are the runtime segmenter's, with no word list.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";

import { readLocal } from "../../../src/core/board/action-writes.ts";
import {
  BOARD_ROUTE_ITEMS_PER_PASS,
  BOARD_ROUTE_MIN_WORD,
  BOARD_ROUTE_TOPICS_PER_CARD,
} from "../../../src/core/board/constants.ts";
import { titleWords } from "../../../src/core/board/normalise.ts";
import { routeCandidates } from "../../../src/core/board/route-candidates.ts";
import { readTopicsOf } from "../../../src/core/topics/read.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { wordsOutsideLatin } from "../../helpers/unicode-samples.ts";
import { ok } from "./fixtures/actions.ts";
import {
  boardPass,
  fakeAgent,
  itemsOf,
  opsEnv,
  ROUTE,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import { card, milestone, topic, topicStatus } from "./fixtures/projection.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): OpsEnv => (env = opsEnv(prefix));

/** The card of this device's board whose identity is `identity`. */
const cardOf = (e: OpsEnv, identity: string) =>
  [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].find(
    (c) => c.identity === identity,
  )!;

/** The topics `routeCandidates` gives the card `identity`, read now. */
const candidatesOf = (e: OpsEnv, identity: string) =>
  routeCandidates(e.d.e.vault, cardOf(e, identity), readTopicsOf(e.store()));

/** The open route items' subjects, sorted. */
const openRoutes = (e: OpsEnv) =>
  itemsOf(e, ROUTE)
    .filter((i) => i.state !== "finished" && i.state !== "closed")
    .map((i) => i.body.subject)
    .toSorted();

describe("the constants (design D26)", () => {
  test("a word of four characters or more, three topics a card, twenty items a pass", () => {
    expect([BOARD_ROUTE_MIN_WORD, BOARD_ROUTE_TOPICS_PER_CARD, BOARD_ROUTE_ITEMS_PER_PASS]).toEqual(
      [4, 3, 20],
    );
  });
});

describe("the words of a title (part B point 2)", () => {
  test("the normalised title's word segments, as the runtime's segmenter cuts them, with no word list: one word, digits only, punctuation only, and a script written without spaces", () => {
    expect([...titleWords("Fix the Parser crash!")]).toEqual(["fix", "the", "parser", "crash"]);
    expect([...titleWords("Parser")]).toEqual(["parser"]);
    expect([...titleWords("2026")]).toEqual(["2026"]);
    expect([...titleWords("!!! ...")]).toEqual([]);
    expect([...titleWords("")]).toEqual([]);
    // The same word twice is one word.
    expect([...titleWords("water water plants")]).toEqual(["water", "plants"]);
    // Seven ideographs from U+4E00, a script written without word spaces.
    const unspaced = wordsOutsideLatin(1, 7, "ideograph", 0x4e00)[0]!;
    const cut = [...titleWords(unspaced)];
    expect(cut.length).toBeGreaterThan(1);
    expect(cut.join("")).toBe(unspaced);
  });
});

describe("routeCandidates (14.2)", () => {
  test("a card 'fix the parser crash' and the topics 'parser rewrite', 'crash reports' and 'garden': the first two, ranked by the number of shared words, then by topic id", () => {
    const e = setup("o2b-route-rank-");
    const c = card(e.d.e.vault, "fix the parser crash");
    const parser = topic("parser rewrite", "personal");
    const crash = topic("crash reports", "personal");
    topic("garden", "personal");
    expect(candidatesOf(e, c)).toEqual([parser, crash].toSorted());
    // Two shared words rank first, whatever the ids.
    const both = topic("parser crash triage", "personal");
    expect(candidatesOf(e, c)[0]).toBe(both);
  });

  test("'renew the passport' and 'parser rewrite' give none: no shared word of four characters or more; 'the' never counts", () => {
    const e = setup("o2b-route-none-");
    const c = card(e.d.e.vault, "renew the passport");
    topic("parser rewrite", "personal");
    topic("the plan", "personal");
    expect(candidatesOf(e, c)).toEqual([]);
  });

  test("the active topics this machine holds at local reach, shared and private alike; their goal and open milestone titles count, a done milestone's title does not; a topic done, closed, on hold, waiting or blocked is never a candidate", () => {
    const e = setup("o2b-route-active-");
    // "oak" has three characters: it never counts; "bench" and "planks" do.
    const c = card(e.d.e.vault, "Order the oak planks for the bench");
    const shared = topic("Workshop", "personal");
    runTopicAction(
      { action: "goal", topic: shared, goal: "Build the oak bench", authority: "human" },
      { humanRequest: true },
    );
    const own = topic("Purchases", "personal", true);
    milestone(own, "m1", "Planks for the shelf");
    const finished = topic("Timber", "personal");
    milestone(finished, "m2", "Planks for the deck");
    runTopicAction(
      {
        action: "record",
        topic: finished,
        kind: "milestone-done",
        fields: { milestone: "m2" },
        authority: "human",
      },
      { humanRequest: true },
    );
    const ended = ["done", "closed", "on-hold", "waiting", "blocked"].map((status) => {
      const t = topic(`Oak planks ${status}`, "personal");
      topicStatus(t, status);
      return t;
    });
    expect(candidatesOf(e, c)).toEqual([shared, own].toSorted());
    expect(candidatesOf(e, c)).not.toContain(finished);
    for (const t of ended) expect(candidatesOf(e, c)).not.toContain(t);
  });

  test("at most three topics a card, the most shared words first", () => {
    const e = setup("o2b-route-three-");
    const c = card(e.d.e.vault, "Parser crash triage report");
    const topics = [
      topic("Parser crash triage report", "personal"),
      topic("Parser crash triage", "personal"),
      topic("Parser crash", "personal"),
      topic("Parser", "personal"),
      topic("Report", "personal"),
    ];
    expect(candidatesOf(e, c)).toEqual(topics.slice(0, BOARD_ROUTE_TOPICS_PER_CARD));
  });

  test("a card already routed, or not open, has no candidate", () => {
    const e = setup("o2b-route-routed-");
    const routed = card(e.d.e.vault, "Rewrite the parser module");
    const closed = card(e.d.e.vault, "Rewrite the parser tests");
    const t = topic("Parser rewrite", "personal");
    ok(e.d.e.vault, { action: "close", id: closed, reason: "done" });
    expect(candidatesOf(e, routed)).toEqual([t]);
    ok(e.d.e.vault, { action: "edit", id: routed, topic: t });
    expect(candidatesOf(e, routed)).toEqual([]);
    expect(candidatesOf(e, closed)).toEqual([]);
  });
});

describe("route items in the pass (14.2)", () => {
  test(`at most ${BOARD_ROUTE_ITEMS_PER_PASS} route items are open after a pass, the oldest cards first; the next pass after answers asks the rest`, async () => {
    const e = setup("o2b-route-bound-");
    const t = topic("Parser rewrite", "personal");
    const start = Date.now();
    const cards: string[] = [];
    for (let i = 0; i < BOARD_ROUTE_ITEMS_PER_PASS + 3; i++) {
      setSystemTime(new Date(start + i * 1000));
      cards.push(card(e.d.e.vault, `Parser case ${i}`));
    }
    setSystemTime(new Date(start + 60_000));
    await boardPass(e);
    const subject = (identity: string) => `${cardOf(e, identity).id}|${t}`;
    expect(openRoutes(e)).toEqual(
      cards.slice(0, BOARD_ROUTE_ITEMS_PER_PASS).map(subject).toSorted(),
    );
    await boardPass(e);
    expect(itemsOf(e, ROUTE).length).toBe(BOARD_ROUTE_ITEMS_PER_PASS);
    await fakeAgent(e, () => "no", [ROUTE]);
    await boardPass(e);
    expect(openRoutes(e)).toEqual(cards.slice(BOARD_ROUTE_ITEMS_PER_PASS).map(subject).toSorted());
  });

  test("a pair answered no is not asked again while neither the card's title nor the topic's name changes, and is asked again after either changes", async () => {
    const e = setup("o2b-route-no-");
    const c = card(e.d.e.vault, "Rewrite the parser module");
    const t = topic("Parser rewrite", "personal");
    await boardPass(e);
    await fakeAgent(e, () => "no", [ROUTE]);
    await boardPass(e);
    await boardPass(e);
    expect(itemsOf(e, ROUTE).map((i) => i.state)).toEqual(["finished"]);
    expect(cardOf(e, c).topic).toBeNull();
    // The topic's goal changes: not its name, not asked again.
    runTopicAction(
      { action: "goal", topic: t, goal: "A faster parser", authority: "human" },
      { humanRequest: true },
    );
    await boardPass(e);
    expect(openRoutes(e)).toEqual([]);
    // The topic's name changes: asked again.
    runTopicAction(
      { action: "rename", topic: t, title: "Parser rewrite in Rust", authority: "human" },
      { humanRequest: true },
    );
    await boardPass(e);
    expect(openRoutes(e)).toEqual([`${cardOf(e, c).id}|${t}`]);
    await fakeAgent(e, () => "no", [ROUTE]);
    await boardPass(e);
    // The card's title changes: asked again.
    ok(e.d.e.vault, { action: "edit", id: c, title: "Rewrite the parser module today" });
    await boardPass(e);
    expect(openRoutes(e)).toEqual([`${cardOf(e, c).id}|${t}`]);
    expect(itemsOf(e, ROUTE).length).toBe(3);
  });
});
