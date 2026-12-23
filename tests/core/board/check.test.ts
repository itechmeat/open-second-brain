/**
 * The check before "all done" (task-board WP5, task 5.4; design D9.8, D26
 * `checkTask`; spec board-views "A check before all done").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { checkTask, type CheckAnswer } from "../../../src/core/board/check.ts";
import { recordLineageObservation } from "../../../src/core/audit/lineage/ledger.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import * as streamRead from "../../../src/core/store/read/stream-read.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, ok } from "./fixtures/actions.ts";
import { boardRecords, cardCreate, writeBoard } from "./fixtures/projection.ts";
import { evidenceEntry } from "./fixtures/records.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** A card captured in `session` whose lineage root is `root`; its identity. */
function captured(e: StoreEnv, title: string, root: string, session = root, over = {}): string {
  const quote = "please do it";
  const write = cardCreate(title, {
    source: `session:${session}`,
    evidence: [
      evidenceEntry({ quote, session, lineage_root: root, span: { start: 0, end: quote.length } }),
    ],
    ...over,
  });
  writeBoard(e.vault, [write], "mcp");
  return `c-${String(write.body["card"]).slice(-8).toLowerCase()}`;
}

function answered(answer: ReturnType<typeof checkTask>): CheckAnswer {
  if ("refused" in answer) throw new Error(`refused: ${answer.refused}`);
  return answer;
}

const listed = (answer: CheckAnswer): string[] => answer.cards.map((c) => c.identity).toSorted();

