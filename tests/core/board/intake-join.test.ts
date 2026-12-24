/**
 * The Inbox intake: echo, corroboration, the join rule and repeats
 * (task-board WP8 8.2b; design D7.1, D7.2, D7.3, D29 I2; spec board-inbox
 * "A repeat in an independent session corroborates", "Exact repeats
 * collapse", "Generated text is never a source", "A model only proposes").
 *
 * The cards and quotes an intake joins are written here through
 * `writeBoardRecords`, since `capture` comes in WP9. Each test has one
 * store environment; transcripts are written into its temp folder and read
 * back through the session adapters (`fixtures/intake.ts`).
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import {
  CARD_CREATE_KIND,
  CARD_EVIDENCE_KIND,
  CARD_MOVE_KIND,
  RULE_CORROBORATED,
} from "../../../src/core/board/constants.ts";
import {
  INTAKE_ECHO_OF_CLOSED,
  INTAKE_QUOTE_MISSING,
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
import { humanContext, run } from "./fixtures/actions.ts";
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

/** A Claude transcript of `turns` for `session` under lineage root `root`. */
async function source(
  e: StoreEnv,
  session: string,
  turns: ReadonlyArray<FixtureTurn>,
  root: string | null,
): Promise<IntakeSource> {
  const path = writeClaudeTranscript(transcriptPath(e.parent, session), session, turns);
  return sessionSource(path, session, root);
}

/** One user turn saying `text`. */
const said = (text: string): FixtureTurn[] => [{ role: "user", text }];

function intake(
  e: StoreEnv,
  src: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  context: IntakeContext = queue(),
): IntakeAnswer {
  return intakeCandidates(e.vault, src, items, context);
}

function cardsOf(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()];
}

/** The cards titled `title`, with their state and the quotes they hold. */
function cardsTitled(e: StoreEnv, title: string) {
  return cardsOf(e)
    .filter((c) => c.title === title)
    .map((c) => ({
      identity: c.identity,
      state: c.state,
      quotes: c.evidence.map((ev) => ev.entry.quote),
    }));
}

function records(e: StoreEnv): StoreRecord[] {
  return boardRecords(e.storeRoot, "private").map((r) => r.record);
}

