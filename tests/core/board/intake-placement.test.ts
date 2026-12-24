/**
 * The Inbox intake after the review of WP8: where candidates land and what
 * the answer says (task-board WP8; design D7.1, D7.2, D7.3, D29 I2; spec
 * board-inbox "A repeat in an independent session corroborates", "Exact
 * repeats collapse", "Generated text is never a source").
 *
 *  - A user's own promise counts like a request (lead ruling A.2).
 *  - An echo is refused per candidate (finding 4): it is named in
 *    `skipped`, and the other candidates are placed as if it were absent.
 *  - A refused promotion still names what was written; an evidence record
 *    the card already holds is not written again, and a candidate whose
 *    card already exists creates none (finding 6).
 *  - `placed` says how each item landed (finding 8).
 *  - A title that normalises to nothing joins nothing (finding 9).
 *  - A record counts by its entries (finding 10).
 *  - The join's edges and a late promotion (the review's test gaps).
 */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import {
  CARD_CREATE_KIND,
  CARD_EVIDENCE_KIND,
  CARD_MOVE_KIND,
  RULE_CORROBORATED,
} from "../../../src/core/board/constants.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import {
  INTAKE_ECHO_OF_CLOSED,
  intakeCandidates,
  type IntakeAnswer,
  type IntakeContext,
  type IntakeItem,
  type IntakeSource,
} from "../../../src/core/board/intake.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
import { newCardId, shortCardId } from "../../../src/core/board/records.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { DAY, humanContext, run } from "./fixtures/actions.ts";
import {
  item,
  quote,
  sessionSource,
  transcriptPath,
  writeClaudeTranscript,
  type FixtureTurn,
} from "./fixtures/intake.ts";
import { boardRecords, card, treeState, writeBoard } from "./fixtures/projection.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  return env;
}

const queue = (over: Partial<IntakeContext> = {}) =>
  ({
    source: OWN_STORE,
    channel: "queue",
    agent: "dream-agent",
    readable: () => true,
    boardHost: BOARD_HOST,
    ...over,
  }) as IntakeContext;

async function source(
  e: StoreEnv,
  session: string,
  turns: ReadonlyArray<FixtureTurn>,
  root: string | null,
): Promise<IntakeSource> {
  const path = writeClaudeTranscript(transcriptPath(e.parent, session), session, turns);
  return sessionSource(path, session, root);
}

const said = (text: string): FixtureTurn[] => [{ role: "user", text }];

const intake = (
  e: StoreEnv,
  src: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  context: IntakeContext = queue(),
): IntakeAnswer => intakeCandidates(e.vault, src, items, context);

function cardsOf(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()];
}

const stateOf = (e: StoreEnv, identity: string) =>
  cardsOf(e).find((c) => c.identity === identity)?.state;

const records = (e: StoreEnv): StoreRecord[] =>
  boardRecords(e.storeRoot, "private").map((r) => r.record);

const moves = (e: StoreEnv) => records(e).filter((r) => r.kind === CARD_MOVE_KIND);

/** A card with one quote of a session turn, written as live capture writes it (a relayed quote). */
function liveCard(
  e: StoreEnv,
  title: string,
  quoted: string,
  over: { session?: string; turn?: number; root?: string; debtor?: string; role?: string } = {},
): string {
  const id = newCardId(Date.now());
  writeBoard(
    e.vault,
    [
      {
        kind: CARD_CREATE_KIND,
        body: {
          card: id,
          title,
          column: "inbox",
          origin: "finding",
          source: `session:${over.session ?? "s-live"}`,
          evidence: [
            {
              quote: quoted,
              session: over.session ?? "s-live",
              turn: over.turn ?? 0,
              role: over.role ?? "user",
              span: null,
              lineage_root: over.root ?? "root-live",
              checked: false,
              generated: false,
            },
          ],
          debtor: over.debtor ?? "user",
        },
      },
    ],
    "mcp",
  );
  return shortCardId(id);
}

/** A closed card titled `title`. */
function closedCard(e: StoreEnv, title: string): string {
  const id = card(e.vault, title, { column: "todo" });
  run(e.vault, { action: "close", id, reason: "cancelled" }, humanContext());
  return id;
}