describe("checkTask", () => {
  test("lists the open cards of the session's lineage, a compacted continuation included", () => {
    const e = (env = makeStoreEnv("o2b-check-lineage-"));
    recordLineageObservation(e.vault, {
      sessionId: "s-2",
      at: new Date().toISOString(),
      event: "SessionStart",
      lineage: { rootId: "s-1", parentId: "s-1", depth: 1, source: "payload" },
    });
    const first = captured(e, "Write the migration", "s-1");
    const later = captured(e, "Run the migration", "s-1", "s-2");
    const other = captured(e, "Unrelated work", "s-9");
    const answer = answered(
      checkTask(e.vault, { source: OWN_STORE, session: "s-2", agent: "agent-a" }),
    );
    expect(answer.root).toBe("s-1");
    expect(answer.ok).toBe(false);
    expect(listed(answer)).toEqual([first, later].toSorted());
    expect(listed(answer)).not.toContain(other);
    expect(answer.cards.find((c) => c.identity === first)?.column).toBe("todo");
  });

  test("a card of an earlier session claimed in this one is listed with its open child added here", () => {
    const e = (env = makeStoreEnv("o2b-check-handover-"));
    const parent = captured(e, "Move the house", "s-1");
    ok(e.vault, { action: "claim", id: parent }, agentContext("agent-a"));
    const raw = cardCreate("Pack the books");
    const parentId = [...boardRecords(e.storeRoot, "private")]
      .map((r) => r.record.body["card"])
      .find((id) => typeof id === "string" && `c-${id.slice(-8).toLowerCase()}` === parent);
    const quote = "pack the books first";
    writeBoard(
      e.vault,
      [
        {
          kind: raw.kind,
          body: {
            ...raw.body,
            parent: parentId,
            seen: { parent: [] },
            evidence: [
              evidenceEntry({
                quote,
                session: "s-5",
                lineage_root: "s-5",
                span: { start: 0, end: quote.length },
              }),
            ],
          },
        },
      ],
      "mcp",
    );
    const child = `c-${String(raw.body["card"]).slice(-8).toLowerCase()}`;
    const answer = answered(
      checkTask(e.vault, { source: OWN_STORE, session: "s-5", agent: "agent-a" }),
    );
    expect(listed(answer)).toEqual([parent, child].toSorted());
    expect(answer.cards.find((c) => c.identity === parent)?.children).toEqual([child]);
  });

  test("an unrelated card of the same agent in another lineage is not listed; all closed is ok", () => {
    const e = (env = makeStoreEnv("o2b-check-ok-"));
    captured(e, "Unrelated work", "s-9");
    const mine = captured(e, "Write the summary", "s-1");
    const before = boardRecords(e.storeRoot, "private").length;
    expect(
      answered(checkTask(e.vault, { source: OWN_STORE, session: "s-1", agent: "agent-a" })).ok,
    ).toBe(false);
    expect(boardRecords(e.storeRoot, "private").length).toBe(before);
    ok(e.vault, { action: "close", id: mine, reason: "done" });
    const done = answered(
      checkTask(e.vault, { source: OWN_STORE, session: "s-1", agent: "agent-a" }),
    );
    expect(done).toMatchObject({ ok: true, cards: [] });
  });

  test("the check closes and moves nothing, also through the action", () => {
    const e = (env = makeStoreEnv("o2b-check-readonly-"));
    const id = captured(e, "Write the summary", "s-1");
    ok(e.vault, { action: "move", id, column: "doing" });
    const before = boardRecords(e.storeRoot, "private").length;
    const answer = ok(e.vault, { action: "check", session: "s-1" }, agentContext("agent-a"));
    expect(answer.answer).toMatchObject({ ok: false });
    expect(boardRecords(e.storeRoot, "private").length).toBe(before);
  });

  test("a claim or a note made in another lineage does not list the card (lead ruling on 5.4)", () => {
    const e = (env = makeStoreEnv("o2b-check-other-lineage-"));
    const claimed = captured(e, "Paint the fence", "s-7");
    const noted = captured(e, "Fix the gate", "s-8");
    ok(e.vault, { action: "claim", id: claimed }, agentContext("agent-a", { session: "s-9" }));
    ok(
      e.vault,
      { action: "note", id: noted, progress: "half done" },
      agentContext("agent-a", { session: "s-9" }),
    );
    const sessions = boardRecords(e.storeRoot, "private")
      .filter((r) => r.record.kind === "card-claim" || r.record.kind === "card-note")
      .map((r) => r.record.body["session"]);
    expect(sessions).toEqual(["s-9", "s-9"]);
    const answer = answered(
      checkTask(e.vault, { source: OWN_STORE, session: "s-1", agent: "agent-a" }),
    );
    expect(answer).toMatchObject({ ok: true, cards: [] });
    // In the lineage of s-9 both are listed, for the claim and the note, and not marked.
    const own = answered(
      checkTask(e.vault, { source: OWN_STORE, session: "s-9", agent: "agent-a" }),
    );
    expect(listed(own)).toEqual([claimed, noted].toSorted());
    expect(own.cards.find((c) => c.identity === claimed)).toMatchObject({
      why: ["claimed"],
      withoutSession: [],
    });
    expect(own.cards.find((c) => c.identity === noted)).toMatchObject({
      why: ["noted"],
      withoutSession: [],
    });
  });

  test("a claim or a note in a compacted continuation of the checked lineage lists the card", () => {
    const e = (env = makeStoreEnv("o2b-check-claim-continuation-"));
    recordLineageObservation(e.vault, {
      sessionId: "s-2",
      at: new Date().toISOString(),
      event: "SessionStart",
      lineage: { rootId: "s-1", parentId: "s-1", depth: 1, source: "payload" },
    });
    const card = captured(e, "Paint the fence", "s-7");
    ok(
      e.vault,
      { action: "note", id: card, progress: "primed" },
      agentContext("agent-a", { session: "s-2" }),
    );
    const answer = answered(
      checkTask(e.vault, { source: OWN_STORE, session: "s-1", agent: "agent-a" }),
    );
    expect(listed(answer)).toEqual([card]);
    expect(answer.cards[0]).toMatchObject({ why: ["noted"], withoutSession: [] });
  });

  test("a claim or a note with no session counts for any lineage, and the answer says so", () => {
    const e = (env = makeStoreEnv("o2b-check-no-session-"));
    const card = captured(e, "Paint the fence", "s-7");
    ok(e.vault, { action: "claim", id: card }, agentContext("agent-a"));
    ok(e.vault, { action: "note", id: card, progress: "primed" }, agentContext("agent-a"));
    const records = boardRecords(e.storeRoot, "private").filter(
      (r) => r.record.kind === "card-claim" || r.record.kind === "card-note",
    );
    expect(records.map((r) => "session" in r.record.body)).toEqual([false, false]);
    for (const session of ["s-1", "s-42"]) {
      const answer = answered(checkTask(e.vault, { source: OWN_STORE, session, agent: "agent-a" }));
      expect(listed(answer)).toEqual([card]);
      expect(answer.cards[0]).toMatchObject({
        why: ["claimed", "noted"],
        withoutSession: ["claimed", "noted"],
      });
    }
    // Another agent's claim with no session lists nothing for agent-b's check.
    expect(
      answered(checkTask(e.vault, { source: OWN_STORE, session: "s-1", agent: "agent-b" })).cards,
    ).toEqual([]);
  });

  test("inside a withheld scope it answers local-only before any read", () => {
    const e = (env = makeStoreEnv("o2b-check-local-"));
    captured(e, "Write the summary", "s-1");
    const spy = spyOn(streamRead, "readStreamRecords");
    try {
      const answer = withPrivateWithheld(true, () =>
        checkTask(e.vault, { source: OWN_STORE, session: "s-1", agent: "agent-a" }),
      );
      expect(answer).toEqual({ refused: "local-only" });
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });
});
