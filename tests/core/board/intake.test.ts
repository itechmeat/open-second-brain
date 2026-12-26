/**
 * The Inbox intake, source verification and generated sources (task-board
 * WP8 8.2a; design D7.1, D7.2; spec board-inbox "Every candidate carries a
 * verified source", "Generated text is never a source").
 *
 * Every quote is checked in the turn and the role it claims, with the
 * pledge intake's normalised match, before anything is written; one quote
 * not found, or one generated source or quote, refuses the whole intake.
 * "Nothing written" is proved twice: the call count of the board writer
 * and the file tree of the store.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { boardStoreWith } from "../../../src/core/maintenance/board-store.ts";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { LINEAGE_UNKNOWN, REFUSAL_MALFORMED } from "../../../src/core/board/constants.ts";
import {
  INTAKE_GENERATED_SOURCE,
  INTAKE_QUOTE_MISSING,
  intakeCandidates,
  type IntakeAnswer,
  type IntakeContext,
  type IntakeItem,
  type IntakeSource,
} from "../../../src/core/board/intake.ts";
import { locateQuote, readSessionTurns } from "../../../src/core/board/provenance.ts";
import { configuredBoardStore, readBoardFold } from "../../../src/core/board/read.ts";
import { shortCardId } from "../../../src/core/board/records.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import {
  VIEW_BOARD_BASE,
  VIEW_BOARD_CARDS_DIR,
  VIEW_BOARD_PAGE,
  VIEW_BOARD_PROJECTS_DIR,
  VIEW_DEFAULT_DIR,
  VIEW_TARGET_CONFIG_KEY,
} from "../../../src/core/view/constants.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  item,
  quote,
  sessionSource,
  transcriptPath,
  writeClaudeTranscript,
  writeHermesTranscript,
  type FixtureTurn,
} from "./fixtures/intake.ts";
import { boardRecords, treeState } from "./fixtures/projection.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { BOARD_FOLD } from "../../helpers/board-topics.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string, partitions?: ReadonlyArray<"shared" | "private">): StoreEnv {
  env = makeStoreEnv(prefix, partitions === undefined ? {} : { partitions });
  return env;
}

/** The dream's apply: a queue operation, model authority. */
function queueContext(over: Partial<IntakeContext> = {}): IntakeContext {
  return {
    source: OWN_STORE,
    channel: "queue",
    agent: "dream-agent",
    readable: () => true,
    boardHost: BOARD_HOST,
    ...over,
  } as IntakeContext;
}

/** The turns of the session `s-1` most tests cite. */
const TURNS: ReadonlyArray<FixtureTurn> = [
  { role: "user", text: "Please renew the house policy before Friday." },
  { role: "assistant", text: "I will draft the migration notes after lunch." },
  { role: "user", text: "Also, *write* the\nrelease notes for the parser." },
];

/** A Claude transcript of `turns` for session `session` in the env's temp folder. */
async function claudeSource(
  e: StoreEnv,
  session = "s-1",
  turns: ReadonlyArray<FixtureTurn> = TURNS,
  lineageRoot: string | null = "root-1",
): Promise<IntakeSource> {
  const file = transcriptPath(e.parent, session.slice(0, 40));
  const path = writeClaudeTranscript(file, session, turns);
  return sessionSource(path, session, lineageRoot);
}

/** Run the intake with a spy on the board writer; the answer and the writer's call count. */
function intakeWithSpy(
  e: StoreEnv,
  source: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  context: IntakeContext = queueContext(),
): { answer: IntakeAnswer; writes: number } {
  const spy = spyOn(boardWrite, "writeBoardRecords");
  try {
    const answer = intakeCandidates(e.vault, source, items, context);
    return { answer, writes: spy.mock.calls.length };
  } finally {
    spy.mockRestore();
  }
}

/** Refused, naming `reason`, with no writer call and the store's tree unchanged. */
function expectRefusedUnwritten(
  e: StoreEnv,
  source: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  reason: string,
  context: IntakeContext = queueContext(),
): IntakeAnswer {
  const before = treeState(e.storeRoot);
  const { answer, writes } = intakeWithSpy(e, source, items, context);
  expect({ reason: answer.refused?.reason, written: answer.written, writes }).toEqual({
    reason,
    written: [],
    writes: 0,
  });
  expect(treeState(e.storeRoot)).toEqual(before);
  return answer;
}

