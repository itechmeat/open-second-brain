/**
 * Capture: the lead rulings on the code review of WP9 (task-board; design
 * D6.4, D6.7, Limits; spec board-capture "A retry or a repeat never makes
 * a second card", "An unfinished explicit request becomes an accepted
 * card"). Rulings 1 to 5, 7 and 8 and the test gaps of ruling 9; the
 * checkpoint's own step (ruling 6) is in `tests/mcp/session-checkpoint.test.ts`
 * and the command's exit codes in `tests/cli/brain-board-capture.test.ts`.
 */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { chmodSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import * as actionWrites from "../../../src/core/board/action-writes.ts";
import { captureAction } from "../../../src/core/board/capture-action.ts";
import { captureRetryKey } from "../../../src/core/board/capture.ts";
import { checkCheckpointStep } from "../../../src/core/board/capture-check.ts";
import { checkCaptureQuote } from "../../../src/core/board/intake.ts";
import { expireInbox } from "../../../src/core/board/expire.ts";
import * as resolver from "../../../src/core/board/project-resolver.ts";
import * as projection from "../../../src/core/board/projection.ts";
import * as boardWrite from "../../../src/core/board/write.ts";
import { configuredBoardStore } from "../../../src/core/board/read.ts";
import { renderWhyText } from "../../../src/core/board/render-text.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { DAY, humanContext, ok } from "./fixtures/actions.ts";
import {
  agentCapture,
  capture,
  captured,
  cardOf,
  cards,
  one,
  privateBoard,
} from "./fixtures/capture.ts";
import { cardCreate, pledge, treeState, writeBoard, writeSource } from "./fixtures/projection.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const restores: Array<() => void> = [];
let env: StoreEnv | undefined;
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.cleanup();
  env = undefined;
});

const setup = (prefix: string): StoreEnv => {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
};

/** The text a capture action answers for `items` in `context`. */
function textOf(vault: string, items: ReadonlyArray<Record<string, unknown>>, over = {}) {
  return captureAction(vault, { items }, agentCapture(over)).text;
}

/** An Inbox candidate `title`; its identity. */
function inboxCandidate(vault: string, title: string): string {
  const write = cardCreate(title, { column: "inbox", origin: "candidate" });
  writeBoard(vault, [write]);
  return cardOf(`c-${String(write.body["card"]).slice(-8).toLowerCase()}`).identity;
}

describe("ruling 1: a relayed quote is visible as relayed", () => {
  test("the text answer marks a created or an accepted card whose quote is relayed, and not one whose quote was checked", () => {
    const e = setup("o2b-capture-review-relayed-");
    inboxCandidate(e.vault, "write the migration notes");
    const relayed = textOf(e.vault, [
      captured("request", "Fix the login bug", "fix the login bug"),
      captured("request", "Write the migration notes", "write the migration notes please"),
    ]).split("\n");
    expect(relayed[0]).toMatch(
      /^created c-[0-9a-z]{8}: todo, no project, relayed, not checked: Fix the login bug$/u,
    );
    expect(relayed[1]).toMatch(
      /^accepted c-[0-9a-z]{8}: todo, no project, relayed, not checked: Write the migration notes$/u,
    );
    const checked = textOf(
      e.vault,
      [captured("request", "Fix the logout bug", "fix the logout bug")],
      {
        session: "s-2",
        transcript: {
          turns: [{ index: 0, role: "user", text: "Please fix the logout bug." }],
          adapter: "claude",
          lineageRoot: "root-2",
        },
      },
    );
    expect(checked).toMatch(/^created c-[0-9a-z]{8}: todo, no project: Fix the logout bug$/u);
  });

  test("why, as JSON and as text, shows for every quote whether it was checked", () => {
    const e = setup("o2b-capture-review-why-checked-");
    const first = one(
      capture(e.vault, [captured("request", "Fix the login bug", "fix the login bug")]),
    );
    const second = capture(
      e.vault,
      [captured("request", "Fix the login bug", "fix the login bug now")],
      {
        ...agentCapture({
          session: "s-2",
          transcript: {
            turns: [{ index: 0, role: "user", text: "Please fix the login bug now." }],
            adapter: "claude",
            lineageRoot: "root-2",
          },
        }),
      },
    );
    expect(one(second).result).toBe("evidence-added");
    const why = ok(e.vault, { action: "why", id: first.identity! }, humanContext());
    const evidence = (why.answer as { evidence: Array<Record<string, unknown>> }).evidence;
    expect(evidence.map((x) => [x["quote"], x["checked"]])).toEqual([
      ["fix the login bug", false],
      ["fix the login bug now", true],
    ]);
    const text = renderWhyText(why.answer as Record<string, unknown>);
    expect(text).toContain('"checked": false');
    expect(text).toContain('"checked": true');
  });
});

