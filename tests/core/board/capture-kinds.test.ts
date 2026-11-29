/**
 * Capture: kinds, quotes and bounds (task-board WP9 9.1a; design D6, D6.7,
 * D7.1, D7.2, L1; spec board-capture "Explicit sources are captured by
 * default", "An unfinished explicit request becomes an accepted card", "An
 * agent promise becomes a card owed by the agent", "Discovered work and
 * review findings wait in Inbox", board-inbox "Talk, passing dates and
 * findings go to Inbox").
 *
 * Every item lands where its kind says; every record lies in this device's
 * shards of the private partition; a quote passes the intake's own check
 * against the session's turns when the caller read them (refused when it
 * is not in a turn it may claim, never recorded as relayed instead) and is
 * relayed only when they could not be read; a text past its bound is
 * refused with the field named, nothing cut.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { BOARD_TITLE_MAX_CHARS } from "../../../src/core/board/constants.ts";
import type { SourceTurn } from "../../../src/core/board/provenance.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import * as dualWrite from "../../../src/core/store/dual-write.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  agentCapture,
  capture,
  captured,
  cardOf,
  cards,
  one,
  privateBoard,
} from "./fixtures/capture.ts";
import { transcriptPath, writeClaudeTranscript } from "./fixtures/intake.ts";
import { boardRecords, treeState } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const setup = (prefix: string): StoreEnv => (env = makeStoreEnv(prefix));

/** A text of words, `n` characters long. */
const long = (n: number): string => "word ".repeat(Math.ceil(n / 5)).slice(0, n);