/** Write `rel` into the vault holding the quoted words, so only the source's kind refuses it. */
function note(e: StoreEnv, rel: string): IntakeSource {
  const path = join(e.vault, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "- [ ] Renew the house policy\n", "utf8");
  return { kind: "note", note: rel };
}

/** Refused by the writer: one writer call, nothing in the store. */
function expectWriterRefusal(
  e: StoreEnv,
  source: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  reason: string,
): IntakeAnswer {
  const before = treeState(e.storeRoot);
  const { answer, writes } = intakeWithSpy(e, source, items);
  expect({ reason: answer.refused?.reason, written: answer.written, writes }).toEqual({
    reason,
    written: [],
    writes: 1,
  });
  expect(treeState(e.storeRoot)).toEqual(before);
  return answer;
}

function cardsOf(e: StoreEnv) {
  const read = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in read) throw new Error("refused");
  return [...read.fold.cards.values()];
}

describe("source verification (8.2a)", () => {
  test("verified quotes of a transcript read through the session adapters become Inbox candidates", async () => {
    const e = setup("o2b-intake-ok-");
    const source = await claudeSource(e);
    const items = [
      item("Renew the house policy", [quote("renew the house policy", 0, "user")]),
      item("Draft the migration notes", [quote("draft the migration notes", 1, "assistant")], {
        debtor: "agent:dream-agent",
      }),
    ];
    const { answer, writes } = intakeWithSpy(e, source, items);
    expect(answer.refused).toBeNull();
    expect(writes).toBe(1);
    const cards = cardsOf(e);
    expect(answer.written.toSorted()).toEqual(cards.map((c) => c.identity).toSorted());
    const house = cards.find((c) => c.title === "Renew the house policy")!;
    expect({
      column: house.column,
      origin: house.origin,
      source: house.source,
      debtor: house.debtor,
      authority: house.authority,
    }).toEqual({
      column: "inbox",
      origin: "candidate",
      source: "session:s-1",
      debtor: "user",
      authority: "model",
    });
    // The span is the quote's place in the normalised turn.
    expect(house.evidence.map((ev) => ev.entry)).toEqual([
      {
        quote: "renew the house policy",
        session: "s-1",
        turn: 0,
        role: "user",
        span: { start: 7, end: 29 },
        lineage_root: "root-1",
        checked: true,
        generated: false,
      },
    ]);
    const draft = cards.find((c) => c.title === "Draft the migration notes")!;
    expect(draft.evidence[0]!.entry.role).toBe("assistant");
    expect(draft.debtor).toBe("agent:dream-agent");
  });

  test("every record lies in this device's board shards of the private partition", async () => {
    const e = setup("o2b-intake-private-");
    const source = await claudeSource(e);
    const { answer } = intakeWithSpy(e, source, [
      item("Renew the house policy", [quote("renew the house policy", 0, "user")], {
        project: "app",
        projectVia: "explicit",
      }),
    ]);
    expect(answer.refused).toBeNull();
    expect(boardRecords(e.storeRoot, "shared")).toEqual([]);
    const privateRecords = boardRecords(e.storeRoot, "private");
    expect(privateRecords.map((r) => [r.device, r.record.kind])).toEqual([
      ["dev-a", "card-create"],
    ]);
  });

  test("an unknown lineage is recorded as unknown", async () => {
    const e = setup("o2b-intake-lineage-");
    const source = await claudeSource(e, "s-1", TURNS, null);
    intakeWithSpy(e, source, [
      item("Renew the house policy", [quote("renew the house policy", 0, "user")]),
    ]);
    expect(cardsOf(e)[0]!.evidence[0]!.entry.lineage_root).toBe(LINEAGE_UNKNOWN);
  });

  test("an invented quote among three candidates refuses all three, naming it", async () => {
    const e = setup("o2b-intake-invented-");
    const source = await claudeSource(e);
    const invented = "cancel the gym membership";
    const answer = expectRefusedUnwritten(
      e,
      source,
      [
        item("Renew the house policy", [quote("renew the house policy", 0, "user")]),
        item("Cancel the gym", [quote(invented, 2, "user")]),
        item("Write the release notes", [quote("write the release notes", 2, "user")]),
      ],
      INTAKE_QUOTE_MISSING,
    );
    expect(answer.refused?.item?.title).toBe("Cancel the gym");
    expect(answer.refused?.quote).toBe(invented);
    expect(answer.refused?.message).toContain(invented);
  });

  test("a quote claimed for a user turn that occurs only in an assistant turn is refused", async () => {
    const e = setup("o2b-intake-role-");
    const source = await claudeSource(e);
    const assistantWords = "draft the migration notes";
    // The assistant turn's index with the user role claimed.
    expectRefusedUnwritten(
      e,
      source,
      [item("Draft the notes", [quote(assistantWords, 1, "user")])],
      INTAKE_QUOTE_MISSING,
    );
    // A user turn's index: the words are not in it.
    const answer = expectRefusedUnwritten(
      e,
      source,
      [item("Draft the notes", [quote(assistantWords, 0, "user")])],
      INTAKE_QUOTE_MISSING,
    );
    expect(answer.refused?.quote).toBe(assistantWords);
  });

  test("a turn the transcript does not have is refused", async () => {
    const e = setup("o2b-intake-noturn-");
    const source = await claudeSource(e);
    expectRefusedUnwritten(
      e,
      source,
      [item("Renew", [quote("renew the house policy", 9, "user")])],
      INTAKE_QUOTE_MISSING,
    );
    expectRefusedUnwritten(
      e,
      source,
      [item("Renew", [quote("renew the house policy", null, "user")])],
      INTAKE_QUOTE_MISSING,
    );
    expectRefusedUnwritten(e, source, [item("Renew", [])], INTAKE_QUOTE_MISSING);
  });

  test("a quote that differs only in line breaks and emphasis is accepted", async () => {
    const e = setup("o2b-intake-emphasis-");
    const source = await claudeSource(e);
    const { answer } = intakeWithSpy(e, source, [
      item("Write the release notes", [quote("write the release notes", 2, "user")]),
    ]);
    expect(answer.refused).toBeNull();
    const entry = cardsOf(e)[0]!.evidence[0]!.entry;
    expect(entry.checked).toBe(true);
    expect(entry.span).toEqual(locateQuote("write the release notes", TURNS[2]!.text));
  });

  test("a second host format: roles and indexes through the Hermes adapter", async () => {
    const e = setup("o2b-intake-hermes-");
    const turns: ReadonlyArray<FixtureTurn> = [
      { role: "user", text: "Écris les notes de migration avant vendredi." },
      { role: "assistant", text: "I will write the migration notes by Friday." },
    ];
    const path = writeHermesTranscript(transcriptPath(e.parent, "h-1"), turns);
    const read = await readSessionTurns(path, BOARD_HOST.sessions);
    expect(read?.adapter).toBe("hermes");
    expect(read?.turns.map((t) => [t.index, t.role])).toEqual([
      [0, "user"],
      [1, "assistant"],
    ]);
    const source = await sessionSource(path, "h-1", "root-h");
    const { answer } = intakeWithSpy(e, source, [
      item("Notes de migration", [quote("Écris les notes de migration", 0, "user")]),
      item(
        "Migration notes",
        [quote("I will write the migration notes by Friday", 1, "assistant")],
        {
          debtor: "agent:dream-agent",
        },
      ),
    ]);
    expect(answer.refused).toBeNull();
    expect(
      cardsOf(e)
        .map((c) => [c.title, c.evidence[0]!.entry.turn, c.evidence[0]!.entry.role])
        .toSorted(),
    ).toEqual([
      ["Migration notes", 1, "assistant"],
      ["Notes de migration", 0, "user"],
    ]);
  });

  test("a vault note the reach admits is a source; one it withholds is not read", () => {
    const e = setup("o2b-intake-note-");
    mkdirSync(join(e.vault, "notes"), { recursive: true });
    writeFileSync(
      join(e.vault, "notes", "plan.md"),
      "# Plan\n\n- Book the venue for the meetup.\n",
    );
    const source: IntakeSource = { kind: "note", note: "notes/plan.md" };
    const items = [item("Book the venue", [quote("Book the venue for the meetup", null, "user")])];
    // The reads of the note's file, observed (review of WP8: a read the refusal alone cannot show).
    const notePath = join(e.vault, "notes", "plan.md");
    const reads = spyOn(fs, "readFileSync");
    const noteReads = (): number =>
      reads.mock.calls.filter((args) => String(args[0]) === notePath).length;
    try {
      expectRefusedUnwritten(
        e,
        source,
        items,
        INTAKE_QUOTE_MISSING,
        queueContext({ readable: (rel) => rel !== "notes/plan.md" }),
      );
      expect(noteReads()).toBe(0);
      // The reach that admits it reads it: the spy sees the read when there is one.
      expect(intakeWithSpy(e, source, items).answer.refused).toBeNull();
      expect(noteReads()).toBeGreaterThan(0);
    } finally {
      reads.mockRestore();
    }
    const created = cardsOf(e)[0]!;
    expect(created.source).toBe("note:notes/plan.md");
    expect(created.evidence[0]!.entry).toMatchObject({
      session: null,
      turn: null,
      role: "user",
      checked: true,
      generated: false,
      lineage_root: LINEAGE_UNKNOWN,
    });
  });

  test("a quote of a note that the note does not hold is refused", () => {
    const e = setup("o2b-intake-note-missing-");
    mkdirSync(join(e.vault, "notes"), { recursive: true });
    writeFileSync(join(e.vault, "notes", "plan.md"), "Book the venue.\n");
    expectRefusedUnwritten(
      e,
      { kind: "note", note: "notes/plan.md" },
      [item("Hire a band", [quote("hire a band", null, "user")])],
      INTAKE_QUOTE_MISSING,
    );
    expectRefusedUnwritten(
      e,
      { kind: "note", note: "../outside.md" },
      [item("Hire a band", [quote("hire a band", null, "user")])],
      INTAKE_QUOTE_MISSING,
    );
  });

  test("a model never writes a quote it could not read: a session without its turns is refused", () => {
    const e = setup("o2b-intake-unread-");
    const source: IntakeSource = {
      kind: "session",
      session: "s-9",
      turns: null,
      lineageRoot: null,
    };
    expectRefusedUnwritten(
      e,
      source,
      [item("Renew", [quote("renew the house policy", 0, "user")])],
      INTAKE_QUOTE_MISSING,
    );
  });
});