describe("ruling 2: a title that normalises to nothing", () => {
  test("'!!!' and '???' are two items; the same title twice is one, by its retry key and by the equivalence", () => {
    const e = setup("o2b-capture-review-empty-title-");
    const answer = capture(e.vault, [
      captured("next-step", "!!!", "the first odd step"),
      captured("next-step", "???", "the second odd step"),
    ]);
    expect(answer.results.map((r) => r.result)).toEqual(["created", "created"]);
    expect(captureRetryKey("s-1", "next-step", "!!!", "user", undefined)).not.toBe(
      captureRetryKey("s-1", "next-step", "???", "user", undefined),
    );
    expect(
      one(capture(e.vault, [captured("next-step", " !!! ", "the first odd step")])).result,
    ).toBe("duplicate");
    const other = one(
      capture(
        e.vault,
        [captured("next-step", "???", "the second odd step")],
        agentCapture({ session: "s-2" }),
      ),
    );
    expect([other.result, other.identity]).toEqual(["evidence-added", answer.results[1]!.identity]);
    expect(cards().length).toBe(2);
  });

  test("a card may be titled C++, and a pledge titled '???' is matched by its trimmed title", () => {
    const e = setup("o2b-capture-review-empty-pledge-");
    expect(one(capture(e.vault, [captured("next-step", "C++", "learn some C++")])).result).toBe(
      "created",
    );
    pledge(e.vault, "???", "2099-06-25");
    const restated = one(capture(e.vault, [captured("next-step", "???", "the odd pledge again")]));
    expect(restated.result).toBe("on-board");
    expect(one(capture(e.vault, [captured("next-step", "!!!", "another odd step")])).result).toBe(
      "created",
    );
  });
});

describe("ruling 3: the projected items cannot all be read", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a pledge folder that cannot be listed: the card is created and the answer is partial, naming pledges (POSIX only)",
    () => {
      const e = setup("o2b-capture-review-partial-");
      pledge(e.vault, "Send the draft", "2099-06-25");
      const dir = join(e.vault, "Brain", "pledges");
      chmodSync(dir, 0o000);
      try {
        const answer = captureAction(
          e.vault,
          { items: [captured("next-step", "Send the draft", "send the draft")] },
          agentCapture(),
        );
        const results = (answer.answer as { results: Array<{ result: string }> }).results;
        expect(results.map((r) => r.result)).toEqual(["created"]);
        expect((answer.answer as { partial?: unknown }).partial).toEqual({ sources: ["pledges"] });
        expect(answer.text).toContain("not read whole: pledges");
      } finally {
        chmodSync(dir, 0o755);
      }
    },
  );

  test("a board that is refused is the whole call's refusal, before any write", () => {
    const e = setup("o2b-capture-review-board-refused-");
    const before = treeState(e.storeRoot);
    const spy = spyOn(projection, "buildBoard").mockImplementation(() => ({
      refused: "needs-private",
    }));
    restores.push(() => spy.mockRestore());
    const answer = capture(e.vault, [captured("next-step", "Write the notes", "write the notes")]);
    expect(answer.refused?.code).toBe("needs-private");
    expect(answer.results).toEqual([]);
    expect(treeState(e.storeRoot)).toEqual(before);
  });
});