/** The house clause of the insurance turn as one candidate, with a retry key when one is given. */
const houseClause = (retry?: string) => [
  item(
    "renew insurance",
    [quote("renew the house policy", 0, "user", "request")],
    retry !== undefined ? { retry } : {},
  ),
];

/** A request to rewrite the parser quoting turn 0, under the retry key `retry`. */
const parserItems = (retry: string) => [
  item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], { retry }),
];

describe("a user's own promise counts (lead ruling A.2)", () => {
  test("a user-turn promise in two sessions of different known roots promotes", async () => {
    const e = setup("o2b-intake-promise-");
    const words = "I will send the report on Friday.";
    const items = [item("Send the report", [quote("send the report", 0, "user", "promise")])];
    const first = intake(e, await source(e, "s-a", said(words), "root-a"), items);
    expect(stateOf(e, first.written[0]!)).toBe("inbox");
    const second = intake(e, await source(e, "s-b", said(words), "root-b"), items);
    expect(second.written).toEqual(first.written);
    expect(stateOf(e, first.written[0]!)).toBe("todo");
    expect(moves(e).map((m) => m.body["rule"])).toEqual([RULE_CORROBORATED]);
  });
});

describe("the echo is refused per candidate (review finding 4)", () => {
  test("an echoed candidate is skipped and named; the other candidate of the intake is written", async () => {
    const e = setup("o2b-intake-echo-one-");
    const closed = closedCard(e, "Rewrite the parser");
    const src = await source(
      e,
      "s-echo",
      [
        { role: "assistant", text: "Your board had: rewrite the parser." },
        { role: "user", text: "Please book the venue for Friday." },
      ],
      "root-echo",
    );
    const echo = item("Rewrite the parser", [quote("rewrite the parser", 0, "assistant")]);
    const venue = item("Book the venue", [quote("book the venue", 1, "user", "request")]);
    const answer = intake(e, src, [echo, venue]);
    expect(answer.refused).toBeNull();
    expect(answer.skipped.map((s) => [s.item, s.reason])).toEqual([[echo, INTAKE_ECHO_OF_CLOSED]]);
    expect(answer.skipped[0]!.message).toContain(closed);
    const booked = cardsOf(e).find((c) => c.title === "Book the venue")!;
    expect(answer.written).toEqual([booked.identity]);
    expect(cardsOf(e).filter((c) => c.title === "Rewrite the parser").length).toBe(1);
  });

  test("the other candidates are placed as if the echo were absent: an overlap it alone shared still joins", async () => {
    const e = setup("o2b-intake-echo-absent-");
    closedCard(e, "Renew the house policy");
    const joined = liveCard(e, "renew insurance", "the house policy", {
      session: "s-1",
      role: "assistant",
      root: "root-1",
    });
    const src = await source(
      e,
      "s-1",
      [{ role: "assistant", text: "Your board had: renew the house policy." }],
      "root-1",
    );
    const echo = item("Renew the house policy", [quote("renew the house policy", 0, "assistant")]);
    const other = item("renew insurance", [quote("the house policy", 0, "assistant")]);
    const answer = intake(e, src, [echo, other]);
    expect(answer.skipped.map((s) => s.item)).toEqual([echo]);
    expect(answer.written).toEqual([joined]);
    expect(answer.placed.map((p) => [p.identity, p.how])).toEqual([[joined, "joined"]]);
  });

  test("an agent's capture relaying a user quote of a closed card's title is not an echo (the agent's and a person's channels keep today's rule); its assistant-quoted repeat of another closed card is skipped alone", async () => {
    const e = setup("o2b-intake-echo-relay-");
    closedCard(e, "Rewrite the parser");
    closedCard(e, "Sort the photos");
    const unread: IntakeSource = {
      kind: "session",
      session: "s-9",
      turns: null,
      lineageRoot: "root-9",
    };
    // The second item is an echo on any channel: the per-candidate rule skips it alone
    // (review of the WP8 fixes, point 12: without that rule the whole intake is refused).
    const relayed = item("Rewrite the parser", [quote("rewrite the parser", 0, "user")]);
    const echo = item("Sort the photos", [quote("sort the photos", 1, "assistant")]);
    const answer = intake(e, unread, [relayed, echo], {
      source: OWN_STORE,
      channel: "mcp",
      agent: "agent-a",
      readable: () => true,
      boardHost: BOARD_HOST,
    });
    expect({
      refused: answer.refused,
      skipped: answer.skipped.map((s) => [s.item, s.reason]),
      written: answer.written.length,
    }).toEqual({ refused: null, skipped: [[echo, INTAKE_ECHO_OF_CLOSED]], written: 1 });
  });
});

