/**
 * A dream candidate joins a card only on the same capture (change
 * task-board, WP14 14.1d; design D7.1, D7.3; spec board-dream "A dream
 * candidate joins a card only on the same capture"), through the
 * `board-candidates` apply on the turns read before the pass. Beside
 * `intake.test.ts`, sharing its fixture module (the transcripts) and the
 * queue operations' fixtures.
 */
import { testPlace } from "../../helpers/dream-place.ts";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { readLocal } from "../../../src/core/board/action-writes.ts";
import type { BoardCard } from "../../../src/core/board/fold-types.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { liveRequest, readsOf } from "./fixtures/dream.ts";
import {
  CANDIDATES,
  applyWithReads,
  boardPass,
  fakeAgent,
  itemsOf,
  opsEnv,
  quote,
  writeLog,
  type OpsEnv,
} from "./fixtures/dream-operations.ts";
import type { FixtureTurn } from "./fixtures/intake.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

let env: OpsEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.d.e.cleanup();
  env = undefined;
});

const setup = (prefix: string): OpsEnv => (env = opsEnv(prefix));

/** The cards of this device's board titled `title` (case and spacing as written). */
const titled = (e: OpsEnv, title: string): BoardCard[] =>
  [...readLocal(e.store(), BOARD_TOPICS.foldTopics).fold.cards.values()].filter(
    (c) => c.title.toLowerCase().replace(/\s+/gu, " ").replace(/[.!]$/u, "") === title,
  );

/** The quotes of `card`'s evidence, with their session and whether they were checked. */
const quotesOf = (card: BoardCard) =>
  card.evidence
    .map((ev) => [ev.entry.quote, ev.entry.session, ev.entry.checked] as const)
    .toSorted((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));

/** Offer the logs, let the fake agent answer each item with `answer(item)`, and apply with the reads. */
async function answered(
  e: OpsEnv,
  answer: (item: Record<string, unknown>) => unknown,
): Promise<void> {
  await boardPass(e);
  const handed = await fakeAgent(e, answer);
  for (const h of handed) expect(h.result).toEqual(expect.objectContaining({ status: "accepted" }));
  await applyWithReads(e);
  expect(itemsOf(e).map((i) => i.state)).toEqual(handed.map(() => "finished"));
}

const POLICIES: FixtureTurn[] = [
  {
    role: "user",
    text: "Please renew the house policy and then renew the car policy before Friday",
  },
  { role: "assistant", text: "I will look at both policies" },
];