/** A card written as live capture writes it: an agent's create with a relayed quote of a session turn. */
function liveCard(
  e: StoreEnv,
  title: string,
  quoted: string,
  over: { session?: string; turn?: number; root?: string; debtor?: string; column?: string } = {},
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
          column: over.column ?? "inbox",
          // An agent creates a finding in Inbox, its own promise in To do (design D2).
          origin: (over.column ?? "inbox") === "inbox" ? "finding" : "promise",
          source: `session:${over.session ?? "s-live"}`,
          evidence: [
            {
              quote: quoted,
              session: over.session ?? "s-live",
              turn: over.turn ?? 0,
              role: "user",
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

describe("echo of a closed card (8.2b)", () => {
  test("an assistant turn repeating a closed card is refused; the user asking again is a new candidate whose why names it", async () => {
    const e = setup("o2b-intake-echo-");
    const closed = card(e.vault, "Rewrite the parser", { column: "todo" });
    run(e.vault, { action: "close", id: closed, reason: "cancelled" }, humanContext());
    const src = await source(
      e,
      "s-echo",
      [
        { role: "assistant", text: "Your board had: rewrite the parser." },
        { role: "user", text: "Please rewrite the parser after all." },
      ],
      "root-echo",
    );
    const before = treeState(e.storeRoot);
    const spy = spyOn(boardWrite, "writeBoardRecords");
    let echoed: IntakeAnswer;
    try {
      echoed = intake(e, src, [
        item("rewrite the parser!", [quote("rewrite the parser", 0, "assistant", "request")]),
      ]);
      expect(spy.mock.calls.length).toBe(0);
    } finally {
      spy.mockRestore();
    }
    // The echo is refused per candidate (review of WP8, finding 4): named in `skipped`.
    expect({
      refused: echoed.refused,
      skipped: echoed.skipped.map((s) => s.reason),
      written: echoed.written,
    }).toEqual({
      refused: null,
      skipped: [INTAKE_ECHO_OF_CLOSED],
      written: [],
    });
    expect(echoed.skipped[0]!.message).toContain(closed);
    expect(treeState(e.storeRoot)).toEqual(before);
    const asked = intake(e, src, [
      item("Rewrite the parser", [quote("rewrite the parser after all", 1, "user", "request")]),
    ]);
    expect(asked.refused).toBeNull();
    const why = run(e.vault, { action: "why", id: asked.written[0]! }, humanContext());
    expect(why.answer?.["earlier"]).toEqual([closed]);
  });
});

/** A request of the parser rewrite with `stance`, quoting turn 0. */
const requestOf = (stance: "request" | "discussion" | "negation" | "withdrawn" = "request") => [
  item("Rewrite the parser", [quote("rewrite the parser", 0, "user", stance)]),
];

describe("corroboration (8.2b, design D7.3)", () => {
  const REQUEST = "Please rewrite the parser.";

  async function twoSessions(e: StoreEnv, second: { root: string | null; session?: string }) {
    const a = await source(e, "s-a", said(REQUEST), "root-a");
    const b = await source(e, second.session ?? "s-b", said(REQUEST), second.root);
    return { a, b };
  }

  test("user requests verified in two sessions of different known roots promote to To do, naming both evidence records", async () => {
    const e = setup("o2b-intake-corroborate-");
    const { a, b } = await twoSessions(e, { root: "root-b" });
    const first = intake(e, a, [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "item-a",
      }),
    ]);
    expect(cardsTitled(e, "Rewrite the parser").map((c) => c.state)).toEqual(["inbox"]);
    const second = intake(e, b, [
      item("rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "item-b",
      }),
    ]);
    expect(second.written).toEqual(first.written);
    expect(cardsTitled(e, "Rewrite the parser")).toEqual([
      {
        identity: first.written[0]!,
        state: "todo",
        quotes: ["rewrite the parser", "rewrite the parser"],
      },
    ]);
    const all = records(e);
    const create = all.find((r) => r.kind === CARD_CREATE_KIND)!;
    const evidence = all.find((r) => r.kind === CARD_EVIDENCE_KIND)!;
    const moves = all.filter((r) => r.kind === CARD_MOVE_KIND);
    expect(moves.map((m) => [m.body["rule"], m.body["references"], m.body["authority"]])).toEqual([
      [RULE_CORROBORATED, [create.id, evidence.id], "model"],
    ]);
  });

  type NoCount = (e: StoreEnv) => Promise<{
    src: IntakeSource;
    items: IntakeItem[];
    ctx?: IntakeContext;
  }>;
  const NO_COUNT: ReadonlyArray<readonly [string, NoCount]> = [
    [
      "an assistant turn",
      async (e) => ({
        src: await source(e, "s-b", [{ role: "assistant", text: REQUEST }], "root-b"),
        items: [
          item("Rewrite the parser", [quote("rewrite the parser", 0, "assistant", "request")]),
        ],
      }),
    ],
    [
      "a relayed quote",
      async () => ({
        src: { kind: "session", session: "s-b", turns: null, lineageRoot: "root-b" },
        items: requestOf(),
        ctx: {
          source: OWN_STORE,
          channel: "mcp",
          agent: "agent-a",
          readable: () => true,
          boardHost: BOARD_HOST,
        },
      }),
    ],
    ...(["discussion", "negation", "withdrawn"] as const).map(
      (stance): readonly [string, NoCount] => [
        `a ${stance} stance`,
        async (e) => ({
          src: await source(e, "s-b", said(REQUEST), "root-b"),
          items: requestOf(stance),
        }),
      ],
    ),
    [
      "an unknown lineage",
      async (e) => ({ src: await source(e, "s-b", said(REQUEST), null), items: requestOf() }),
    ],
    [
      "a compacted continuation (the same root)",
      async (e) => ({
        src: await source(e, "s-a-continued", said(REQUEST), "root-a"),
        items: requestOf(),
      }),
    ],
  ];
  for (const [label, build] of NO_COUNT) {
    test(`${label} does not count toward the promotion`, async () => {
      const e = setup("o2b-intake-no-count-");
      const a = await source(e, "s-a", said(REQUEST), "root-a");
      expect(intake(e, a, requestOf()).refused).toBeNull();
      const { src, items, ctx } = await build(e);
      expect(intake(e, src, items, ctx ?? queue()).refused).toBeNull();
      const states = cardsTitled(e, "Rewrite the parser").map((c) => c.state);
      expect(states.length).toBeGreaterThan(0);
      expect(states.every((state) => state === "inbox")).toBe(true);
      expect(records(e).filter((r) => r.kind === CARD_MOVE_KIND).length).toBe(0);
    });
  }

  test("a stance that makes no candidate is verified, recorded nowhere and backs no card", async () => {
    const e = setup("o2b-intake-stance-");
    const src = await source(e, "s-a", said("We do not need to rewrite the parser."), "root-a");
    const before = treeState(e.storeRoot);
    // Verified: a denial the turn does not hold refuses the intake (review of WP8: the check is observed).
    const invented = intake(e, src, [
      item("Rewrite the parser", [quote("We never rewrite the parser", 0, "user", "negation")]),
    ]);
    expect({ reason: invented.refused?.reason, quote: invented.refused?.quote }).toEqual({
      reason: INTAKE_QUOTE_MISSING,
      quote: "We never rewrite the parser",
    });
    const answer = intake(e, src, [
      item("Rewrite the parser", [
        quote("We do not need to rewrite the parser", 0, "user", "negation"),
      ]),
    ]);
    expect(answer).toEqual({ written: [], placed: [], skipped: [], refused: null });
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("model authority writes Inbox only, whatever confidence is passed", async () => {
    const e = setup("o2b-intake-confidence-");
    const src = await source(e, "s-a", said(REQUEST), "root-a");
    intake(e, src, [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        confidence: 1,
      }),
    ]);
    const created = records(e).filter((r) => r.kind === CARD_CREATE_KIND);
    expect(created.map((r) => [r.body["column"], r.body["authority"]])).toEqual([
      ["inbox", "model"],
    ]);
  });

  test("an intake stopped after its evidence record and before the promotion, run again, promotes once with no second evidence record", async () => {
    const e = setup("o2b-intake-resume-");
    const { a, b } = await twoSessions(e, { root: "root-b" });
    const first = intake(e, a, [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "item-a",
      }),
    ]);
    const cardId = cardsOf(e)[0]!.id;
    // What the first run of session b wrote before it stopped: its evidence record only.
    writeBoard(
      e.vault,
      [
        {
          kind: CARD_EVIDENCE_KIND,
          body: {
            card: cardId,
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
    expect(cardsTitled(e, "Rewrite the parser").map((c) => c.state)).toEqual(["inbox"]);
    const items = [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "item-b",
      }),
    ];
    for (let i = 0; i < 2; i += 1) {
      const again = intake(e, b, items);
      expect(again).toEqual({
        written: first.written,
        placed: [{ item: items[0]!, identity: first.written[0]!, how: "recorded", state: "todo" }],
        skipped: [],
        refused: null,
      });
    }
    const all = records(e);
    expect(all.filter((r) => r.kind === CARD_EVIDENCE_KIND).length).toBe(1);
    expect(all.filter((r) => r.kind === CARD_MOVE_KIND).length).toBe(1);
    expect(cardsTitled(e, "Rewrite the parser").map((c) => c.state)).toEqual(["todo"]);
  });

  test("live findings relayed in two sessions, then checked quotes joined by the dream in each: promoted once", async () => {
    const e = setup("o2b-intake-relayed-then-checked-");
    const id = liveCard(e, "Rewrite the parser", "rewrite the parser", {
      session: "s-a",
      root: "root-a",
    });
    // The second session's live finding adds relayed evidence to the same card.
    const cardId = cardsOf(e)[0]!.id;
    writeBoard(
      e.vault,
      [
        {
          kind: CARD_EVIDENCE_KIND,
          body: {
            card: cardId,
            evidence: [
              {
                quote: "rewrite the parser",
                session: "s-b",
                turn: 0,
                role: "user",
                span: null,
                lineage_root: "root-b",
                checked: false,
                generated: false,
              },
            ],
            seen: {},
          },
        },
      ],
      "mcp",
    );
    expect(cardsTitled(e, "Rewrite the parser").map((c) => c.state)).toEqual(["inbox"]);
    const { a, b } = await twoSessions(e, { root: "root-b" });
    const joinedA = intake(e, a, [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "dream-a",
      }),
    ]);
    expect(joinedA.written).toEqual([id]);
    expect(cardsTitled(e, "Rewrite the parser").map((c) => c.state)).toEqual(["inbox"]);
    intake(e, b, [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "dream-b",
      }),
    ]);
    expect(cardsTitled(e, "Rewrite the parser")).toEqual([
      { identity: id, state: "todo", quotes: Array(4).fill("rewrite the parser") },
    ]);
    expect(records(e).filter((r) => r.kind === CARD_MOVE_KIND).length).toBe(1);
  });
});

