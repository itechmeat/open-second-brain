/**
 * The Inbox intake after the review of the WP8 fixes (task-board; lead
 * rulings 1, 3, 4 and 5 on that review; design D7.1, D7.3).
 *
 *  - Candidates of one answer are compared among themselves before they
 *    are placed: two that overlap (the same debtor, session and turn,
 *    overlapping spans) or hold the same quote are one card; a rerun
 *    changes nothing (ruling 3).
 *  - A `placed` entry names the card's state, so a rerun on an open card is
 *    told from a repeat of a closed one; nothing is written for either
 *    (ruling 4).
 *  - A relayed quote and a checked quote of the same session, turn, role
 *    and words are one entry: the relayed one is not written beside the
 *    checked one; a checked one after a relayed one is written (ruling 5).
 *  - A lineage root is trimmed: " root-a" and "root-a" are one root
 *    (ruling 1).
 */
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { CARD_MOVE_KIND } from "../../../src/core/board/constants.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import {
  intakeCandidates,
  type IntakeAnswer,
  type IntakeContext,
  type IntakeItem,
  type IntakeSource,
} from "../../../src/core/board/intake.ts";
import { readBoardFold } from "../../../src/core/board/read.ts";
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
import { boardRecords, treeState } from "./fixtures/projection.ts";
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

const queue: IntakeContext = {
  source: OWN_STORE,
  channel: "queue",
  agent: "dream-agent",
  readable: () => true,
  boardHost: BOARD_HOST,
};
const mcp: IntakeContext = {
  source: OWN_STORE,
  channel: "mcp",
  agent: "agent-a",
  readable: () => true,
  boardHost: BOARD_HOST,
};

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
  context: IntakeContext = queue,
): IntakeAnswer => intakeCandidates(e.vault, src, items, context);

function cardsOf(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()];
}

const cardOf = (e: StoreEnv, identity: string) => cardsOf(e).find((c) => c.identity === identity)!;
const how = (answer: IntakeAnswer) => answer.placed.map((p) => [p.identity, p.how, p.state]);