describe("ruling 4: an on-board answer whose receipt was not written", () => {
  test.skipIf(CHMOD_CANNOT_DENY)("the text says not recorded; send again (POSIX only)", () => {
    const e = setup("o2b-capture-review-receipt-");
    pledge(e.vault, "Send the draft", "2099-06-25");
    // One card first, so this device's board folder exists.
    capture(e.vault, [captured("next-step", "Something else", "something else entirely")]);
    const dir = join(e.storeRoot, "private", "board", "dev-a");
    for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o444);
    chmodSync(dir, 0o555);
    try {
      const text = textOf(e.vault, [captured("next-step", "Send the draft", "send the draft")], {
        session: "s-9",
      });
      expect(text).toMatch(/^on-board pledge:\S+: not recorded; send again: Send the draft$/u);
    } finally {
      chmodSync(dir, 0o755);
      for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o644);
    }
  });
});

describe("ruling 5: nothing is thrown out of the item loop after a write", () => {
  test("a directory with no home folder named is the whole call's refusal, before any write", () => {
    const e = setup("o2b-capture-review-no-home-");
    const before = treeState(e.storeRoot);
    const { homeDir: _home, ...context } = agentCapture({ directory: e.parent });
    const answer = capture(
      e.vault,
      [captured("next-step", "Write the notes", "write the notes")],
      context,
    );
    expect(answer.refused?.code).toBe("malformed");
    expect(answer.refused?.message).toContain("home folder");
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a resolver error is that item's refusal with a code; the item before it stands", () => {
    const e = setup("o2b-capture-review-resolver-");
    const real = resolver.resolveBoardProject;
    let calls = 0;
    const spy = spyOn(resolver, "resolveBoardProject").mockImplementation((...args) => {
      calls += 1;
      if (calls === 2) throw new Error("the git probe failed");
      return real(...args);
    });
    restores.push(() => spy.mockRestore());
    const answer = capture(
      e.vault,
      [
        captured("next-step", "Write the notes", "write the notes"),
        captured("next-step", "Ship the beta", "ship the beta"),
        captured("next-step", "Tag the release", "tag the release"),
      ],
      agentCapture({ directory: e.parent }),
    );
    expect(answer.refused).toBeNull();
    expect(answer.results.map((r) => [r.result, r.refusal?.code ?? null])).toEqual([
      ["created", null],
      ["refused", "project-unresolved"],
      ["created", null],
    ]);
    expect(
      cards()
        .map((c) => c.title)
        .toSorted(),
    ).toEqual(["Tag the release", "Write the notes"]);
  });
});

describe("ruling 7: the waiting fields belong to a waiting item", () => {
  const VALUE = { waiting_for: "the access key from ops", waiting_on: "other" } as const;
  for (const field of ["waiting_for", "waiting_on"] as const) {
    test(`${field} on a next step is that item's refusal naming the field; nothing written`, () => {
      const e = setup(`o2b-capture-review-${field}-`);
      const before = treeState(e.storeRoot);
      const result = one(
        capture(e.vault, [
          captured("next-step", "Write the notes", "write the notes", { [field]: VALUE[field] }),
        ]),
      );
      expect([result.result, result.refusal?.code, result.refusal?.field]).toEqual([
        "refused",
        "malformed",
        field,
      ]);
      expect(treeState(e.storeRoot)).toEqual(before);
      // A waiting item takes it.
      expect(
        one(
          capture(e.vault, [
            captured("waiting", "The key", "the key from ops", {
              waiting_for: VALUE.waiting_for,
              [field]: VALUE[field],
            }),
          ]),
        ).result,
      ).toBe("created");
    });
  }
});