describe("the join rule (8.2b, design D7.1, D29 I2)", () => {
  const TURN = "please renew the house policy, and also renew the car policy";

  test("the house clause joins the card that holds it; the car clause is a separate candidate", async () => {
    const e = setup("o2b-intake-clauses-");
    const id = liveCard(e, "renew insurance", "renew the house policy", { session: "s-ins" });
    const src = await source(e, "s-ins", said(TURN), "root-live");
    const answer = intake(e, src, [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")]),
      item("renew insurance", [quote("renew the car policy", 0, "user", "request")]),
    ]);
    expect(answer.refused).toBeNull();
    expect(answer.written[0]).toBe(id);
    expect(answer.written[1]).not.toBe(id);
    const byId = Object.fromEntries(cardsTitled(e, "renew insurance").map((c) => [c.identity, c]));
    expect(byId[id]).toEqual({
      identity: id,
      state: "inbox",
      quotes: ["renew the house policy", "renew the house policy"],
    });
    expect(byId[answer.written[1]!]).toEqual({
      identity: answer.written[1]!,
      state: "inbox",
      quotes: ["renew the car policy"],
    });
    // Every record of the intake is in this device's board shards of the private partition.
    expect(boardRecords(e.storeRoot, "shared")).toEqual([]);
    expect([...new Set(boardRecords(e.storeRoot, "private").map((r) => r.device))]).toEqual([
      "dev-a",
    ]);
  });

  test("a card quote covering both clauses: both candidates stay separate and the card gains nothing", async () => {
    const e = setup("o2b-intake-clauses-both-");
    const id = liveCard(e, "renew insurance", TURN, { session: "s-ins" });
    const src = await source(e, "s-ins", said(TURN), "root-live");
    const answer = intake(e, src, [
      item("renew insurance", [quote("renew the house policy", 0, "user", "request")]),
      item("renew insurance", [quote("renew the car policy", 0, "user", "request")]),
    ]);
    expect(answer.written.includes(id)).toBe(false);
    expect(answer.written.length).toBe(2);
    expect(cardsTitled(e, "renew insurance").find((c) => c.identity === id)?.quotes).toEqual([
      TURN,
    ]);
    expect(cardsTitled(e, "renew insurance").length).toBe(3);
  });

  test("a candidate whose retry key the fold holds writes nothing", async () => {
    const e = setup("o2b-intake-retry-");
    const src = await source(e, "s-a", said("Please rewrite the parser."), "root-a");
    const items = [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")], {
        retry: "item-1",
      }),
    ];
    const first = intake(e, src, items);
    const before = treeState(e.storeRoot);
    expect(intake(e, src, items)).toEqual({
      written: first.written,
      placed: [{ item: items[0]!, identity: first.written[0]!, how: "recorded", state: "inbox" }],
      skipped: [],
      refused: null,
    });
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("one title, project and debtor: two turns of one session stay two, and a compacted continuation stays apart", async () => {
    const e = setup("o2b-intake-repeats-");
    const turns: FixtureTurn[] = [
      { role: "user", text: "Please send the report." },
      { role: "user", text: "And send the report again, please." },
    ];
    const one = await source(e, "s-1", turns, "root-1");
    const twoTurns = intake(e, one, [
      item("Send the report", [quote("send the report", 0, "user", "request")]),
      item("Send the report", [quote("send the report again", 1, "user", "request")]),
    ]);
    expect(new Set(twoTurns.written).size).toBe(2);
    const continued = await source(e, "s-1-continued", said("Please send the report."), "root-1");
    const fromContinuation = intake(e, continued, [
      item("Send the report", [quote("send the report", 0, "user", "request")]),
    ]);
    expect(twoTurns.written.includes(fromContinuation.written[0]!)).toBe(false);
    expect(cardsTitled(e, "Send the report").length).toBe(3);
  });

  test("one title, project and debtor from two sessions of different known roots: one card with both quotes", async () => {
    const e = setup("o2b-intake-repeats-roots-");
    const a = await source(e, "s-a", said("Please send the report."), "root-a");
    const b = await source(e, "s-b", said("Please send the report."), "root-b");
    const fromA = intake(e, a, [
      item("Send the report", [quote("send the report", 0, "user", "promise")]),
    ]);
    const fromB = intake(e, b, [
      item("send the report", [quote("send the report", 0, "user", "promise")]),
    ]);
    expect(fromB.written).toEqual(fromA.written);
    expect(cardsTitled(e, "Send the report")[0]?.quotes).toEqual([
      "send the report",
      "send the report",
    ]);
  });

  test("an agent's promise of one title leaves it unchanged; the user's request is a separate candidate", async () => {
    const e = setup("o2b-intake-debtor-");
    const promise = liveCard(e, "send report", "I will send the report", {
      session: "s-1",
      debtor: "agent:agent-a",
      column: "todo",
    });
    const src = await source(
      e,
      "s-1",
      [
        { role: "user", text: "Can you check the build?" },
        { role: "user", text: "Please send the report." },
      ],
      "root-1",
    );
    const answer = intake(e, src, [
      item("send report", [quote("send the report", 1, "user", "request")]),
    ]);
    expect(answer.written[0]).not.toBe(promise);
    const cards = cardsTitled(e, "send report");
    expect(cards.find((c) => c.identity === promise)).toEqual({
      identity: promise,
      state: "todo",
      quotes: ["I will send the report"],
    });
    expect(cards.find((c) => c.identity === answer.written[0])?.state).toBe("inbox");
  });

  test("a candidate equal in title to an accepted card of another session is a separate candidate", async () => {
    const e = setup("o2b-intake-accepted-");
    const accepted = liveCard(e, "Rewrite the parser", "rewrite the parser", {
      session: "s-other",
      root: "root-other",
      column: "todo",
    });
    const src = await source(e, "s-a", said("Please rewrite the parser."), "root-a");
    const answer = intake(e, src, [
      item("Rewrite the parser", [quote("rewrite the parser", 0, "user", "request")]),
    ]);
    expect(answer.written[0]).not.toBe(accepted);
    expect(
      cardsTitled(e, "Rewrite the parser")
        .map((c) => c.state)
        .toSorted(),
    ).toEqual(["inbox", "todo"]);
  });
});