describe("a dream candidate joins a card only on the same capture (14.1d)", () => {
  test("an apply stopped after its first candidate and run again leaves every candidate once", async () => {
    const e = setup("o2b-dream-intake-resume-");
    writeLog(e, "s-1", [
      { role: "user", text: "Please renew the passport and water the plants every day" },
      { role: "assistant", text: "Both are noted" },
    ]);
    await boardPass(e);
    const both = {
      candidates: [
        { title: "Renew the passport", quotes: [quote(0, "renew the passport")] },
        { title: "Water the plants", quotes: [quote(0, "water the plants every day")] },
      ],
    };
    await fakeAgent(e, () => both);
    const [item] = itemsOf(e);
    // What the first run wrote before it stopped: its first candidate only.
    const reads = await readsOf(e.d);
    dreamWorkOperation(CANDIDATES)!.apply(
      item!,
      { ...item!.answer!, value: { candidates: [both.candidates[0]] } },
      {
        place: testPlace(),
        store: e.store(),
        vault: e.d.e.vault,
        now: Date.now(),
        work: TEST_WORK,
        boardTopics: BOARD_TOPICS,
        boardHost: BOARD_HOST,
        ...(reads === null ? {} : { boardReads: reads }),
      },
    );
    expect(titled(e, "renew the passport").length).toBe(1);
    expect(titled(e, "water the plants").length).toBe(0);
    await applyWithReads(e);
    await applyWithReads(e);
    expect(itemsOf(e)[0]!.state).toBe("finished");
    expect(titled(e, "renew the passport").length).toBe(1);
    expect(titled(e, "water the plants").length).toBe(1);
  });

  test("the same candidate found in two sessions is one card with both quotes", async () => {
    const e = setup("o2b-dream-intake-two-sessions-");
    writeLog(e, "s-1", [{ role: "user", text: "Please remind me to renew the passport soon" }]);
    writeLog(e, "s-2", [{ role: "user", text: "Remember that I must renew the passport now" }]);
    await answered(e, () => ({
      candidates: [{ title: "Renew the passport", quotes: [quote(0, "renew the passport")] }],
    }));
    const cards = titled(e, "renew the passport");
    expect(cards.length).toBe(1);
    expect(quotesOf(cards[0]!)).toEqual([
      ["renew the passport", "s-1", true],
      ["renew the passport", "s-2", true],
    ]);
  });

  test("finding 9 of the fifth acceptance review: the house clause captured live; the candidate quoting it joins that card as evidence, the car clause's candidate stays a separate Inbox candidate, so both requests are on the board", async () => {
    const e = setup("o2b-dream-intake-clauses-");
    const captured = liveRequest(e.d.e.vault, "renew insurance", "renew the house policy", "s-1");
    writeLog(e, "s-1", POLICIES);
    await answered(e, () => ({
      candidates: [
        { title: "renew insurance", quotes: [quote(0, "renew the house policy")] },
        { title: "renew insurance", quotes: [quote(0, "renew the car policy")] },
      ],
    }));
    const cards = titled(e, "renew insurance");
    expect(cards.length).toBe(2);
    const card = cards.find((c) => c.identity === captured)!;
    expect(quotesOf(card)).toEqual([
      ["renew the house policy", "s-1", false],
      ["renew the house policy", "s-1", true],
    ]);
    const other = cards.find((c) => c.identity !== captured)!;
    expect(other.state).toBe("inbox");
    expect(quotesOf(other)).toEqual([["renew the car policy", "s-1", true]]);
  });

  test("the captured card's quote covers both clauses: both candidates overlap it, which is ambiguous, so both stay separate Inbox candidates and the card gains nothing", async () => {
    const e = setup("o2b-dream-intake-both-clauses-");
    const captured = liveRequest(
      e.d.e.vault,
      "renew insurance",
      "renew the house policy and then renew the car policy",
      "s-1",
    );
    writeLog(e, "s-1", POLICIES);
    await answered(e, () => ({
      candidates: [
        { title: "renew insurance", quotes: [quote(0, "renew the house policy")] },
        { title: "renew insurance", quotes: [quote(0, "renew the car policy")] },
      ],
    }));
    const cards = titled(e, "renew insurance");
    expect(cards.length).toBe(3);
    const card = cards.find((c) => c.identity === captured)!;
    expect(quotesOf(card).map(([, , checked]) => checked)).toEqual([false]);
    const separate = cards.filter((c) => c.identity !== captured);
    expect(separate.map((c) => c.state)).toEqual(["inbox", "inbox"]);
    expect(separate.map((c) => quotesOf(c)[0]![0]).toSorted()).toEqual([
      "renew the car policy",
      "renew the house policy",
    ]);
  });

  test("two candidates of one answer with one normalised title whose quotes in one session do not overlap stay two candidates", async () => {
    const e = setup("o2b-dream-intake-said-twice-");
    writeLog(e, "s-1", [
      { role: "user", text: "Please renew the passport when you can" },
      { role: "assistant", text: "Noted" },
      { role: "user", text: "And again: renew the passport, it expires soon" },
    ]);
    await answered(e, () => ({
      candidates: [
        { title: "Renew the passport", quotes: [quote(0, "renew the passport when you can")] },
        { title: "renew the passport!", quotes: [quote(2, "renew the passport, it expires")] },
      ],
    }));
    const cards = titled(e, "renew the passport");
    expect(cards.map((c) => c.state)).toEqual(["inbox", "inbox"]);
  });

  test("two candidates with one normalised title from sessions of different lineage roots are still one card, promoted by the corroboration rule", async () => {
    const e = setup("o2b-dream-intake-corroborated-");
    writeLog(e, "s-1", [{ role: "user", text: "Please renew the passport this month" }]);
    writeLog(e, "s-2", [{ role: "user", text: "I really need to renew the  passport." }]);
    await answered(e, (item) => ({
      candidates: [
        String((item["payload"] as Record<string, unknown>)["session"]) === "s-1"
          ? { title: "Renew the passport", quotes: [quote(0, "renew the passport this month")] }
          : { title: "renew the  passport.", quotes: [quote(0, "renew the  passport")] },
      ],
    }));
    const cards = titled(e, "renew the passport");
    expect(cards.length).toBe(1);
    expect(cards[0]!.state).toBe("todo");
    expect(new Set(cards[0]!.evidence.map((ev) => ev.entry.session))).toEqual(
      new Set(["s-1", "s-2"]),
    );
  });
});