describe("candidates of one answer are compared among themselves (ruling 3)", () => {
  test("two items whose quotes overlap in one turn: one card, the second joins it; a rerun changes nothing", async () => {
    const e = setup("o2b-intake-one-answer-overlap-");
    const src = await source(e, "s-1", said("please renew the house policy too"), "root-1");
    const items = [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")]),
      item("renew insurance", [quote("renew the house policy too", 0, "user", "request")]),
    ];
    const first = intake(e, src, items);
    expect(first.refused).toBeNull();
    const id = first.placed[0]!.identity;
    expect(how(first)).toEqual([
      [id, "created", "inbox"],
      [id, "joined", "inbox"],
    ]);
    expect(cardsOf(e).length).toBe(1);
    expect(cardOf(e, id).evidence.map((ev) => ev.entry.quote)).toEqual([
      "renew the house policy",
      "renew the house policy too",
    ]);
    const before = treeState(e.storeRoot);
    const again = intake(e, src, items);
    expect(how(again)).toEqual([
      [id, "recorded", "inbox"],
      [id, "recorded", "inbox"],
    ]);
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("two items holding the very same quote: one card, the second recorded on it", async () => {
    const e = setup("o2b-intake-one-answer-same-");
    const src = await source(e, "s-1", said("please rewrite the parser"), "root-1");
    const same = [quote("rewrite the parser", 0, "user", "request")];
    const first = intake(e, src, [item("Rewrite the parser", same), item("parser rewrite", same)]);
    const id = first.placed[0]!.identity;
    expect(how(first)).toEqual([
      [id, "created", "inbox"],
      [id, "recorded", "inbox"],
    ]);
    expect(first.written).toEqual([id, id]);
    expect(cardsOf(e).length).toBe(1);
  });

  test("overlapping quotes of two debtors stay two cards", async () => {
    const e = setup("o2b-intake-one-answer-debtors-");
    const src = await source(e, "s-1", said("please renew the house policy too"), "root-1");
    const first = intake(e, src, [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")]),
      item("renew insurance", [quote("renew the house policy too", 0, "user", "request")], {
        debtor: "agent:agent-a",
      }),
    ]);
    expect(first.placed.map((p) => p.how)).toEqual(["created", "created"]);
    expect(cardsOf(e).length).toBe(2);
  });
});

describe("a placed entry names the card's state (ruling 4)", () => {
  const words = "please rewrite the parser";
  const items = [item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")])];

  for (const [state, close] of [
    [
      "expired",
      (e: StoreEnv, id: string) => {
        const at = cardOf(e, id).updatedMs + 31 * DAY;
        setSystemTime(new Date(at));
        expect(
          expireInbox(e.vault, at, { source: OWN_STORE, boardHost: BOARD_HOST }).expired,
        ).toEqual([id]);
        setSystemTime();
      },
    ],
    [
      "dismissed",
      (e: StoreEnv, id: string) => {
        run(e.vault, { action: "dismiss", id }, humanContext());
      },
    ],
    [
      "cancelled",
      (e: StoreEnv, id: string) => {
        run(e.vault, { action: "accept", id }, humanContext());
        run(e.vault, { action: "close", id, reason: "cancelled" }, humanContext());
      },
    ],
  ] as const) {
    test(`the same evidence proposed again for a card ${state}: recorded with state ${state}, nothing written, the card stays where it went`, async () => {
      const e = setup(`o2b-intake-placed-${state}-`);
      const src = await source(e, "s-1", said(words), "root-1");
      const first = intake(e, src, items);
      const id = first.placed[0]!.identity;
      expect(how(first)).toEqual([[id, "created", "inbox"]]);
      close(e, id);
      expect(cardOf(e, id).state).toBe(state);
      const before = treeState(e.storeRoot);
      const again = intake(e, src, items);
      expect(how(again)).toEqual([[id, "recorded", state]]);
      expect(treeState(e.storeRoot)).toEqual(before);
      expect(cardOf(e, id).state).toBe(state);
    });
  }

  test("a rerun on an open card: recorded with the card's column", async () => {
    const e = setup("o2b-intake-placed-open-");
    const src = await source(e, "s-1", said(words), "root-1");
    const first = intake(e, src, items);
    const id = first.placed[0]!.identity;
    expect(how(intake(e, src, items))).toEqual([[id, "recorded", "inbox"]]);
  });
});

describe("a relayed quote and a checked quote of the same words (ruling 5)", () => {
  const words = "please rewrite the parser";
  const unread: IntakeSource = { kind: "session", session: "s-1", turns: null, lineageRoot: null };
  const items = [item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")])];

  test("a relayed quote after the checked one of the same session, turn, role and words is not written beside it", async () => {
    const e = setup("o2b-intake-relayed-after-");
    const first = intake(e, await source(e, "s-1", said(words), "root-1"), items);
    const id = first.placed[0]!.identity;
    const before = treeState(e.storeRoot);
    const relayed = intake(e, unread, items, mcp);
    expect(how(relayed)).toEqual([[id, "recorded", "inbox"]]);
    expect(treeState(e.storeRoot)).toEqual(before);
    expect(cardOf(e, id).evidence.map((ev) => ev.entry.checked)).toEqual([true]);
  });

  test("a checked quote after the relayed one is written: it adds the check", async () => {
    const e = setup("o2b-intake-checked-after-");
    const first = intake(e, unread, items, mcp);
    const id = first.placed[0]!.identity;
    const checked = intake(e, await source(e, "s-1", said(words), "root-1"), items);
    expect(how(checked)).toEqual([[id, "joined", "inbox"]]);
    expect(cardOf(e, id).evidence.map((ev) => ev.entry.checked)).toEqual([false, true]);
  });
});

describe("a lineage root is trimmed (ruling 1)", () => {
  test('" root-a" and "root-a" are one root: the repeat does not corroborate', async () => {
    const e = setup("o2b-intake-root-trimmed-");
    const words = "please send the report";
    const items = [item("Send the report", [quote("send the report", 0, "user", "request")])];
    const first = intake(e, await source(e, "s-a", said(words), " root-a"), items);
    const id = first.placed[0]!.identity;
    expect(cardOf(e, id).evidence[0]!.entry.lineage_root).toBe("root-a");
    intake(e, await source(e, "s-b", said(words), "root-a"), items);
    expect(cardOf(e, id).state).toBe("inbox");
    expect(
      boardRecords(e.storeRoot, "private").filter((r) => r.record.kind === CARD_MOVE_KIND),
    ).toEqual([]);
  });

  test("a root of spaces is unknown", async () => {
    const e = setup("o2b-intake-root-blank-");
    const items = [item("Send the report", [quote("send the report", 0, "user", "request")])];
    const first = intake(e, await source(e, "s-a", said("please send the report"), "   "), items);
    expect(cardOf(e, first.placed[0]!.identity).evidence[0]!.entry.lineage_root).toBe("unknown");
  });
});
