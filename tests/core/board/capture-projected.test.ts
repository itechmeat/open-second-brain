/**
 * Capture: projected items, equivalence, Inbox acceptance and their
 * retries, and the corrections (task-board WP9 9.1b; design D6.4.2,
 * D6.4.3, D29.7; spec board-capture "A capture that restates a projected
 * item makes no card", "A capture's answer about a projected item survives
 * a resend", "A retry never accepts a card that left the Inbox", "A retry
 * or a repeat never makes a second card", "An unfinished explicit request
 * becomes an accepted card", "Corrections in conversation close or cancel
 * the named card", "Progress is written to the card while working",
 * "Discovered work and review findings wait in Inbox"; board-inbox "A card
 * leaves Inbox three ways", "Exact repeats collapse").
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import * as boardWrite from "../../../src/core/board/write.ts";
import { fulfillPledge } from "../../../src/core/commitments/pledges.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentContext, humanContext, ok, run } from "./fixtures/actions.ts";
import {
  agentCapture,
  capture,
  captured,
  cardOf,
  cards,
  one,
  privateBoard,
} from "./fixtures/capture.ts";
import {
  NOW,
  milestone,
  pledge,
  topic,
  treeState,
  writeBoard,
  cardCreate,
  writeSource,
} from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const setup = (prefix: string): StoreEnv => {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
};

/** An Inbox candidate `title` with a relayed quote, without a project; its identity. */
function inboxCandidate(vault: string, title: string): string {
  const write = cardCreate(title, { column: "inbox", origin: "candidate" });
  writeBoard(vault, [write]);
  return cardOf(`c-${String(write.body["card"]).slice(-8).toLowerCase()}`).identity;
}

/**
 * A request's capture stopped between its evidence and its acceptance
 * (POSIX only): this device's board shards made read-only right after the
 * evidence step's write, so the acceptance fails; the folder is writable
 * again afterwards.
 */
function interruptedAfterEvidence(e: StoreEnv, act: () => unknown): void {
  const dir = join(e.storeRoot, "private", "board", "dev-a");
  const original = boardWrite.writeBoardRecords;
  let calls = 0;
  const spy = spyOn(boardWrite, "writeBoardRecords").mockImplementation((...args) => {
    calls += 1;
    if (calls === 2) {
      for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o444);
      chmodSync(dir, 0o555);
    }
    return original(...args);
  });
  try {
    try {
      act();
    } catch {
      // A failed append throws; the evidence step is written either way.
    }
  } finally {
    spy.mockRestore();
    chmodSync(dir, 0o755);
    for (const name of readdirSync(dir)) chmodSync(join(dir, name), 0o644);
  }
}