describe("reruns and refusals (review finding 6)", () => {
  const TURN = "please renew the house policy, and also renew the car policy";

  test("a refused promotion still names what the first call wrote", async () => {
    const e = setup("o2b-intake-promotion-refused-");
    const items = [item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")])];
    const first = intake(
      e,
      await source(e, "s-a", said("Please rewrite the parser."), "root-a"),
      items,
    );
    const b = await source(e, "s-b", said("Please rewrite the parser."), "root-b");
    const real = boardWrite.writeBoardRecords;
    let calls = 0;
    const spy = spyOn(boardWrite, "writeBoardRecords").mockImplementation((...args) => {
      calls += 1;
      if (calls === 1) return real(...args);
      return {
        refused: "store-incomplete",
        message: "not read in full",
        index: null,
        field: null,
        names: [],
      };
    });
    let answer: IntakeAnswer;
    try {
      answer = intake(e, b, items);
    } finally {
      spy.mockRestore();
    }
    expect(calls).toBe(2);
    expect({ written: answer.written, reason: answer.refused?.reason }).toEqual({
      written: first.written,
      reason: "store-incomplete",
    });
    expect(answer.placed.map((p) => p.how)).toEqual(["joined"]);
    expect(records(e).filter((r) => r.kind === CARD_EVIDENCE_KIND).length).toBe(1);
    expect(moves(e)).toEqual([]);
  });

  test("an evidence record the card already holds is not written again, whatever the retry key", async () => {
    const e = setup("o2b-intake-identical-");
    const joined = liveCard(e, "renew insurance", "renew the house policy", { session: "s-ins" });
    const src = await source(e, "s-ins", said(TURN), "root-live");
    const first = intake(e, src, houseClause("r-1"));
    expect(first.placed.map((p) => [p.identity, p.how])).toEqual([[joined, "joined"]]);
    const before = treeState(e.storeRoot);
    for (const retry of ["r-2", undefined]) {
      const again = intake(e, src, houseClause(retry));
      expect({ retry, placed: again.placed.map((p) => [p.identity, p.how]) }).toEqual({
        retry,
        placed: [[joined, "recorded"]],
      });
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("candidates made separate by an ambiguous overlap, run again without a retry key, create no second card", async () => {
    const e = setup("o2b-intake-ambiguous-rerun-");
    liveCard(e, "renew insurance", TURN, { session: "s-ins" });
    const src = await source(e, "s-ins", said(TURN), "root-live");
    const items = [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")]),
      item("renew insurance", [quote("renew the car policy", 0, "user", "request")]),
    ];
    const first = intake(e, src, items);
    expect(first.placed.map((p) => p.how)).toEqual(["created", "created"]);
    const before = treeState(e.storeRoot);
    const again = intake(e, src, items);
    expect({ written: again.written, how: again.placed.map((p) => p.how) }).toEqual({
      written: first.written,
      how: ["recorded", "recorded"],
    });
    expect(treeState(e.storeRoot)).toEqual(before);
    expect(cardsOf(e).length).toBe(3);
  });

  test("a candidate joined by an exact repeat, run again without a retry key, writes nothing", async () => {
    const e = setup("o2b-intake-repeat-rerun-");
    const items = [item("Send the report", [quote("send the report", 0, "user", "request")])];
    intake(e, await source(e, "s-a", said("Please send the report."), "root-a"), items);
    const b = await source(e, "s-b", said("Please send the report."), "root-b");
    const joined = intake(e, b, items);
    const before = treeState(e.storeRoot);
    const again = intake(e, b, items);
    expect({ written: again.written, how: again.placed.map((p) => p.how) }).toEqual({
      written: joined.written,
      how: ["recorded"],
    });
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

describe("the answer says how each item landed (review finding 8)", () => {
  test("created, joined, and on a rerun recorded; written stays the identities", async () => {
    const e = setup("o2b-intake-placed-");
    const joined = liveCard(e, "renew insurance", "renew the house policy", { session: "s-ins" });
    const src = await source(
      e,
      "s-ins",
      said("please renew the house policy, and also renew the car policy"),
      "root-live",
    );
    const house = item("renew insurance", [quote("renew the house policy", 0, "user", "request")], {
      retry: "h",
      project: "home",
    });
    const car = item("renew insurance", [quote("renew the car policy", 0, "user", "request")], {
      retry: "c",
    });
    const first = intake(e, src, [house, car]);
    const created = first.written[1]!;
    expect(first.placed).toEqual([
      { item: house, identity: joined, how: "joined", state: "inbox" },
      { item: car, identity: created, how: "created", state: "inbox" },
    ]);
    expect(first.written).toEqual([joined, created]);
    const again = intake(e, src, [house, car]);
    expect(again.placed).toEqual([
      { item: house, identity: joined, how: "recorded", state: "inbox" },
      { item: car, identity: created, how: "recorded", state: "inbox" },
    ]);
  });
});

describe("a title that normalises to nothing (review finding 9)", () => {
  test("is a card of its own: no exact-repeat join and no echo", async () => {
    const e = setup("o2b-intake-empty-title-");
    closedCard(e, "???");
    const items = [item("!!!", [quote("fix the thing", 0, "user", "request")])];
    const a = intake(e, await source(e, "s-a", said("Please fix the thing."), "root-a"), items);
    const b = intake(e, await source(e, "s-b", said("Please fix the thing."), "root-b"), items);
    expect(b.written[0]).not.toBe(a.written[0]);
    expect(moves(e)).toEqual([]);
    const echo = intake(
      e,
      await source(e, "s-c", [{ role: "assistant", text: "I will fix the thing." }], "root-c"),
      [
        item("!!!", [quote("I will fix the thing", 0, "assistant", "promise")], {
          debtor: "agent:x",
        }),
      ],
    );
    expect({ skipped: echo.skipped, written: echo.written.length }).toEqual({
      skipped: [],
      written: 1,
    });
  });
});

describe("a record counts by its entries (review finding 10)", () => {
  test("a record holding a checked user quote beside an assistant quote counts toward the promotion", async () => {
    const e = setup("o2b-intake-mixed-");
    const turns: FixtureTurn[] = [
      { role: "user", text: "Please rewrite the parser." },
      { role: "assistant", text: "I will rewrite the parser today." },
    ];
    const items = [
      item("Rewrite the parser", [
        quote("rewrite the parser", 0, "user", "request"),
        quote("I will rewrite the parser", 1, "assistant", "promise"),
      ]),
    ];
    const first = intake(e, await source(e, "s-a", turns, "root-a"), items);
    intake(e, await source(e, "s-b", turns, "root-b"), items);
    expect(stateOf(e, first.written[0]!)).toBe("todo");
    expect(moves(e).map((m) => m.body["rule"])).toEqual([RULE_CORROBORATED]);
  });
});

describe("a late promotion moves no card that left Inbox (review test gaps)", () => {
  const leaves: ReadonlyArray<readonly [string, (e: StoreEnv, id: string, last: number) => void]> =
    [
      ["dismissed", (e, id) => void run(e.vault, { action: "dismiss", id }, humanContext())],
      [
        "closed",
        (e, id) => void run(e.vault, { action: "close", id, reason: "cancelled" }, humanContext()),
      ],
      [
        "expired",
        (e, _id, last) => {
          setSystemTime(new Date(last + 31 * DAY));
          expect(
            expireInbox(e.vault, last + 31 * DAY, { source: OWN_STORE, boardHost: BOARD_HOST })
              .expired.length,
          ).toBe(1);
        },
      ],
    ];
  for (const [label, leave] of leaves) {
    test(`a card ${label} between the evidence and the promotion stays where it went`, async () => {
      const e = setup("o2b-intake-late-");
      const first = intake(
        e,
        await source(e, "s-a", said("Please rewrite the parser."), "root-a"),
        parserItems("item-a"),
      );
      const id = first.written[0]!;
      const card0 = cardsOf(e).find((c) => c.identity === id)!;
      // What the first run of session b wrote before it stopped: its evidence record only.
      writeBoard(
        e.vault,
        [
          {
            kind: CARD_EVIDENCE_KIND,
            body: {
              card: card0.id,
              evidence: [
                {
                  quote: "rewrite the parser",
                  session: "s-b",
                  turn: 0,
                  role: "user",
                  span: { start: 7, end: 25 },
                  lineage_root: "root-b",
                  checked: true,
                  generated: false,
                },
              ],
              retry: "item-b/evidence",
              seen: {},
            },
          },
        ],
        "queue",
      );
      const last = cardsOf(e).find((c) => c.identity === id)!.updatedMs;
      leave(e, id, last);
      const left = stateOf(e, id);
      expect(left).not.toBe("inbox");
      const b = await source(e, "s-b", said("Please rewrite the parser."), "root-b");
      const again = intake(e, b, parserItems("item-b"));
      expect({ refused: again.refused, how: again.placed.map((p) => p.how) }).toEqual({
        refused: null,
        how: ["recorded"],
      });
      expect(stateOf(e, id)).toBe(left);
      expect(moves(e)).toEqual([]);
    });
  }
});

describe("the join's edges (review test gaps, design D7.1)", () => {
  const TURN = "please renew the house policy, and also renew the car policy";

  test("an overlapping quote of another debtor does not join", async () => {
    const e = setup("o2b-intake-join-debtor-");
    const held = liveCard(e, "renew insurance", "renew the house policy", { session: "s-ins" });
    const src = await source(e, "s-ins", said(TURN), "root-live");
    const answer = intake(e, src, [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")], {
        debtor: "agent:agent-a",
      }),
    ]);
    expect(answer.placed.map((p) => p.how)).toEqual(["created"]);
    expect(answer.written[0]).not.toBe(held);
  });

  test("a quote of the same turn index in another session does not join", async () => {
    const e = setup("o2b-intake-join-session-");
    const held = liveCard(e, "renew insurance", "renew the house policy", { session: "s-1" });
    const src = await source(e, "s-2", said(TURN), "root-live");
    // Another title, so only the overlap could join it: of one title, another
    // session is an exact repeat (lead ruling on the report of WP11).
    const answer = intake(e, src, [
      item("renew the house policy", [quote("renew the house policy", 0, "user", "request")]),
    ]);
    expect(answer.placed.map((p) => p.how)).toEqual(["created"]);
    expect(answer.written[0]).not.toBe(held);
  });

  const BUY = "say please, buy a car now";

  test("an overlap of one character joins", async () => {
    const e = setup("o2b-intake-join-one-char-");
    const overlapped = liveCard(e, "buy a car", "buy a", { session: "s-car", root: "root-car" });
    const src = await source(e, "s-car", said(BUY), "root-car");
    const answer = intake(e, src, [item("buy a car", [quote("a car now", 0, "user", "request")])]);
    expect(answer.placed.map((p) => [p.identity, p.how])).toEqual([[overlapped, "joined"]]);
  });

  test("quotes that only touch do not join", async () => {
    const e = setup("o2b-intake-join-touch-");
    const touched = liveCard(e, "buy a car", "say please", { session: "s-car", root: "root-car" });
    const src = await source(e, "s-car", said(BUY), "root-car");
    const answer = intake(e, src, [
      item("buy a car", [quote(", buy a car", 0, "user", "request")]),
    ]);
    expect(answer.placed.map((p) => p.how)).toEqual(["created"]);
    expect(answer.written[0]).not.toBe(touched);
  });

  test("a candidate that overlaps quotes of two cards joins neither", async () => {
    const e = setup("o2b-intake-join-two-cards-");
    const first = liveCard(e, "renew insurance", "renew the house policy", { session: "s-ins" });
    const second = liveCard(e, "house policy", "the house policy", { session: "s-ins" });
    const src = await source(e, "s-ins", said(TURN), "root-live");
    const answer = intake(e, src, [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")]),
    ]);
    expect(answer.placed.map((p) => p.how)).toEqual(["created"]);
    expect([first, second]).not.toContain(answer.written[0]);
  });
});
