/**
 * The board actions (task-board WP5, task 5.1; design L1 to L4, D3.2, D9.1
 * to D9.5, D9.9, D26 `runBoardAction` and `explainItem`; spec board-views
 * "What should I do next", "Ready-made slices", "Why is this on the board",
 * "Management from chat names the identities it changed", "Another agent on
 * this machine reads the same board", board-cards "Cards are written to the
 * store whether or not the machine has switched").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import type { BoardActionAnswer } from "../../../src/core/board/actions.ts";
import { BOARD_NEEDS_PRIVATE } from "../../../src/core/board/constants.ts";
import { boardProjectKey } from "../../../src/core/board/project.ts";
import { readBoardFold, type BoardRead } from "../../../src/core/board/read.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { writeBoardRecords } from "../../../src/core/board/write.ts";
import { addPledge } from "../../../src/core/commitments/pledges.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { appendStoreRecords } from "../../../src/core/store/dual-write.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import {
  agentContext,
  clockForward,
  DAY,
  dayFromToday,
  humanContext,
  ok,
  run,
} from "./fixtures/actions.ts";
import {
  boardRecords,
  card,
  cardCreate,
  obligation,
  SOURCE_REL,
  treeState,
  writeBoard,
  writeSource,
} from "./fixtures/projection.ts";
import { evidenceEntry } from "./fixtures/records.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { BOARD_HOST } = await openInstall().boardHost();

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

function fold(e: StoreEnv): BoardRead {
  const answer = readBoardFold(e.vault, { source: OWN_STORE });
  if ("refused" in answer) throw new Error("refused");
  return answer;
}

/** The fold's card of `identity`. */
function cardOf(e: StoreEnv, identity: string) {
  return [...fold(e).fold.cards.values()].find((c) => c.identity === identity)!;
}

const records = (e: StoreEnv): number => boardRecords(e.storeRoot, "private").length;

/** A pledge added on the real today; its slug. */
function pledgeDue(vault: string, title: string, due: string, counterparties?: string[]): string {
  return addPledge(vault, {
    title,
    due,
    source: SOURCE_REL,
    evidence: ["I will send the draft by Thursday"],
    agent: "a",
    ...(counterparties !== undefined ? { counterparties } : {}),
  }).slug;
}

const items = (answer: BoardActionAnswer): Array<Record<string, unknown>> =>
  (answer.answer as { items: Array<Record<string, unknown>> }).items;

const ids = (answer: BoardActionAnswer): string[] => items(answer).map((i) => String(i.identity));

const change = (answer: BoardActionAnswer) => answer.changed;

// ----- management (D9.5) ---------------------------------------------------------