describe("generated sources are refused (8.2a)", () => {
  const renew = [item("Renew the house policy", [quote("Renew the house policy", null, "user")])];

  test("a page of the board family in the default view folder", () => {
    const e = setup("o2b-intake-family-");
    for (const rel of [
      `${VIEW_DEFAULT_DIR}/${VIEW_BOARD_PAGE}`,
      `${VIEW_DEFAULT_DIR}/${VIEW_BOARD_BASE}`,
      `${VIEW_DEFAULT_DIR}/${VIEW_BOARD_CARDS_DIR}/c-01abcdef.md`,
      `${VIEW_DEFAULT_DIR}/${VIEW_BOARD_PROJECTS_DIR}/app-abcdef.md`,
    ]) {
      const answer = expectRefusedUnwritten(e, note(e, rel), renew, INTAKE_GENERATED_SOURCE);
      expect(answer.refused?.message).toContain(rel);
    }
    // The same name outside the view folder is the user's own note.
    const { answer } = intakeWithSpy(e, note(e, `notes/${VIEW_BOARD_PAGE}`), renew);
    expect(answer.refused).toBeNull();
  });

  test("with the view folder at the vault root, board.md in any case is refused and boards.md is not", () => {
    const e = setup("o2b-intake-root-");
    appendFileSync(e.configPath, `${VIEW_TARGET_CONFIG_KEY}: ${e.vault}\n`);
    expectRefusedUnwritten(e, note(e, VIEW_BOARD_PAGE), renew, INTAKE_GENERATED_SOURCE);
    const upper = VIEW_BOARD_PAGE.charAt(0).toUpperCase() + VIEW_BOARD_PAGE.slice(1);
    expectRefusedUnwritten(e, note(e, upper), renew, INTAKE_GENERATED_SOURCE);
    const { answer } = intakeWithSpy(e, note(e, "boards.md"), renew);
    expect(answer.refused).toBeNull();
  });

  test("with the view folder elsewhere, board.md at the vault root is the user's note", () => {
    const e = setup("o2b-intake-root-user-");
    const { answer } = intakeWithSpy(e, note(e, VIEW_BOARD_PAGE), renew);
    expect(answer.refused).toBeNull();
  });

  test("the board's HTML page, in this device's board folder", () => {
    const e = setup("o2b-intake-html-");
    const store = configuredBoardStore(boardStoreWith(e.configPath, BOARD_FOLD))!;
    const page = join(store.deviceStateDir, "board", "board.html");
    mkdirSync(dirname(page), { recursive: true });
    writeFileSync(page, "<li>Renew the house policy</li>\n", "utf8");
    expectRefusedUnwritten(
      e,
      { kind: "session", session: "s-html", path: page, turns: null, lineageRoot: null },
      [item("Renew the house policy", [quote("Renew the house policy", 0, "user")])],
      INTAKE_GENERATED_SOURCE,
    );
  });

  test("a quote holding a board identity", async () => {
    const e = setup("o2b-intake-identity-");
    const lines = [
      "c-01abcdef send the report",
      "pledge:send-report is due",
      "obligation:rent@2026-12-01 is open",
      "milestone:01JD5Z7Y8X9W0V1T2S3R4Q5P6N/m1 waits",
    ];
    const turns: FixtureTurn[] = [
      { role: "user", text: "What is on the board?" },
      ...lines.map((text) => ({ role: "assistant" as const, text: `Here: ${text}.` })),
    ];
    const source = await claudeSource(e, "s-2", turns);
    for (const [i, line] of lines.entries()) {
      expectRefusedUnwritten(
        e,
        source,
        [item("Send the report", [quote(line, i + 1, "assistant")], { debtor: "agent:x" })],
        INTAKE_GENERATED_SOURCE,
      );
    }
  });

  test("a quote claimed for a tool turn, and one whose turn is tool output", async () => {
    const e = setup("o2b-intake-tool-");
    const source = await claudeSource(e);
    expectRefusedUnwritten(
      e,
      source,
      [item("Renew", [quote("renew the house policy", 0, "tool")])],
      INTAKE_GENERATED_SOURCE,
    );
    // A tool turn given in a source's turns (no shipped adapter gives one: see below).
    const withTool: IntakeSource = {
      kind: "session",
      session: "s-3",
      turns: [
        { index: 0, role: "user", text: "Show me the board." },
        { index: 1, role: "tool", text: "To do: Renew the house policy" },
      ],
      lineageRoot: "root-3",
    };
    expectRefusedUnwritten(
      e,
      withTool,
      [item("Renew", [quote("Renew the house policy", 1, "user")])],
      INTAKE_GENERATED_SOURCE,
    );
  });

  test("a user line the host or a model wrote is generated whatever role is claimed; the typed line is accepted", async () => {
    // Lead ruling on design D7.1: an `isMeta` line (a command's expansion, a
    // skill's body) and an `isCompactSummary` line (a compaction's summary)
    // are user lines nobody typed.
    const e = setup("o2b-intake-inserted-");
    const source = await claudeSource(e, "s-ins", [
      { role: "user", text: "Run the full suite before every merge.", inserted: "meta" },
      { role: "user", text: "Rewrite the parser in the next session.", inserted: "summary" },
      { role: "user", text: "Please update the changelog today." },
    ]);
    for (const [words, turn, role] of [
      ["Run the full suite before every merge.", 0, "user"],
      ["Run the full suite before every merge.", 0, "assistant"],
      ["Rewrite the parser in the next session.", 1, "user"],
    ] as const) {
      const answer = expectRefusedUnwritten(
        e,
        source,
        [item("Inserted", [quote(words, turn, role)])],
        INTAKE_GENERATED_SOURCE,
      );
      expect(answer.refused?.quote).toBe(words);
    }
    const { answer } = intakeWithSpy(e, source, [
      item("Update the changelog", [quote("update the changelog today", 2, "user")]),
    ]);
    expect({ refused: answer.refused, written: answer.written.length }).toEqual({
      refused: null,
      written: 1,
    });
  });

  test("a background task's notification is no source of a quote", async () => {
    const e = setup("o2b-intake-notification-");
    const words = "Renew the house policy this week.";
    const text = `<task-notification>\n${words}\n</task-notification>`;
    const source = await claudeSource(e, "s-note", [
      { role: "user", text, inserted: "notification" },
    ]);
    const answer = expectRefusedUnwritten(
      e,
      source,
      [item("Renew the policy", [quote(words, 0, "user")])],
      INTAKE_GENERATED_SOURCE,
    );
    expect(answer.refused?.quote).toBe(words);
    // The same words without the mark are a source: the refusal is the mark's.
    const typed = await claudeSource(e, "s-typed", [{ role: "user", text }]);
    const { answer: taken } = intakeWithSpy(e, typed, [
      item("Renew the policy", [quote(words, 0, "user")]),
    ]);
    expect(taken.written.length).toBe(1);
  });

  test("two sessions whose only requests are inserted lines promote nothing", async () => {
    const e = setup("o2b-intake-inserted-two-");
    const words = "Rewrite the parser before the release.";
    const first = await claudeSource(
      e,
      "s-ins-a",
      [{ role: "user", text: words, inserted: "meta" }],
      "root-a",
    );
    const second = await claudeSource(
      e,
      "s-ins-b",
      [{ role: "user", text: words, inserted: "summary" }],
      "root-b",
    );
    for (const source of [first, second]) {
      expectRefusedUnwritten(
        e,
        source,
        [item("Rewrite the parser", [quote(words, 0, "user")])],
        INTAKE_GENERATED_SOURCE,
      );
    }
    expect(cardsOf(e)).toEqual([]);
  });

  test("through the Claude adapter, a quote copied from a tool result is in no turn", async () => {
    // The shipped adapters give no tool turn (lead ruling on the stop of 8.2a):
    // the words a tool printed are found in no user or assistant turn, so the
    // intake is refused as a missing quote, and nothing is written.
    const e = setup("o2b-intake-tool-claude-");
    const source = await claudeSource(e, "s-4", [
      { role: "user", text: "Show me the board." },
      { role: "tool", text: "To do: Renew the house policy" },
      { role: "assistant", text: "Your board has one card." },
    ]);
    const turns = (source as { turns: ReadonlyArray<{ role: string; text: string }> }).turns;
    expect(turns.map((t) => [t.role, t.text])).toEqual([
      ["user", "Show me the board."],
      ["user", ""],
      ["assistant", "Your board has one card."],
    ]);
    expectRefusedUnwritten(
      e,
      source,
      [item("Renew", [quote("Renew the house policy", 1, "user")])],
      INTAKE_QUOTE_MISSING,
    );
  });
});