describe("ruling 8: two executions of one request answer from the fold", () => {
  test("the second, decided on the board the first saw, answers accepted or duplicate, never a refusal", () => {
    const e = setup("o2b-capture-review-twice-");
    const id = inboxCandidate(e.vault, "write the migration notes");
    const request = [
      captured("request", "Write the migration notes", "write the migration notes please"),
    ];
    const store = actionWrites.readLocal;
    // The second execution read the board before the first one wrote.
    const seen = store(configuredBoardStore(OWN_STORE)!, BOARD_TOPICS.foldTopics);
    const first = one(capture(e.vault, request));
    expect([first.result, first.identity]).toEqual(["accepted", id]);
    let calls = 0;
    const spy = spyOn(actionWrites, "readLocal").mockImplementation((...args) => {
      calls += 1;
      return calls === 1 ? seen : store(...args);
    });
    restores.push(() => spy.mockRestore());
    const second = one(capture(e.vault, request));
    expect(second.refusal).toBeNull();
    expect([second.identity, second.state]).toEqual([id, "todo"]);
    expect(["accepted", "duplicate"]).toContain(second.result);
    expect(cardOf(id).column).toBe("todo");
    expect(cards().length).toBe(1);
  });

  test("a next step created twice from one board state: the second answers a duplicate of the first card, never a refusal", () => {
    const e = setup("o2b-capture-review-create-twice-");
    const items = [captured("next-step", "Write the migration notes")];
    const store = actionWrites.readLocal;
    // The second execution read the board before the first one wrote.
    const seen = store(configuredBoardStore(OWN_STORE)!, BOARD_TOPICS.foldTopics);
    const first = one(capture(e.vault, items));
    expect(first.result).toBe("created");
    let calls = 0;
    const spy = spyOn(actionWrites, "readLocal").mockImplementation((...args) => {
      calls += 1;
      return calls === 1 ? seen : store(...args);
    });
    restores.push(() => spy.mockRestore());
    // The writer takes the second create: the fold folds it into the first card (an alias).
    const second = one(capture(e.vault, items));
    expect({
      result: second.result,
      identity: second.identity,
      state: second.state,
      refusal: second.refusal,
    }).toEqual({ result: "duplicate", identity: first.identity, state: "todo", refusal: null });
    expect(cards().length).toBe(1);
  });

  test("a quote two executions from one board state wrote twice is shown once: the card, why as JSON and as text (lead ruling on the report of WP11, item 3)", () => {
    const e = setup("o2b-capture-review-shown-once-");
    const items = [captured("request", "Write the migration notes", "write the migration notes")];
    const store = actionWrites.readLocal;
    const seen = store(configuredBoardStore(OWN_STORE)!, BOARD_TOPICS.foldTopics);
    const first = one(capture(e.vault, items));
    let calls = 0;
    const spy = spyOn(actionWrites, "readLocal").mockImplementation((...args) => {
      calls += 1;
      return calls === 1 ? seen : store(...args);
    });
    restores.push(() => spy.mockRestore());
    one(capture(e.vault, items));
    // The records stay as written: the quote is in two of them.
    const quoted = privateBoard(e.storeRoot).flatMap((r) =>
      ((r.record.body["evidence"] as Array<{ quote: string }> | undefined) ?? []).map(
        (x) => x.quote,
      ),
    );
    expect(quoted).toEqual(["write the migration notes", "write the migration notes"]);
    // The fold gives the identical entry once.
    expect(cardOf(first.identity).evidence.map((ev) => ev.entry.quote)).toEqual([
      "write the migration notes",
    ]);
    const why = ok(e.vault, { action: "why", id: first.identity! }, humanContext());
    const evidence = (why.answer as { evidence: Array<Record<string, unknown>> }).evidence;
    expect(evidence.map((x) => x["quote"])).toEqual(["write the migration notes"]);
    const text = renderWhyText(why.answer as Record<string, unknown>);
    expect(text.split('"write the migration notes"').length - 1).toBe(1);
  });
});

describe("ruling 5 on the review of WP10: the step's own record applied, the card moved on since", () => {
  test("a request accepted and then moved on by a record stamped ahead answers accepted with the card's current state, never not-applied", () => {
    const e = setup("o2b-capture-review-moved-on-");
    const id = inboxCandidate(e.vault, "write the migration notes");
    const store = actionWrites.readLocal;
    let wrote = false;
    const original = boardWrite.writeBoardRecords;
    const spyWrite = spyOn(boardWrite, "writeBoardRecords").mockImplementation((...args) => {
      wrote = true;
      return original(...args);
    });
    restores.push(() => spyWrite.mockRestore());
    // After the write, the fold shows the card moved on to Doing by a later record.
    const spy = spyOn(actionWrites, "readLocal").mockImplementation((...args) => {
      const read = store(...args);
      const card = [...read.fold.cards.values()].find((c) => c.identity === id);
      if (!wrote || card === undefined || card.state !== "todo") return read;
      const movedOn = new Map(read.fold.cards);
      movedOn.set(card.id, { ...card, state: "doing", column: "doing" });
      return { ...read, fold: { ...read.fold, cards: movedOn } };
    });
    restores.push(() => spy.mockRestore());
    const answer = one(
      capture(e.vault, [
        captured("request", "Write the migration notes", "write the migration notes"),
      ]),
    );
    expect([answer.result, answer.identity, answer.state, answer.refusal]).toEqual([
      "accepted",
      id,
      "doing",
      null,
    ]);
  });
});