describe("every write names the identities it changed, with columns before and after", () => {
  test("accept, move, claim, release, note, defer, reopen, edit, dismiss, close and undo", () => {
    const e = setup("o2b-actions-writes-");
    const inbox = card(e.vault, "Renew the house policy", { column: "inbox", origin: "candidate" });
    const todo = card(e.vault, "Pack the books");

    expect(change(ok(e.vault, { action: "accept", id: inbox }))).toEqual([
      { identity: inbox, before: "inbox", after: "todo" },
    ]);
    expect(change(ok(e.vault, { action: "move", id: todo, column: "doing" }))).toEqual([
      { identity: todo, before: "todo", after: "doing" },
    ]);
    expect(change(ok(e.vault, { action: "claim", id: inbox }))).toEqual([
      { identity: inbox, before: "todo", after: "doing" },
    ]);
    expect(cardOf(e, inbox).claims.length).toBe(1);
    expect(change(ok(e.vault, { action: "release", id: inbox }))).toEqual([
      { identity: inbox, before: "doing", after: "doing" },
    ]);
    expect(cardOf(e, inbox).claims).toEqual([]);
    expect(change(ok(e.vault, { action: "note", id: inbox, progress: "called the bank" }))).toEqual(
      [{ identity: inbox, before: "doing", after: "doing" }],
    );
    expect(change(ok(e.vault, { action: "defer", id: todo, until: dayFromToday(3) }))).toEqual([
      { identity: todo, before: "doing", after: "deferred" },
    ]);
    expect(change(ok(e.vault, { action: "reopen", id: todo }))).toEqual([
      { identity: todo, before: "deferred", after: "doing" },
    ]);
    expect(change(ok(e.vault, { action: "edit", id: todo, title: "Pack every book" }))).toEqual([
      { identity: todo, before: "doing", after: "doing" },
    ]);
    expect(cardOf(e, todo).title).toBe("Pack every book");
    expect(change(ok(e.vault, { action: "close", id: todo, reason: "done" }))).toEqual([
      { identity: todo, before: "doing", after: "done" },
    ]);
    expect(change(ok(e.vault, { action: "undo", id: todo }))).toEqual([
      { identity: todo, before: "done", after: "doing" },
    ]);
    expect(change(ok(e.vault, { action: "dismiss", id: inbox }))).toEqual([
      { identity: inbox, before: "doing", after: "dismissed" },
    ]);
  });

  test("a projected item is moved, claimed and released through its placement", () => {
    const e = setup("o2b-actions-projected-");
    const identity = `pledge:${pledgeDue(e.vault, "Send the draft", dayFromToday(2))}`;
    expect(change(ok(e.vault, { action: "move", id: identity, column: "doing" }))).toEqual([
      { identity, before: "todo", after: "doing" },
    ]);
    expect(change(ok(e.vault, { action: "claim", id: identity }))).toEqual([
      { identity, before: "doing", after: "doing" },
    ]);
    expect(
      fold(e)
        .fold.placements.get(identity)
        ?.claims.map((c) => c.agent),
    ).toEqual(["cli"]);
    ok(e.vault, { action: "release", id: identity });
    expect(fold(e).fold.placements.get(identity)?.claims).toEqual([]);
    expect(ok(e.vault, { action: "move", id: identity, column: "doing" }).changed).toEqual([]);
    expect(run(e.vault, { action: "note", id: identity, progress: "x" }).refusal).toMatchObject({
      code: "unknown-target",
    });
  });

  test("a no-op answers unchanged and writes nothing", () => {
    const e = setup("o2b-actions-noop-");
    const id = card(e.vault, "Pack the books");
    ok(e.vault, { action: "move", id, column: "doing" });
    const before = treeState(e.storeRoot);
    const answer = ok(e.vault, { action: "move", id, column: "doing" });
    expect(answer.changed).toEqual([]);
    expect(answer.answer).toMatchObject({ unchanged: true });
    expect(answer.text).toContain("unchanged");
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a merge names both cards", () => {
    const e = setup("o2b-actions-merge-");
    const from = card(e.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
    const into = card(e.vault, "Renew the house policy");
    const answer = ok(e.vault, { action: "merge", id: from, into });
    expect(answer.changed).toEqual([
      { identity: from, before: "inbox", after: "merged" },
      { identity: into, before: "todo", after: "todo" },
    ]);
    expect(cardOf(e, into).mergedFrom.length).toBe(1);
  });

  test("an agent's done of an Inbox card with evidence and no relay is refused needs-relay, no mark", () => {
    const e = setup("o2b-actions-needs-relay-");
    const id = card(e.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
    const before = records(e);
    const answer = run(
      e.vault,
      { action: "close", id, reason: "done", evidence: "renewed it" },
      agentContext(),
    );
    expect(answer.refusal).toMatchObject({ code: "needs-relay" });
    expect(answer.changed).toEqual([]);
    expect(records(e)).toBe(before);
    const kept = cardOf(e, id);
    expect([kept.state, kept.proposals]).toEqual(["inbox", []]);
  });

  test("a title edit, a move to Waiting and a note holding a private region are accepted and shown", () => {
    const e = setup("o2b-actions-private-");
    const id = card(e.vault, "Renew the policy");
    ok(e.vault, { action: "edit", id, title: "Renew the <private>house</private> policy" });
    ok(e.vault, { action: "move", id, column: "waiting", waitingFor: "the broker's quote" });
    ok(e.vault, { action: "note", id, progress: "asked <private>Alex</private> for the number" });
    const shown = ok(e.vault, { action: "show" });
    const item = items(shown).find((i) => i.identity === id)!;
    expect(item).toMatchObject({
      title: "Renew the <private>house</private> policy",
      column: "waiting",
      waitingFor: "the broker's quote",
    });
    expect(item.note).toMatchObject({ progress: "asked <private>Alex</private> for the number" });
  });

  test("an ambiguous short id is refused listing the matches; nothing changes", () => {
    const e = setup("o2b-actions-ambiguous-");
    const a = card(e.vault, "Pack the books");
    const b = card(e.vault, "Pack the plates");
    let prefix = "c-";
    while (a.startsWith(prefix + a[prefix.length]!) && b.startsWith(prefix + a[prefix.length]!)) {
      prefix += a[prefix.length];
    }
    const before = records(e);
    const answer = run(e.vault, { action: "move", id: prefix, column: "doing" });
    expect(answer.refusal).toMatchObject({ code: "ambiguous-id" });
    expect([...answer.refusal!.names].toSorted()).toEqual([a, b].toSorted());
    expect(records(e)).toBe(before);
  });

  test("ack of a quiet or a merge proposal closes it and changes no column", () => {
    const e = setup("o2b-actions-ack-");
    const quiet = cardCreate("Renew the policy");
    const other = cardCreate("Renew the house policy");
    writeBoard(e.vault, [quiet, other]);
    const quietId = String(quiet.body["card"]);
    writeBoard(
      e.vault,
      [
        { kind: "card-proposal", body: { card: quietId, proposal: "quiet", seen: {} } },
        {
          kind: "card-proposal",
          body: { card: String(other.body["card"]), proposal: "merge", into: quietId, seen: {} },
        },
      ],
      "queue",
    );
    for (const raw of [quiet, other]) {
      const id = `c-${String(raw.body["card"]).slice(-8).toLowerCase()}`;
      expect(cardOf(e, id).proposals.length).toBe(1);
      const answer = ok(e.vault, { action: "ack", id });
      expect(answer.changed).toEqual([{ identity: id, before: "todo", after: "todo" }]);
      expect(cardOf(e, id).proposals).toEqual([]);
      expect(cardOf(e, id).state).toBe("todo");
    }
  });
});

// ----- why (D9.4) ----------------------------------------------------------------

describe("why", () => {
  test("a card: project and how, source, evidence with its flags, and the history applied or refused", () => {
    const e = setup("o2b-actions-why-card-");
    const write = cardCreate("Renew the policy", {
      project: "App",
      evidence: [
        evidenceEntry({ quote: "please renew it", span: { start: 0, end: 15 } }),
        evidenceEntry({
          quote: "renew it soon",
          role: "assistant",
          session: "s-2",
          turn: 7,
          lineage_root: "s-1",
          checked: false,
          generated: true,
          span: null,
        }),
      ],
    });
    writeBoard(e.vault, [write], "mcp");
    const id = `c-${String(write.body["card"]).slice(-8).toLowerCase()}`;
    ok(e.vault, { action: "move", id, column: "doing" });
    // An agent's dismissal without the user's words, left by an older writer: refused in the history.
    appendAsOldWriter(e, "card-close", {
      authority: "agent",
      card: String(write.body["card"]),
      reason: "dismissed",
      seen: {},
    });
    const why = ok(e.vault, { action: "why", id }).answer as Record<string, unknown>;
    expect(why).toMatchObject({
      identity: id,
      kind: "card",
      project: { key: boardProjectKey("App"), via: "explicit" },
      source: "session:s-1",
    });
    expect(why.evidence).toEqual([
      expect.objectContaining({
        quote: "please renew it",
        role: "user",
        session: "s-1",
        turn: 3,
        lineageRoot: "s-1",
        checked: true,
        generated: false,
      }),
      expect.objectContaining({
        quote: "renew it soon",
        role: "assistant",
        session: "s-2",
        turn: 7,
        lineageRoot: "s-1",
        checked: false,
        generated: true,
      }),
    ]);
    const history = why.history as Array<Record<string, unknown>>;
    expect(history.map((h) => [h.kind, h.authority, h.outcome])).toEqual([
      ["card-create", "agent", "applied"],
      ["card-move", "human", "applied"],
      ["card-close", "agent", "refused"],
    ]);
  });

  test("an obligation occurrence: cadence, due date, the lead rule and the page's completions", () => {
    const e = setup("o2b-actions-why-obligation-");
    const slug = obligation(e.vault, "Pay the rent", "weekly", dayFromToday(1));
    const identity = `obligation:${slug}@${dayFromToday(1)}`;
    const why = ok(e.vault, { action: "why", id: identity }).answer as Record<string, unknown>;
    expect(why).toMatchObject({
      identity,
      kind: "obligation",
      cadence: "weekly",
      due: dayFromToday(1),
      completions: [],
    });
    expect(String(why.rule)).toContain("days before it is due");
  });

  test("a pledge: completions on two machines keep one; completed through the board, its grounds", () => {
    const e = setup("o2b-actions-why-pledge-");
    const slug = pledgeDue(e.vault, "Send the draft", dayFromToday(2));
    const identity = `pledge:${slug}`;
    expect(
      completeItem(e.vault, identity, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "agent",
        boardHost: BOARD_HOST,
        agent: "agent-a",
        relay: "it is sent",
      }),
    ).toBe("done");
    const why = ok(e.vault, { action: "why", id: identity }).answer as Record<string, unknown>;
    expect(why).toMatchObject({ identity, kind: "pledge" });
    expect(String(why.completionsNote)).toContain("two machines");
    expect(why.grounds).toEqual([
      expect.objectContaining({ actor: "agent:agent-a", agent: "agent-a", relay: "it is sent" }),
    ]);
  });

  test("undo of a routed pledge completion answers that a fulfilment has no undo", () => {
    const e = setup("o2b-actions-undo-pledge-");
    const slug = pledgeDue(e.vault, "Send the draft", dayFromToday(2));
    expect(
      completeItem(e.vault, `pledge:${slug}`, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toBe("done");
    const before = records(e);
    const answer = run(e.vault, { action: "undo", id: `pledge:${slug}` });
    expect(answer.refusal).toMatchObject({ code: "no-undo" });
    expect(answer.refusal!.message).toContain("fulfilment has no undo");
    expect(records(e)).toBe(before);
  });

  test("the device rule: another device's shard changes no why of this store's pledge or occurrence", () => {
    const e = setup("o2b-actions-why-device-");
    const slug = pledgeDue(e.vault, "Send the draft", dayFromToday(2));
    const occurrence = obligation(e.vault, "Pay the rent", "weekly", dayFromToday(1));
    const targets = [`pledge:${slug}`, `obligation:${occurrence}@${dayFromToday(1)}`];
    const whyOf = (identity: string) => ok(e.vault, { action: "why", id: identity }).answer;
    const before = targets.map(whyOf);
    const other = openStore({ root: e.storeRoot, device: "dev-b" });
    for (const identity of targets) {
      for (const [kind, body] of [
        ["board-placement", { identity, column: "doing", claim: true, seen: {} }],
        ["board-done", { identity, actor: "human", evidence: "done there", seen: {} }],
      ] as const) {
        appendStoreRecords(
          other,
          [
            {
              stream: "board",
              kind,
              agent: "agent-b",
              body: { ...body, authority: "human" },
              private: true,
            },
          ],
          { vault: null },
        );
      }
    }
    expect(targets.map(whyOf)).toEqual(before);
  });
});

// ----- slices (D9.3) -------------------------------------------------------------

describe("slices", () => {
  test("next: five ready items of the current project, overdue first; the common board without one", () => {
    const e = setup("o2b-actions-next-");
    const app = boardProjectKey("app")!;
    const made: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const due = i < 2 ? dayFromToday(-1 - i) : null;
      made.push(
        card(e.vault, `App task ${i}`, { project: "app", ...(due !== null ? { due } : {}) }),
      );
    }
    const far = card(e.vault, "Site task", { project: "site", due: dayFromToday(-30) });
    const context = humanContext({
      project: { key: app, via: "repository", fromServerStart: false },
    });
    const next = ok(e.vault, { action: "show", slice: "next" }, context);
    expect(ids(next).length).toBe(5);
    expect(ids(next).slice(0, 2)).toEqual([made[1]!, made[0]!]);
    expect(ids(next)).not.toContain(far);
    const common = ok(e.vault, { action: "show", slice: "next" });
    expect(ids(common)[0]).toBe(far);
    expect(ids(common).length).toBe(5);
  });

  test("owed: pledges by counterparty, cards by the agent that owes them", () => {
    const e = setup("o2b-actions-owed-");
    const slug = pledgeDue(e.vault, "Send the draft", dayFromToday(2), ["alex"]);
    const mine = card(e.vault, "Write the summary", { debtor: "agent:agent-a" });
    const users = card(e.vault, "Renew the policy");
    const owed = ok(e.vault, { action: "show", slice: "owed" }).answer as Record<string, unknown>;
    expect(owed.pledges).toEqual([{ counterparty: "alex", identities: [`pledge:${slug}`] }]);
    expect(owed.cards).toEqual([
      { debtor: "agent:agent-a", identities: [mine] },
      { debtor: "user", identities: [users] },
    ]);
  });

  test("waiting-on-me: only the Waiting items whose ball is with the user, with their condition", () => {
    const e = setup("o2b-actions-waiting-me-");
    const mine = card(e.vault, "Approve the budget");
    const theirs = card(e.vault, "Receive the parts");
    ok(e.vault, {
      action: "move",
      id: mine,
      column: "waiting",
      waitingFor: "my approval",
      waitingOn: "user",
    });
    ok(e.vault, { action: "move", id: theirs, column: "waiting", waitingFor: "the delivery" });
    const answer = ok(e.vault, { action: "show", slice: "waiting-on-me" });
    expect(items(answer).map((i) => [i.identity, i.waitingFor])).toEqual([[mine, "my approval"]]);
  });

  test("stuck: a Waiting item, a quiet card, an overdue item and a conflict decided cancelled", () => {
    const e = setup("o2b-actions-stuck-");
    const quiet = card(e.vault, "Sort the photos");
    // Every later record is stamped 31 days on: the first card stays quiet.
    const later = Date.now() + 31 * DAY;
    clockForward(e.storeRoot, later);
    const waiting = card(e.vault, "Receive the parts");
    ok(e.vault, { action: "move", id: waiting, column: "waiting", waitingFor: "the delivery" });
    const overdue = card(e.vault, "File the taxes", { due: dayFromToday(-3) });
    const fresh = card(e.vault, "Plan the trip");
    const crossed = cardCreate("Renew the policy");
    const [made] = writeBoard(e.vault, [crossed]);
    const cardId = String(crossed.body["card"]);
    writeBoard(e.vault, [
      {
        kind: "card-close",
        body: { card: cardId, reason: "done", seen: { lifecycle: [made!.id] } },
      },
    ]);
    writeBoard(e.vault, [
      {
        kind: "card-close",
        body: { card: cardId, reason: "cancelled", seen: { lifecycle: [made!.id] } },
      },
    ]);
    const crossedId = `c-${cardId.slice(-8).toLowerCase()}`;
    const context = humanContext({ now: new Date(later + 60_000) });
    const stuck = items(ok(e.vault, { action: "show", slice: "stuck" }, context));
    const reasons = new Map(stuck.map((i) => [i.identity, i.reasons as string[]]));
    expect(reasons.get(quiet)).toContain("quiet");
    expect(reasons.get(waiting)).toContain("waiting");
    expect(reasons.get(overdue)).toContain("overdue");
    expect(reasons.get(crossedId)).toContain("conflict");
    expect(reasons.has(fresh)).toBe(false);
  });

  test("changed: opened, moved, closed and a routed pledge completion within seven days, nothing older", () => {
    const e = setup("o2b-actions-changed-");
    const opened = card(e.vault, "Plan the trip");
    const moved = card(e.vault, "Pack the books");
    ok(e.vault, { action: "move", id: moved, column: "doing" });
    const closed = card(e.vault, "Pay the bill");
    ok(e.vault, { action: "close", id: closed, reason: "done" });
    const slug = pledgeDue(e.vault, "Send the draft", dayFromToday(2));
    expect(
      completeItem(e.vault, `pledge:${slug}`, {
        topics: BOARD_TOPICS,
        source: OWN_STORE,
        actor: "human",
        boardHost: BOARD_HOST,
      }),
    ).toBe("done");
    const changes = items(ok(e.vault, { action: "show", slice: "changed" })).map((i) => [
      i.identity,
      i.change,
    ]);
    for (const expected of [
      [opened, "opened"],
      [moved, "opened"],
      [moved, "moved"],
      [closed, "opened"],
      [closed, "closed"],
      [`pledge:${slug}`, "completed"],
    ]) {
      expect(changes).toContainEqual(expected);
    }
    const later = humanContext({ now: new Date(Date.now() + 8 * DAY) });
    expect(items(ok(e.vault, { action: "show", slice: "changed" }, later))).toEqual([]);
  });

  test("done: the items in Done within the window", () => {
    const e = setup("o2b-actions-done-");
    const done = card(e.vault, "Pay the bill");
    const open = card(e.vault, "Pack the books");
    ok(e.vault, { action: "close", id: done, reason: "done" });
    const answer = ok(e.vault, { action: "show", slice: "done" });
    expect(ids(answer)).toEqual([done]);
    expect(ids(answer)).not.toContain(open);
  });
});

// ----- refusals, the device rule and another agent ---------------------------------

describe("no board without the private partition, and none below local reach", () => {
  for (const [label, partitions] of [
    ["a machine with no store", [] as Array<"shared" | "private">],
    ["a store opened with shared only", ["shared"] as Array<"shared" | "private">],
  ] as const) {
    test(`${label}: show answers needs-private before any read`, () => {
      setup("o2b-actions-needs-private-", { partitions });
      const spy = spyOn(streamRead, "readStreamRecords");
      try {
        const answer = run(env!.vault, { action: "show" });
        expect(answer.refusal).toEqual({
          code: "needs-private",
          message: BOARD_NEEDS_PRIVATE,
          names: [],
        });
        expect(spy).toHaveBeenCalledTimes(0);
      } finally {
        spy.mockRestore();
      }
    });
  }

  test("show and why inside a withheld scope answer local-only before any read", () => {
    const e = setup("o2b-actions-local-only-");
    const id = card(e.vault, "Pack the books");
    const spy = spyOn(streamRead, "readStreamRecords");
    try {
      for (const request of [{ action: "show" }, { action: "why", id }] as const) {
        const answer = withPrivateWithheld(true, () => run(e.vault, request));
        expect(answer.refusal).toMatchObject({ code: "local-only" });
        expect(answer.answer).toBeNull();
      }
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });

  test("open with surface text answers like show with text-only (WP18: it answered not-built before); capture writes (WP9: it answered not-built before)", () => {
    const e = setup("o2b-actions-not-built-");
    card(e.vault, "Pack the books");
    const opened = ok(e.vault, { action: "open", surface: "text" });
    expect(opened.answer).toMatchObject({ surface: "text", actionTaken: "text-only" });
    expect(ids(opened).length).toBe(1);
    const captured = run(e.vault, {
      action: "capture",
      items: [{ kind: "next-step", title: "Label the boxes", quote: "label the boxes" }],
    });
    expect(captured.refusal).toBeNull();
    expect(captured.answer?.["results"]).toEqual([expect.objectContaining({ result: "created" })]);
  });
});

describe("another agent on this machine reads the same board (design L1)", () => {
  test("agent b shows the card agent a captured, claimed and noted", () => {
    const e = setup("o2b-actions-handoff-");
    const write = cardCreate("Migrate the database");
    writeBoardWithAgent(e, write, "agent-a");
    const id = `c-${String(write.body["card"]).slice(-8).toLowerCase()}`;
    ok(e.vault, { action: "claim", id }, agentContext("agent-a"));
    ok(
      e.vault,
      { action: "note", id, progress: "schema done", remainder: "data" },
      agentContext("agent-a"),
    );
    const shown = ok(e.vault, { action: "show" }, agentContext("agent-b"));
    const item = items(shown).find((i) => i.identity === id)!;
    expect((item.claims as Array<{ agent: string }>).map((c) => c.agent)).toEqual(["agent-a"]);
    expect(item.note).toMatchObject({
      agent: "agent-a",
      progress: "schema done",
      remainder: "data",
    });
  });
});

/** Write a card as `agent` over the tool's channel. */
function writeBoardWithAgent(
  e: StoreEnv,
  write: ReturnType<typeof cardCreate>,
  agent: string,
): void {
  const answer = writeBoardRecords(e.vault, [write], { source: OWN_STORE, channel: "mcp", agent });
  if (!("written" in answer)) throw new Error(`refused: ${JSON.stringify(answer)}`);
}

/** Append `body` as a board record of this device, as an older writer would: the fold judges it. */
function appendAsOldWriter(e: StoreEnv, kind: string, body: Record<string, unknown>): void {
  const store = openStore({ root: e.storeRoot, device: "dev-a" });
  appendStoreRecords(store, [{ stream: "board", kind, agent: "agent-a", body, private: true }], {
    vault: null,
  });
}