describe("items by kind (design D6)", () => {
  test("next-step, promise and request in To do, waiting in Waiting, discovered and finding in Inbox", () => {
    const e = setup("o2b-capture-kinds-");
    const origin = one(capture(e.vault, [captured("next-step", "Write the release notes")]));
    const answer = capture(e.vault, [
      captured("promise", "Send the summary tomorrow", "I will send the summary tomorrow"),
      captured("request", "Fix the login bug", "please fix the login bug"),
      captured("waiting", "Get the access key", "waiting for the access key from ops", {
        waiting_for: "the access key from ops",
        waiting_on: "other",
      }),
      captured("discovered", "Flaky date test", "the date test fails on Mondays", {
        discovered_from: origin.identity,
      }),
      captured("finding", "Unchecked null in the parser", "the parser does not check for null"),
    ]);
    expect(answer.refused).toBeNull();
    const landed = answer.results.map((r) => {
      const card = cardOf(r.identity);
      return [r.result, card.column, card.origin, card.debtor];
    });
    expect(landed).toEqual([
      ["created", "todo", "promise", "agent:agent-a"],
      ["created", "todo", "request", "user"],
      ["created", "waiting", "waiting", "user"],
      ["created", "inbox", "discovered", "user"],
      ["created", "inbox", "finding", "user"],
    ]);
    expect(cardOf(origin.identity).column).toBe("todo");
    expect(cardOf(answer.results[3]!.identity).discoveredFrom).toBe(cardOf(origin.identity).id);
    expect(cardOf(answer.results[2]!.identity).waitingFor).toBe("the access key from ops");
    // The request's quote is its relay; every card's source is the session.
    expect(cards().every((c) => c.source === "session:s-1")).toBe(true);
  });

  test("a request without the user's words is refused and nothing is written: an empty quote, a quote of spaces, no quote at all", () => {
    const e = setup("o2b-capture-noquote-");
    const before = treeState(e.storeRoot);
    for (const quote of ["", "   \t ", undefined]) {
      const answer = capture(e.vault, [
        { kind: "request", title: "Fix the login bug", ...(quote !== undefined ? { quote } : {}) },
      ]);
      expect([one(answer).refusal?.code, one(answer).refusal?.field]).toEqual([
        "quote-missing",
        "quote",
      ]);
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("one batch mixing a promise, 'we should' talk, a date in passing and a request", () => {
    const e = setup("o2b-capture-batch-");
    const answer = capture(e.vault, [
      captured("promise", "Draft the plan", "I will draft the plan after lunch"),
      captured("discovered", "Rewrite the importer", "we should rewrite the importer some day"),
      captured("finding", "Conference on 2026-12-03", "the conference is on 2026-12-03 by the way"),
      captured("request", "Book the venue", "book the venue for the offsite"),
    ]);
    expect(answer.results.map((r) => cardOf(r.identity).column)).toEqual([
      "todo",
      "inbox",
      "inbox",
      "todo",
    ]);
  });

  test("a promise is owed by the agent: the same title as the user's next step gives two cards", () => {
    const e = setup("o2b-capture-debtors-");
    const answer = capture(e.vault, [
      captured("next-step", "Send the report"),
      captured("promise", "Send the report", "I will send the report"),
    ]);
    expect(answer.results.map((r) => r.result)).toEqual(["created", "created"]);
    expect(
      cards()
        .map((c) => c.debtor)
        .toSorted(),
    ).toEqual(["agent:agent-a", "user"]);
  });

  test("every record a capture writes lies in this device's private board shards (L1), each appended inside the board's writer", () => {
    const e = setup("o2b-capture-local-");
    // Every store append of the call is made inside writeBoardRecords (ruling 10 on the review of WP9).
    const realWrite = boardWrite.writeBoardRecords;
    const realAppend = dualWrite.appendStoreRecords;
    let inside = 0;
    const appends: boolean[] = [];
    const writer = spyOn(boardWrite, "writeBoardRecords").mockImplementation((...args) => {
      inside += 1;
      try {
        return realWrite(...args);
      } finally {
        inside -= 1;
      }
    });
    const append = spyOn(dualWrite, "appendStoreRecords").mockImplementation((...args) => {
      appends.push(inside > 0);
      return realAppend(...args);
    });
    let writes = 0;
    try {
      capture(e.vault, [
        captured("next-step", "Write the release notes"),
        captured("finding", "Unchecked null in the parser"),
      ]);
      writes = writer.mock.calls.length;
    } finally {
      append.mockRestore();
      writer.mockRestore();
    }
    expect(writes).toBe(2);
    expect(appends).toEqual([true, true]);
    const records = privateBoard(e.storeRoot);
    expect(records.length).toBe(2);
    expect(new Set(records.map((r) => r.device))).toEqual(new Set(["dev-a"]));
    expect(records.every((r) => r.record.body["retry"] !== undefined)).toBe(true);
    expect(boardRecords(e.storeRoot, "shared")).toEqual([]);
  });
});

/** A session of four turns: the user's request, the agent's promise, a command's expansion, a sub-agent's prompt. */
const TURNS: ReadonlyArray<SourceTurn> = [
  { index: 0, role: "user", text: "Please fix the login bug before Friday." },
  { index: 1, role: "assistant", text: "I will send the summary tomorrow morning." },
  { index: 2, role: "user", text: "Rotate the deploy keys now.", inserted: true },
  { index: 3, role: "user", text: "Audit the cache layer.", sidechain: true, agentId: "a1" },
  { index: 4, role: "tool", text: "Migrate the billing tables." },
];
/**
 * The session as the caller read it: the given turns, and the Claude
 * transcript file the adapter of the corroboration is detected from (review
 * of WP11, ruling 3: with no file the root would be unknown).
 */
const read = (turns: ReadonlyArray<SourceTurn> | null = TURNS) => {
  const path = writeClaudeTranscript(transcriptPath(env!.parent, "s-1"), "s-1", [
    { role: "user", text: "Please fix the login bug before Friday." },
  ]);
  return agentCapture({ transcript: { path, turns, adapter: "claude", lineageRoot: "root-1" } });
};

describe("a capture's quote passes the intake's own check", () => {
  test("with the turns read: found in the turn its kind claims, checked, with its turn and span", () => {
    const e = setup("o2b-capture-checked-");
    const answer = capture(
      e.vault,
      [
        captured("request", "Fix the login bug", "fix the login bug"),
        captured("promise", "Send the summary", "send the summary tomorrow"),
      ],
      read(),
    );
    const [request, promise] = answer.results.map((r) => cardOf(r.identity).evidence[0]!.entry);
    expect(request).toMatchObject({ turn: 0, role: "user", checked: true, lineage_root: "root-1" });
    expect(request?.span).not.toBeNull();
    expect(promise).toMatchObject({ turn: 1, role: "assistant", checked: true });
  });

  test("with the turns read: a quote in no turn it may claim is refused, never recorded as relayed", () => {
    const e = setup("o2b-capture-refused-quotes-");
    const before = treeState(e.storeRoot);
    const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
      [captured("request", "Fix the logout bug", "fix the logout bug"), "quote-missing"],
      // A request is the user's words: the agent's promise is in an assistant turn.
      [captured("request", "Send the summary", "send the summary tomorrow"), "quote-missing"],
      [captured("request", "Rotate keys", "Rotate the deploy keys"), "generated-source"],
      [captured("request", "Audit the cache", "Audit the cache layer"), "generated-source"],
      [captured("next-step", "Migrate billing", "Migrate the billing tables"), "generated-source"],
      [captured("request", "Fix it", "fix"), "quote-missing"],
      [captured("next-step", "Close c-0123abcd", "close c-0123abcd please"), "generated-source"],
    ];
    for (const [item, code] of cases) {
      const result = one(capture(e.vault, [item], read()));
      expect({ title: item["title"], code: result.refusal?.code }).toEqual({
        title: item["title"],
        code,
      });
      expect(result.refusal?.field).toBe("quote");
    }
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("with the turns not read: the quote is relayed, checked false, no turn and no span", () => {
    const e = setup("o2b-capture-relayed-");
    const result = one(capture(e.vault, [captured("request", "Fix the logout bug")], read(null)));
    expect(result.result).toBe("created");
    expect(cardOf(result.identity).evidence[0]!.entry).toMatchObject({
      quote: "Fix the logout bug",
      role: "user",
      turn: null,
      span: null,
      checked: false,
      lineage_root: "root-1",
    });
    // A live capture, the transcript not read at all: relayed too.
    const live = one(capture(e.vault, [captured("next-step", "Write the changelog entry")]));
    expect(cardOf(live.identity).evidence[0]!.entry.checked).toBe(false);
  });

  test("a quote of fewer than two words is refused even when relayed", () => {
    const e = setup("o2b-capture-short-");
    const result = one(capture(e.vault, [captured("next-step", "Deploy", "deploy")]));
    expect(result.refusal?.code).toBe("quote-missing");
    expect(cards()).toEqual([]);
  });
});

describe("text bounds: refused with the field named, nothing cut (design D2 item 4)", () => {
  test("a title, a waiting_for, a quote and a request's quote past their bounds", () => {
    const e = setup("o2b-capture-bounds-");
    const before = treeState(e.storeRoot);
    const cases: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
      [captured("next-step", long(BOARD_TITLE_MAX_CHARS + 1).trim() + "x", "two words"), "title"],
      [captured("next-step", "First line\nsecond line", "two words"), "title"],
      [
        captured("waiting", "Wait for the key", "two words", {
          waiting_for: long(501).trim() + "y",
        }),
        "waiting_for",
      ],
      [captured("next-step", "Long quote", long(4001).trim() + "z"), "quote"],
      // A request's quote is its relay: one line of at most 500 characters.
      [captured("request", "Long request", long(501).trim() + "w"), "quote"],
      [captured("request", "Two-line request", "fix the bug\nand the test"), "quote"],
    ];
    for (const [item, field] of cases) {
      const result = one(capture(e.vault, [item]));
      expect({
        title: item["title"],
        code: result.refusal?.code,
        field: result.refusal?.field,
      }).toEqual({ title: item["title"], code: "malformed", field });
    }
    expect(treeState(e.storeRoot)).toEqual(before);
    const fits = one(capture(e.vault, [captured("next-step", "t".repeat(199) + "u", "two words")]));
    expect(cardOf(fits.identity).title.length).toBe(BOARD_TITLE_MAX_CHARS);
  });

  test("an item field the card does not have (privacy) refuses the whole call, naming it", () => {
    const e = setup("o2b-capture-privacy-");
    const before = treeState(e.storeRoot);
    const answer = capture(e.vault, [
      captured("next-step", "Write the release notes"),
      captured("next-step", "Buy a present", "buy a present", { privacy: "private" }),
    ]);
    expect(answer.refused).toMatchObject({ code: "unknown-field", field: "privacy" });
    expect(answer.results).toEqual([]);
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});