describe("ruling 8 on the review of WP10: the checkpoint's waiver is no parameter of an exported function", () => {
  const source = {
    kind: "session" as const,
    session: "s-1",
    turns: null,
    adapter: null,
    lineageRoot: null,
  };
  const step = { quote: "Finish c-0123abcd", turn: null, role: "assistant" as const };

  test("checkCaptureQuote takes no waiver: an argument past the session host changes nothing", () => {
    const call = checkCaptureQuote as (...args: unknown[]) => ReturnType<typeof checkCaptureQuote>;
    for (const args of [
      [step, source, "mcp", BOARD_HOST.sessions],
      [step, source, "checkpoint", BOARD_HOST.sessions, true],
    ]) {
      const answer = call(...args);
      expect("reason" in answer ? answer.reason : null).toBe("generated-source");
    }
    // The quote, its source, the channel and the session host: no waiver is a parameter.
    expect(checkCaptureQuote.length).toBe(4);
  });

  test("the checkpoint's own step: its title as its quote, on the checkpoint channel only", () => {
    const own = { kind: "next-step", title: "Finish c-0123abcd", quote: "Finish c-0123abcd" };
    const grounded = checkCheckpointStep(own as never, source, "checkpoint", BOARD_HOST.sessions);
    expect("quote" in grounded ? grounded.quote : null).toBe("Finish c-0123abcd");
    for (const [item, channel] of [
      [own, "mcp"],
      [{ ...own, quote: "Finish c-0123abcd now" }, "checkpoint"],
      [{ ...own, kind: "request" }, "checkpoint"],
    ] as const) {
      const refused = checkCheckpointStep(item as never, source, channel, BOARD_HOST.sessions);
      expect("quote" in refused && typeof refused.quote === "string").toBe(false);
    }
  });
});

describe("ruling 9 on the review of WP11: captureAction on the cli and mcp channels cannot obtain the checkpoint's waivers", () => {
  for (const channel of ["cli", "mcp"] as const) {
    test(`on the ${channel} channel, even with checkpointSteps set: a step quoting a board identity and a one-word step are refused, nothing written`, () => {
      const e = setup(`o2b-capture-review-waiver-${channel}-`);
      const before = treeState(e.storeRoot);
      const action = captureAction(
        e.vault,
        {
          items: [captured("next-step", "Finish c-0123abcd"), captured("next-step", "Deploy")],
        },
        agentCapture({
          channel,
          agent: channel === "cli" ? "cli" : "agent-a",
          checkpointSteps: true,
        }),
      );
      const results = (action.answer as { results: Array<{ refusal: { code: string } | null }> })
        .results;
      expect(results.map((r) => r.refusal?.code)).toEqual(["generated-source", "quote-missing"]);
      expect(action.changed).toEqual([]);
      expect(cards()).toEqual([]);
      expect(treeState(e.storeRoot)).toEqual(before);
    });
  }
});