describe("a request that matches an Inbox candidate (design D6.4.2)", () => {
  test("accepts it with both quotes", () => {
    const e = setup("o2b-capture-accept-");
    const id = inboxCandidate(e.vault, "write the migration notes");
    const result = one(
      capture(e.vault, [
        captured("request", "Write the migration notes", "write the migration notes please"),
      ]),
    );
    expect([result.result, result.identity, result.state]).toEqual(["accepted", id, "todo"]);
    expect(cardOf(id).column).toBe("todo");
    expect(cardOf(id).evidence.length).toBe(2);
    expect(cards().length).toBe(1);
    // The acceptance is the user's words relayed: the move carries them, the entry is not checked
    // (ruling 10 on the review of WP9).
    const records = privateBoard(e.storeRoot).map((r) => r.record);
    const move = records.find((r) => r.kind === "card-move");
    expect(move?.body["relay"]).toBe("write the migration notes please");
    expect(cardOf(id).evidence[1]!.entry).toMatchObject({
      quote: "write the migration notes please",
      role: "user",
      checked: false,
    });
    expect(result.relayed).toBe(true);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "interrupted after its evidence step, sent again with the folder writable: To do with the request's evidence once (POSIX only)",
    () => {
      const e = setup("o2b-capture-interrupted-");
      const id = inboxCandidate(e.vault, "renew the passport");
      const request = [captured("request", "Renew the passport", "renew the passport this week")];
      interruptedAfterEvidence(e, () => capture(e.vault, request));
      expect(cardOf(id).column).toBe("inbox");
      expect(cardOf(id).evidence.length).toBe(2);
      const again = one(capture(e.vault, request));
      expect([again.result, again.identity]).toEqual(["accepted", id]);
      expect(cardOf(id).column).toBe("todo");
      expect(cardOf(id).evidence.length).toBe(2);
      // A third send: every step is held.
      expect(one(capture(e.vault, request)).result).toBe("duplicate");
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "finding 3 of the fifth round: the retry after the session named a worktree of app completes the step on that card; no card of app",
    () => {
      const e = setup("o2b-capture-buy-ring-");
      const id = inboxCandidate(e.vault, "buy ring");
      const request = [captured("request", "buy ring", "buy the ring for Saturday")];
      interruptedAfterEvidence(e, () => capture(e.vault, request));
      const app = join(e.parent, "app");
      mkdirSync(app, { recursive: true });
      writeVaultPointer(app, e.vault);
      const again = one(capture(e.vault, request, agentCapture({ directory: app })));
      expect([again.result, again.identity, again.project]).toEqual(["accepted", id, null]);
      expect(cards().filter((c) => c.project === "app")).toEqual([]);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "finding 9 of the first post-cut check: dismissed, closed or accepted meanwhile, the retry answers duplicate with that state and writes nothing",
    () => {
      for (const [action, extra, state] of [
        ["dismiss", {}, "dismissed"],
        ["close", { reason: "cancelled" }, "cancelled"],
        ["accept", {}, "todo"],
      ] as const) {
        const e = setup("o2b-capture-left-inbox-");
        const id = inboxCandidate(e.vault, "renew the lease");
        const request = [captured("request", "Renew the lease", "renew the lease before March")];
        interruptedAfterEvidence(e, () => capture(e.vault, request));
        ok(e.vault, { action, id, ...extra }, humanContext());
        const before = treeState(e.storeRoot);
        const again = one(capture(e.vault, request));
        expect({
          action,
          result: again.result,
          identity: again.identity,
          state: again.state,
        }).toEqual({
          action,
          result: "duplicate",
          identity: id,
          state,
        });
        expect(treeState(e.storeRoot)).toEqual(before);
        env?.cleanup();
        env = undefined;
      }
    },
  );
});

describe("equivalence (design D6.4.2)", () => {
  test("a later session's restatement with the same project and debtor adds evidence: one card", () => {
    const e = setup("o2b-capture-restate-");
    const first = one(capture(e.vault, [captured("next-step", "Write the  migration notes")]));
    const later = one(
      capture(
        e.vault,
        [captured("next-step", "write the migration notes")],
        agentCapture({ session: "s-2" }),
      ),
    );
    expect([later.result, later.identity]).toEqual(["evidence-added", first.identity]);
    expect(cardOf(first.identity).evidence.length).toBe(2);
  });

  test("one captured with the project Café, the other in the linked folder Café: one card", () => {
    const e = setup("o2b-capture-cafe-");
    const first = one(
      capture(
        e.vault,
        [captured("next-step", "Order the beans")],
        agentCapture({ project: "Café" }),
      ),
    );
    const folder = join(e.parent, "Café");
    mkdirSync(folder, { recursive: true });
    writeVaultPointer(folder, e.vault);
    const later = one(
      capture(
        e.vault,
        [captured("next-step", "order the beans")],
        agentCapture({ session: "s-2", directory: folder }),
      ),
    );
    expect([first.project, later.result, later.identity]).toEqual([
      "café",
      "evidence-added",
      first.identity,
    ]);
  });
});

describe("projected items (design D6.4.3)", () => {
  test("a next step equal to an open pledge's title: no card, one receipt with the identity and no title; again, nothing more", () => {
    const e = setup("o2b-capture-pledge-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    const folder = join(e.parent, "site");
    mkdirSync(folder, { recursive: true });
    writeVaultPointer(folder, e.vault);
    for (const context of [agentCapture(), agentCapture({ session: "s-2", directory: folder })]) {
      const result = one(capture(e.vault, [captured("next-step", "send the draft")], context));
      expect([result.result, result.identity]).toEqual(["on-board", `pledge:${slug}`]);
    }
    const receipts = privateBoard(e.storeRoot).filter((r) => r.record.kind === "board-receipt");
    expect(receipts.length).toBe(2);
    for (const { record } of receipts) {
      expect(record.body["identity"]).toBe(`pledge:${slug}`);
      expect(JSON.stringify(record.body)).not.toContain("Send the draft");
    }
    expect(cards()).toEqual([]);
    const before = treeState(e.storeRoot);
    expect(one(capture(e.vault, [captured("next-step", "send the draft")])).result).toBe(
      "on-board",
    );
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("a receipt whose write fails answers on-board, not recorded; the resend records it while the pledge is open", () => {
    const e = setup("o2b-capture-receipt-failed-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    const failing = spyOn(boardWrite, "writeBoardRecords").mockImplementation(() => ({
      refused: "store-incomplete",
      message: "brain_board: a shard of this device's board is not read in full",
      index: null,
      field: null,
      names: [],
    }));
    let first;
    try {
      first = one(capture(e.vault, [captured("next-step", "Send the draft")]));
    } finally {
      failing.mockRestore();
    }
    expect([first.result, first.identity, first.notRecorded]).toEqual([
      "on-board",
      `pledge:${slug}`,
      true,
    ]);
    expect(privateBoard(e.storeRoot)).toEqual([]);
    const resent = one(capture(e.vault, [captured("next-step", "Send the draft")]));
    expect([resent.result, resent.notRecorded]).toEqual(["on-board", undefined]);
    expect(privateBoard(e.storeRoot).map((r) => r.record.kind)).toEqual(["board-receipt"]);
  });

  test("finding 7 of the fifth acceptance review: sent again after the pledge was fulfilled, still on-board and no card", () => {
    const e = setup("o2b-capture-fulfilled-");
    const slug = pledge(e.vault, "Send the draft", "2026-06-25");
    expect(one(capture(e.vault, [captured("next-step", "Send the draft")])).result).toBe(
      "on-board",
    );
    fulfillPledge(e.vault, { slug, date: "2026-06-19", now: NOW });
    const again = one(capture(e.vault, [captured("next-step", "Send the draft")]));
    expect([again.result, again.identity]).toEqual(["on-board", `pledge:${slug}`]);
    expect(cards()).toEqual([]);
  });

  test("a next step equal to an open milestone, whatever the session's project, and a ref, answer on-board", () => {
    const e = setup("o2b-capture-milestone-");
    const topicId = topic("Launch", "project:app");
    milestone(topicId, "beta", "Ship the beta");
    const result = one(
      capture(e.vault, [captured("next-step", "ship the beta")], agentCapture({ project: "site" })),
    );
    expect([result.result, result.identity]).toEqual(["on-board", `milestone:${topicId}/beta`]);
    const slug = pledge(e.vault, "Call the bank", "2026-06-25");
    const viaRef = one(
      capture(e.vault, [
        captured("next-step", "Phone them about the loan", "phone them about the loan", {
          ref: `pledge:${slug}`,
        }),
      ]),
    );
    expect([viaRef.result, viaRef.identity]).toEqual(["on-board", `pledge:${slug}`]);
    expect(cards()).toEqual([]);
    const unknown = one(
      capture(e.vault, [
        captured("next-step", "Phone the bank", "phone the bank", { ref: "pledge:nothing-here" }),
      ]),
    );
    expect(unknown.refusal?.code).toBe("unknown-target");
  });
});

describe("findings, corrections and notes (design D6)", () => {
  test("three review findings give three Inbox cards; accepting one with the user's words leaves two in Inbox", () => {
    const e = setup("o2b-capture-findings-");
    const answer = capture(e.vault, [
      captured("finding", "Unchecked null in the parser", "the parser does not check for null"),
      captured("finding", "Slow cache warmup", "the cache warmup takes a minute"),
      captured("finding", "Typo in the help text", "the help text says recieve"),
    ]);
    const ids = answer.results.map((r) => r.identity!);
    ok(
      e.vault,
      { action: "accept", id: ids[1]!, relay: "yes, track the cache warmup" },
      agentContext(),
    );
    expect(ids.map((id) => cardOf(id).column)).toEqual(["inbox", "todo", "inbox"]);
  });

  test("a correction relayed with close, reason done and the user's words puts the card in Done; one naming no card changes nothing", () => {
    const e = setup("o2b-capture-correction-");
    const result = one(capture(e.vault, [captured("next-step", "Renew the passport")]));
    ok(
      e.vault,
      { action: "close", id: result.identity!, reason: "done", relay: "I did it myself" },
      agentContext(),
    );
    expect(cardOf(result.identity).column).toBe("done");
    const before = treeState(e.storeRoot);
    const none = run(
      e.vault,
      { action: "close", id: "c-zzzzzzzz", reason: "done", relay: "I did it myself" },
      agentContext(),
    );
    expect(none.refusal?.code).toBe("unknown-target");
    expect(treeState(e.storeRoot)).toEqual(before);
  });

  test("note writes progress and remainder; an edit of the project with relay moves the card to the other project's board", () => {
    const e = setup("o2b-capture-note-");
    const result = one(
      capture(
        e.vault,
        [captured("next-step", "Migrate the tables")],
        agentCapture({ project: "app" }),
      ),
    );
    ok(
      e.vault,
      {
        action: "note",
        id: result.identity!,
        progress: "two tables done",
        remainder: "three left",
      },
      agentContext(),
    );
    expect(cardOf(result.identity).notes.at(-1)).toMatchObject({
      progress: "two tables done",
      remainder: "three left",
    });
    ok(
      e.vault,
      { action: "edit", id: result.identity!, project: "site", relay: "it belongs to the site" },
      agentContext(),
    );
    expect(cardOf(result.identity).project).toBe("site");
  });
});