describe("text bounds and the writer's own refusals (8.2a)", () => {
  test("a title past 200 characters or of two lines is refused, never truncated", async () => {
    const e = setup("o2b-intake-title-");
    const source = await claudeSource(e);
    const q = [quote("renew the house policy", 0, "user")];
    const long = expectWriterRefusal(e, source, [item("r".repeat(201), q)], REFUSAL_MALFORMED);
    expect(long.refused?.message).toContain("title");
    expect(long.refused?.item?.title).toBe("r".repeat(201));
    expectWriterRefusal(e, source, [item("Renew\nthe policy", q)], REFUSAL_MALFORMED);
    // At the bound it is written whole.
    const { answer } = intakeWithSpy(e, source, [item("t".repeat(200), q)]);
    expect(answer.refused).toBeNull();
    expect(cardsOf(e)[0]!.title).toBe("t".repeat(200));
  });

  test("a quote past 4000 characters is refused by the writer, never truncated", async () => {
    const e = setup("o2b-intake-quote-");
    const words = Array.from({ length: 900 }, (_, i) => `w${i}`).join(" ");
    expect(words.length).toBeGreaterThan(4000);
    const source = await claudeSource(e, "s-5", [{ role: "user", text: words }]);
    const answer = expectWriterRefusal(
      e,
      source,
      [item("Read the words", [quote(words, 0, "user")])],
      REFUSAL_MALFORMED,
    );
    expect(answer.refused?.message).toContain("evidence");
  });

  test("a one-line field past 500 characters (the source's session) is refused by the writer", async () => {
    const e = setup("o2b-intake-session-");
    const session = "s".repeat(500);
    const source = await claudeSource(e, session);
    const answer = expectWriterRefusal(
      e,
      source,
      [item("Renew", [quote("renew the house policy", 0, "user")])],
      REFUSAL_MALFORMED,
    );
    expect(answer.refused?.message).toContain("source");
  });

  test("a machine without the private partition answers needs-private, the writer never called", async () => {
    // Review of WP8, finding 5: the held check comes first, so the writer is not reached.
    const e = setup("o2b-intake-shared-", ["shared"]);
    const source = await claudeSource(e);
    const answer = expectRefusedUnwritten(
      e,
      source,
      [item("Renew", [quote("renew the house policy", 0, "user")])],
      "needs-private",
    );
    expect(answer.refused?.item).toBeNull();
  });
});

describe("written identities", () => {
  test("the answer names each written card by its short identity, in the order of the items", async () => {
    const e = setup("o2b-intake-ids-");
    const source = await claudeSource(e);
    const { answer } = intakeWithSpy(e, source, [
      item("Renew the house policy", [quote("renew the house policy", 0, "user")]),
      item("Write the release notes", [quote("write the release notes", 2, "user")]),
    ]);
    const cards = cardsOf(e);
    const idOf = (title: string): string => shortCardId(cards.find((c) => c.title === title)!.id);
    expect(answer.written).toEqual([
      idOf("Renew the house policy"),
      idOf("Write the release notes"),
    ]);
  });
});