describe("ruling 9: the test gaps of the review", () => {
  test("two items of one call with one title: one card, the second a duplicate of it", () => {
    const e = setup("o2b-capture-review-one-title-");
    const answer = capture(e.vault, [
      captured("next-step", "Write the notes", "write the notes"),
      captured("next-step", "Write the notes", "write the notes"),
    ]);
    expect(answer.results.map((r) => r.result)).toEqual(["created", "duplicate"]);
    expect(answer.results[1]!.identity).toBe(answer.results[0]!.identity);
    expect(cards().length).toBe(1);
  });

  test("a card done before an equivalent capture: the capture of another session makes a new card, the retry a duplicate", () => {
    const e = setup("o2b-capture-review-done-");
    const first = one(
      capture(e.vault, [captured("next-step", "Write the notes", "write the notes")]),
    );
    ok(e.vault, { action: "close", id: first.identity!, reason: "done" }, humanContext());
    const retry = one(
      capture(e.vault, [captured("next-step", "Write the notes", "write the notes")]),
    );
    expect([retry.result, retry.identity, retry.state]).toEqual([
      "duplicate",
      first.identity,
      "done",
    ]);
    const again = one(
      capture(
        e.vault,
        [captured("next-step", "Write the notes", "write the notes")],
        agentCapture({ session: "s-2" }),
      ),
    );
    expect(again.result).toBe("created");
    expect(again.identity).not.toBe(first.identity);
  });

  test("a card merged away before an equivalent capture: the retry answers a duplicate, never a second card of its key", () => {
    const e = setup("o2b-capture-review-merged-");
    const [a, b] = capture(e.vault, [
      captured("next-step", "Write the notes", "write the notes"),
      captured("next-step", "Write the release notes", "write the release notes"),
    ]).results;
    ok(e.vault, { action: "merge", id: a!.identity!, into: b!.identity! }, humanContext());
    const retry = one(
      capture(e.vault, [captured("next-step", "Write the notes", "write the notes")]),
    );
    expect(retry.result).toBe("duplicate");
    expect(cards().length).toBe(2);
  });

  test("an expired card and a retry of its capture: a duplicate in history, nothing written", () => {
    const e = setup("o2b-capture-review-expired-");
    const first = one(
      capture(e.vault, [captured("finding", "Unchecked null", "unchecked null in the parser")]),
    );
    const later = Date.now() + 31 * DAY;
    setSystemTime(new Date(later));
    expect(
      expireInbox(e.vault, later, { source: OWN_STORE, boardHost: BOARD_HOST }).expired,
    ).toEqual([first.identity!]);
    expect(cardOf(first.identity).state).toBe("expired");
    const before = treeState(e.storeRoot);
    const retry = one(
      capture(e.vault, [captured("finding", "Unchecked null", "unchecked null in the parser")]),
    );
    expect([retry.result, retry.identity, retry.state]).toEqual([
      "duplicate",
      first.identity,
      "expired",
    ]);
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a quote found in an allowed and in a disallowed turn is checked in the allowed one", () => {
    const e = setup("o2b-capture-review-two-turns-");
    const turns = [
      { index: 0, role: "user" as const, text: "Please ship the beta today." },
      {
        index: 1,
        role: "user" as const,
        text: "ship the beta today",
        sidechain: true as const,
        agentId: "a1",
      },
      { index: 2, role: "tool" as const, text: "ship the beta today" },
    ];
    const result = one(
      capture(e.vault, [captured("request", "Ship the beta", "ship the beta today")], {
        ...agentCapture({ transcript: { turns, adapter: "claude", lineageRoot: "root-1" } }),
      }),
    );
    expect(result.result).toBe("created");
    expect(cardOf(result.identity).evidence[0]!.entry).toMatchObject({ turn: 0, checked: true });
  });

  test.skipIf(CHMOD_CANNOT_DENY)("board text is in no write-failed message (POSIX only)", () => {
    const e = setup("o2b-capture-review-write-failed-");
    capture(e.vault, [captured("next-step", "Held zqmarkerzq card", "held zqmarkerzq card")]);
    const dir = join(e.storeRoot, "private", "board", "dev-a");
    for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o444);
    chmodSync(dir, 0o555);
    try {
      const result = one(
        capture(e.vault, [captured("next-step", "New zqnewzq step", "new zqnewzq step")]),
      );
      expect(result.refusal?.code).toBe("write-failed");
      expect(result.refusal?.message).not.toContain("zqmarkerzq");
      expect(result.refusal?.message).not.toContain("zqnewzq");
    } finally {
      chmodSync(dir, 0o755);
      for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o644);
    }
  });

  test("every record a capture writes is on this device's board, nothing beside it", () => {
    const e = setup("o2b-capture-review-records-");
    capture(e.vault, [captured("next-step", "Write the notes", "write the notes")]);
    expect(privateBoard(e.storeRoot).length).toBe(1);
  });
});
