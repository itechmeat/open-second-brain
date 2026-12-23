/**
 * The fold of the pulse board (design D2, D13; spec `pulse-board`
 * "The owner's close cannot be undone by an agent's stale write", "A
 * reopening starts a new round, once per close", "A close or answer
 * belongs to the round current at its place", "An item keeps every
 * answer", "An open item never closes by itself", "The board orders items
 * without a priority scale"), on records built by hand.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import {
  compareBoardSections,
  foldPulse,
  readPulseRecords,
  sectionOf,
  type PulseFold,
  type FoldedItem,
} from "../../../src/core/pulse/fold.ts";
import { itemRuleProblem } from "../../../src/core/pulse/records.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import {
  answerRec,
  archiveRec,
  at,
  claimAndItem,
  closeRec,
  DAY,
  editRec,
  itemRec,
  linesRec,
  MINUTE,
  ref,
  reopenRec,
  slotRec,
} from "./fixtures/records.ts";

const fold = (records: StoreRecord[], now: number = at(60)): PulseFold =>
  foldPulse(records, { now });

const item = (f: PulseFold, id: string): FoldedItem => {
  const found = f.items.get(id);
  if (found === undefined) throw new Error(`no item ${id}`);
  return found;
};

const rejectedIds = (f: PulseFold): string[] => f.rejected.map((r) => r.id);

describe("field registers", () => {
  test("agent edits resolve by clock, whatever the input order", () => {
    const base = claimAndItem({ at: at(0), summary: "first" });
    const e1 = editRec({
      item: base.item,
      fields: { summary: "from b" },
      at: at(5),
      device: "dev-b",
    });
    const e2 = editRec({
      item: base.item,
      fields: { summary: "from a" },
      at: at(3),
      device: "dev-a",
    });
    for (const records of [
      [...base.records, e1, e2],
      [e2, e1, ...base.records],
    ]) {
      expect(item(fold(records), base.item).fields.summary).toBe("from b");
    }
  });

  test("an edit clears details, deadline, meanwhile and waiting with null", () => {
    const base = claimAndItem({
      at: at(0),
      details: "more",
      deadline: "2026-12-01",
      waiting: "continuing",
      meanwhile: "tests",
    });
    const cleared = editRec({
      item: base.item,
      fields: { details: null, deadline: null, kind: "notice", waiting: null, meanwhile: null },
      at: at(1),
    });
    const fields = item(fold([...base.records, cleared]), base.item).fields;
    expect(fields).toMatchObject({
      kind: "notice",
      details: null,
      deadline: null,
      waiting: null,
      meanwhile: null,
    });
  });

  test("an accepted reopen's waiting and meanwhile apply, a rejected reopen's do not", () => {
    const base = claimAndItem({ at: at(0) });
    const close = ref(at(1));
    const records = [
      ...base.records,
      closeRec({ item: base.item, ref: close, at: at(1) }),
      reopenRec({
        item: base.item,
        closes: close,
        at: at(2),
        waiting: "continuing",
        meanwhile: "build",
      }),
      reopenRec({
        item: base.item,
        closes: close,
        at: at(3),
        waiting: "blocked",
        meanwhile: "other",
      }),
    ];
    const f = fold(records);
    expect(item(f, base.item).fields).toMatchObject({ waiting: "continuing", meanwhile: "build" });
    expect(item(f, base.item).round).toBe(2);
    expect(f.rejected).toHaveLength(1);
  });
});

/**
 * A continuing question on two devices: device B edits `earlier` before
 * it received device A's `later` edit. The records in either delivery
 * order.
 */
function offlineEdits(earlier: Record<string, unknown>, later: Record<string, unknown>) {
  const base = claimAndItem({
    at: at(0),
    summary: "unchanged",
    waiting: "continuing",
    meanwhile: "tests",
  });
  const fromA = editRec({ item: base.item, fields: later, at: at(6), device: "dev-a" });
  const fromB = editRec({ item: base.item, fields: earlier, at: at(5), device: "dev-b" });
  return {
    base,
    orders: [
      [...base.records, fromB, fromA],
      [fromA, fromB, ...base.records],
    ],
  };
}

describe("a merged shape the item rule accepts", () => {
  test("a question edited into a notice on one device and given a meanwhile on another shows a notice with neither", () => {
    const { base, orders } = offlineEdits(
      { meanwhile: "other" },
      { kind: "notice", waiting: null, meanwhile: null },
    );
    for (const records of orders) {
      expect(item(fold(records), base.item).fields).toEqual({
        kind: "notice",
        summary: "unchanged",
        details: null,
        waiting: null,
        meanwhile: null,
        deadline: null,
      });
    }
    // The same merge with the meanwhile on the other side of the clocks.
    const { base: later, orders: laterOrders } = offlineEdits(
      { kind: "notice", waiting: null, meanwhile: null },
      { meanwhile: "other" },
    );
    for (const records of laterOrders) {
      expect(item(fold(records), later.item).fields).toMatchObject({
        kind: "notice",
        waiting: null,
        meanwhile: null,
      });
    }
  });

  test("a kind that needs waiting and has none after the merge shows blocked", () => {
    // Device A made the question a notice and cleared waiting; device B,
    // before receiving that, made it an approval with a later clock: the
    // kind is an approval and the cleared waiting is its only one.
    const base = claimAndItem({ at: at(0), waiting: "blocked" });
    const asNotice = editRec({
      item: base.item,
      fields: { kind: "notice", waiting: null, meanwhile: null },
      at: at(5),
      device: "dev-a",
    });
    const asApproval = editRec({
      item: base.item,
      fields: { kind: "approval" },
      at: at(6),
      device: "dev-b",
    });
    for (const records of [
      [...base.records, asNotice, asApproval],
      [asApproval, asNotice, ...base.records],
    ]) {
      expect(item(fold(records), base.item).fields).toMatchObject({
        kind: "approval",
        waiting: "blocked",
        meanwhile: null,
      });
    }
  });

  test("a continuing kind whose meanwhile the merge cleared shows blocked", () => {
    const blocked = claimAndItem({ at: at(0), waiting: "blocked" });
    const continuing = editRec({
      item: blocked.item,
      fields: { waiting: "continuing", meanwhile: "assuming b" },
      at: at(6),
      device: "dev-a",
    });
    // Valid on B, which still saw the item blocked with no meanwhile.
    const cleared = editRec({
      item: blocked.item,
      fields: { meanwhile: null },
      at: at(7),
      device: "dev-b",
    });
    for (const records of [
      [...blocked.records, continuing, cleared],
      [cleared, continuing, ...blocked.records],
    ]) {
      expect(item(fold(records), blocked.item).fields).toMatchObject({
        waiting: "blocked",
        meanwhile: null,
      });
    }
  });

  test("an item valid after the merge is unchanged", () => {
    const base = claimAndItem({ at: at(0), waiting: "continuing", meanwhile: "tests" });
    const records = [
      ...base.records,
      editRec({ item: base.item, fields: { summary: "edited" }, at: at(6), device: "dev-a" }),
      editRec({
        item: base.item,
        fields: { deadline: "2026-12-01", meanwhile: "the tests of b" },
        at: at(5),
        device: "dev-b",
      }),
    ];
    expect(item(fold(records), base.item).fields).toEqual({
      kind: "question",
      summary: "edited",
      details: null,
      waiting: "continuing",
      meanwhile: "the tests of b",
      deadline: "2026-12-01",
    });
    // A blocked item may carry a meanwhile by the item rule: it is kept.
    const withaline = claimAndItem({ at: at(0), waiting: "blocked", meanwhile: "when free" });
    expect(item(fold(withaline.records), withaline.item).fields).toMatchObject({
      waiting: "blocked",
      meanwhile: "when free",
    });
  });

  test("every merged shape of kind, waiting and meanwhile shows one the item rule accepts", () => {
    const kinds = ["question", "approval", "action", "notice"] as const;
    const waitings = ["blocked", "continuing", null] as const;
    const base = claimAndItem({ at: at(0) });
    for (const kind of kinds) {
      for (const waiting of waitings) {
        for (const meanwhile of ["text", null]) {
          const records = [
            ...base.records,
            editRec({
              item: base.item,
              fields: { kind, waiting, meanwhile },
              at: at(1),
              device: "dev-a",
            }),
          ];
          const fields = item(fold(records), base.item).fields;
          expect(
            itemRuleProblem(fields.kind, fields.waiting, fields.meanwhile),
            `${kind} ${String(waiting)} ${String(meanwhile)}`,
          ).toBeNull();
          expect(fields).toMatchObject({ kind });
        }
      }
    }
  });
});

describe("the owner's close", () => {
  test("a stale agent edit and close after the owner withdraws: withdrawn, summary edited", () => {
    const base = claimAndItem({ at: at(0), summary: "old" });
    const records = [
      ...base.records,
      closeRec({
        item: base.item,
        ref: ref(at(10)),
        at: at(10),
        state: "withdrawn",
        authority: "human",
        device: "dev-b",
      }),
      editRec({ item: base.item, fields: { summary: "agent edit" }, at: at(11), device: "dev-c" }),
      closeRec({
        item: base.item,
        ref: ref(at(12)),
        at: at(12),
        device: "dev-c",
        answer: "agent text",
      }),
    ];
    const it = item(fold(records), base.item);
    expect(it.state).toBe("withdrawn");
    expect(it.close?.authority).toBe("human");
    expect(it.fields.summary).toBe("agent edit");
  });

  test("a stale agent close with its own retention loses the owner's retention and note", () => {
    const base = claimAndItem({ at: at(0) });
    const records = [
      ...base.records,
      closeRec({
        item: base.item,
        ref: ref(at(10)),
        at: at(10),
        authority: "human",
        keep_until: "2026-12-31",
        answer: "shipped",
      }),
      closeRec({
        item: base.item,
        ref: ref(at(12)),
        at: at(12),
        keep_until: "2026-12-05",
        answer: "agent text",
        device: "dev-c",
      }),
    ];
    const it = item(fold(records), base.item);
    expect(it.state).toBe("done");
    expect(it.close).toMatchObject({ authority: "human", keepUntil: "2026-12-31" });
    expect(it.answers.map((a) => a.text)).toEqual(["shipped"]);
  });

  test("a losing agent close leaves the item's update clock and device, and still counts as activity", () => {
    const base = claimAndItem({ at: at(0) });
    const other = ref(at(1));
    const records = [
      ...base.records,
      itemRec({ ref: other, claim: base.claim, n: 2, at: at(1) }),
      closeRec({
        item: base.item,
        ref: ref(at(10)),
        at: at(10),
        state: "withdrawn",
        authority: "human",
        device: "dev-b",
      }),
      closeRec({ item: base.item, ref: ref(at(12)), at: at(12), device: "dev-c" }),
    ];
    const f = fold(records, at(12) + 3 * DAY);
    expect(item(f, base.item)).toMatchObject({
      state: "withdrawn",
      updatedAt: at(10),
      updatedDevice: "dev-b",
    });
    // The agent's losing record still resets its stale clock in the group.
    expect(item(f, other).staleAt).toBe(at(12) + 3 * DAY);
  });

  test("the owner closes a round an agent withdrew: done with human authority", () => {
    const base = claimAndItem({ at: at(0) });
    const records = [
      ...base.records,
      closeRec({ item: base.item, ref: ref(at(1)), at: at(1), state: "withdrawn" }),
      closeRec({ item: base.item, ref: ref(at(2)), at: at(2), authority: "human" }),
    ];
    const it = item(fold(records), base.item);
    expect(it.state).toBe("done");
    expect(it.round).toBe(1);
    expect(it.close?.authority).toBe("human");
  });
});

/** An item closed at minute 5, with its close's ref. */
function closedItem() {
  const base = claimAndItem({ at: at(0) });
  const close = ref(at(5));
  return {
    ...base,
    close,
    records: [...base.records, closeRec({ item: base.item, ref: close, at: at(5) })],
  };
}

describe("rounds", () => {
  test("a reopen naming the winning close starts round 2 open", () => {
    const c = closedItem();
    const it = item(
      fold([...c.records, reopenRec({ item: c.item, closes: c.close, at: at(6) })]),
      c.item,
    );
    expect(it).toMatchObject({ round: 2, state: "open" });
  });

  test("a second reopen naming the same close is rejected and listed", () => {
    const c = closedItem();
    const second = reopenRec({ item: c.item, closes: c.close, at: at(7), reason: "a third case" });
    const f = fold([...c.records, reopenRec({ item: c.item, closes: c.close, at: at(6) }), second]);
    expect(item(f, c.item)).toMatchObject({ round: 2, state: "open" });
    expect(rejectedIds(f)).toEqual([second.id]);
  });

  test("two devices reopening one close: the first in fold order wins", () => {
    const c = closedItem();
    const a = reopenRec({ item: c.item, closes: c.close, at: at(6), device: "dev-a" });
    const b = reopenRec({ item: c.item, closes: c.close, at: at(6), device: "dev-b" });
    const f = fold([...c.records, b, a]);
    expect(item(f, c.item).round).toBe(2);
    expect(rejectedIds(f)).toEqual([b.id]);
  });

  test("a reopen naming a losing close is rejected", () => {
    const base = claimAndItem({ at: at(0) });
    const agentClose = ref(at(5));
    const humanClose = ref(at(4));
    const reopen = reopenRec({ item: base.item, closes: agentClose, at: at(6) });
    const f = fold([
      ...base.records,
      closeRec({ item: base.item, ref: humanClose, at: at(4), authority: "human" }),
      closeRec({ item: base.item, ref: agentClose, at: at(5) }),
      reopen,
    ]);
    expect(item(f, base.item)).toMatchObject({ round: 1, state: "done" });
    expect(rejectedIds(f)).toEqual([reopen.id]);
  });

  test("an agent reopens a close the owner made: round 2 open, the owner's answer kept for round 1", () => {
    const base = claimAndItem({ at: at(0) });
    const humanClose = ref(at(5));
    const f = fold([
      ...base.records,
      closeRec({
        item: base.item,
        ref: humanClose,
        at: at(5),
        authority: "human",
        answer: "use B",
      }),
      reopenRec({ item: base.item, closes: humanClose, at: at(6) }),
    ]);
    const it = item(f, base.item);
    expect(it).toMatchObject({ round: 2, state: "open" });
    expect(it.answers).toEqual([
      expect.objectContaining({ round: 1, text: "use B", authority: "human" }),
    ]);
    expect(rejectedIds(f)).toEqual([]);
  });

  test("an answer of round 1 does not make round 2 answered", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({ item: base.item, text: "use B", at: at(2) });
    const close = ref(at(5));
    const f = fold([
      ...base.records,
      answer,
      closeRec({ item: base.item, ref: close, at: at(5), sees: answer.id }),
      reopenRec({ item: base.item, closes: close, at: at(6) }),
    ]);
    const it = item(f, base.item);
    expect(it).toMatchObject({ round: 2, state: "open" });
    expect(it.answers).toEqual([
      expect.objectContaining({ round: 1, text: "use B", authority: "human" }),
    ]);
  });

  test("an owner answer stamped after a reopen it had not seen belongs to round 2", () => {
    const c = closedItem();
    const answer = answerRec({ item: c.item, text: "use B", at: at(10), device: "dev-b" });
    const it = item(
      fold([...c.records, reopenRec({ item: c.item, closes: c.close, at: at(6) }), answer]),
      c.item,
    );
    expect(it).toMatchObject({ round: 2, state: "answered" });
    expect(it.answers).toEqual([expect.objectContaining({ round: 2, text: "use B" })]);
  });

  test("an owner close stamped after a reopen it had not seen closes round 2 with human authority", () => {
    const c = closedItem();
    const ownerClose = closeRec({
      item: c.item,
      ref: ref(at(10)),
      at: at(10),
      round: 1,
      authority: "human",
      device: "dev-b",
    });
    const it = item(
      fold([...c.records, reopenRec({ item: c.item, closes: c.close, at: at(6) }), ownerClose]),
      c.item,
    );
    expect(it).toMatchObject({ round: 2, state: "done" });
    expect(it.close?.authority).toBe("human");
  });

  test("an agent close of round 1 after a reopen into round 2 is rejected and round 2 stays open", () => {
    const c = closedItem();
    const stale = closeRec({
      item: c.item,
      ref: ref(at(10)),
      at: at(10),
      round: 1,
      device: "dev-c",
    });
    const f = fold([...c.records, reopenRec({ item: c.item, closes: c.close, at: at(6) }), stale]);
    expect(item(f, c.item)).toMatchObject({ round: 2, state: "open" });
    expect(rejectedIds(f)).toEqual([stale.id]);
  });

  test("an agent close with a round higher than the round at its place applies", () => {
    const base = claimAndItem({ at: at(0) });
    const it = item(
      fold([...base.records, closeRec({ item: base.item, ref: ref(at(3)), at: at(3), round: 4 })]),
      base.item,
    );
    expect(it).toMatchObject({ round: 1, state: "done" });
  });

  test("an owner close ordering after an accepted agent reopen closes round 2", () => {
    const c = closedItem();
    const it = item(
      fold([
        ...c.records,
        reopenRec({ item: c.item, closes: c.close, at: at(6) }),
        closeRec({
          item: c.item,
          ref: ref(at(7)),
          at: at(7),
          round: 2,
          state: "withdrawn",
          authority: "human",
        }),
      ]),
      c.item,
    );
    expect(it).toMatchObject({ round: 2, state: "withdrawn" });
  });

  test("an owner answer ordering before the reopen stays in round 1 and is still listed", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({ item: base.item, text: "late answer", at: at(4), device: "dev-b" });
    const close = ref(at(5));
    const f = fold([
      ...base.records,
      answer,
      closeRec({ item: base.item, ref: close, at: at(5), sees: answer.id }),
      reopenRec({ item: base.item, closes: close, at: at(6) }),
    ]);
    const it = item(f, base.item);
    expect(it).toMatchObject({ round: 2, state: "open" });
    expect(it.answers).toEqual([expect.objectContaining({ round: 1, text: "late answer" })]);
  });

  test("an archive of round 1 does not archive round 2", () => {
    const c = closedItem();
    const f = fold(
      [
        ...c.records,
        archiveRec({ item: c.item, round: 1, at: at(6), device: "dev-b" }),
        reopenRec({ item: c.item, closes: c.close, at: at(7) }),
      ],
      at(60),
    );
    expect(item(f, c.item)).toMatchObject({ round: 2, state: "open", archived: false });
    const g = fold([...c.records, archiveRec({ item: c.item, round: 1, at: at(6) })], at(60));
    expect(item(g, c.item).archived).toBe(true);
  });

  test("a record repeating an earlier ref is rejected", () => {
    const base = claimAndItem({ at: at(0) });
    const dup = itemRec({ ref: base.item, claim: base.claim, n: 2, at: at(3), summary: "dup" });
    const f = fold([...base.records, dup]);
    expect(rejectedIds(f)).toEqual([dup.id]);
    expect(item(f, base.item).fields.summary).toBe("item 1");
  });

  test("an owner answer after an agent close makes the round answered; a later agent close makes it done", () => {
    const base = claimAndItem({ at: at(0) });
    const first = [
      ...base.records,
      closeRec({ item: base.item, ref: ref(at(5)), at: at(5) }),
      answerRec({ item: base.item, text: "use B", at: at(6), device: "dev-b" }),
    ];
    expect(item(fold(first), base.item)).toMatchObject({ round: 1, state: "answered" });
    const closedAgain = [
      ...first,
      closeRec({
        item: base.item,
        ref: ref(at(8)),
        at: at(8),
        sees: first.at(-1)!.id,
      }),
    ];
    expect(item(fold(closedAgain), base.item)).toMatchObject({ round: 1, state: "done" });
  });

  test("a reopen ordering after that answer is rejected", () => {
    const base = claimAndItem({ at: at(0) });
    const close = ref(at(5));
    const reopen = reopenRec({ item: base.item, closes: close, at: at(7) });
    const f = fold([
      ...base.records,
      closeRec({ item: base.item, ref: close, at: at(5) }),
      answerRec({ item: base.item, text: "use B", at: at(6), device: "dev-b" }),
      reopen,
    ]);
    expect(item(f, base.item)).toMatchObject({ round: 1, state: "answered" });
    expect(rejectedIds(f)).toEqual([reopen.id]);
  });

  test("a human answer, then an agent close that saw it without an answer: done, the human answer kept", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({ item: base.item, text: "use B", at: at(2) });
    const f = fold([
      ...base.records,
      answer,
      closeRec({ item: base.item, ref: ref(at(3)), at: at(3), answer: null, sees: answer.id }),
    ]);
    const it = item(f, base.item);
    expect(it.state).toBe("done");
    expect(it.answers).toEqual([
      expect.objectContaining({ round: 1, text: "use B", authority: "human" }),
    ]);
    expect(rejectedIds(f)).toEqual([]);
  });

  test("an agent close with an answer adds a second answer of the round", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({ item: base.item, text: "use B", at: at(2) });
    const f = fold([
      ...base.records,
      answer,
      closeRec({
        item: base.item,
        ref: ref(at(3)),
        at: at(3),
        answer: "switched to B and deployed",
        sees: answer.id,
      }),
    ]);
    expect(item(f, base.item).answers).toEqual([
      expect.objectContaining({ round: 1, text: "use B", authority: "human" }),
      expect.objectContaining({ round: 1, text: "switched to B and deployed", authority: "agent" }),
    ]);
  });
});

/** What every delivery order must fold to. */
function view(f: PulseFold): string {
  return JSON.stringify({
    items: [...f.items.values()].map((i) => [
      i.id,
      i.number,
      i.state,
      i.round,
      i.fields,
      i.answers,
    ]),
    groups: [...f.groups.values()].map((g) => [
      g.project,
      g.sessions[0]?.lines.now,
      g.items.map((i) => i.id),
    ]),
    rejected: f.rejected.map((r) => r.id).toSorted(),
  });
}

/** The owner's close on dev-a at 10:01, then the owner's answer on dev-b at 10:02. */
function answeredAfterClose() {
  const base = claimAndItem({ at: at(0) });
  const ownerClose = closeRec({
    item: base.item,
    ref: ref(at(1)),
    at: at(1),
    authority: "human",
    keep_until: "2026-11-01",
  });
  const answer = answerRec({
    item: base.item,
    text: "actually use option B",
    at: at(2),
    device: "dev-b",
  });
  return { base, ownerClose, answer };
}

const onBoard = (f: PulseFold, id: string): boolean =>
  f.groups.get("alpha")!.items.some((i) => i.id === id);

describe("an agent's close names the owner's answer it saw", () => {
  test("case A: a stale agent close after the owner's close and answer leaves the item answered", () => {
    const { base, ownerClose, answer } = answeredAfterClose();
    const stale = closeRec({
      item: base.item,
      ref: ref(at(3)),
      at: at(3),
      state: "withdrawn",
      device: "dev-c",
    });
    for (const records of [
      [...base.records, ownerClose, answer, stale],
      [stale, answer, ownerClose, ...base.records],
    ]) {
      const f = fold(records, Date.UTC(2026, 10, 5));
      const it = item(f, base.item);
      expect(it.state).toBe("answered");
      expect(it.archived).toBe(false);
      expect(onBoard(f, base.item)).toBe(true);
      expect(it.answers.map((a) => a.text)).toEqual(["actually use option B"]);
      expect(rejectedIds(f)).toEqual([stale.id]);
      expect(f.rejected[0]!.reason).toBe(
        "an agent close written before its device saw the owner's answer",
      );
    }
  });

  test("case B: an open item the owner answered stays answered against a stale agent close", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({
      item: base.item,
      text: "actually use option B",
      at: at(2),
      device: "dev-b",
    });
    const stale = closeRec({
      item: base.item,
      ref: ref(at(3)),
      at: at(3),
      state: "withdrawn",
      device: "dev-c",
    });
    for (const records of [
      [...base.records, answer, stale],
      [stale, answer, ...base.records],
    ]) {
      const f = fold(records, Date.UTC(2026, 10, 5));
      const it = item(f, base.item);
      expect(it.state).toBe("answered");
      expect(onBoard(f, base.item)).toBe(true);
      expect(it.answers.map((a) => a.text)).toEqual(["actually use option B"]);
      expect(rejectedIds(f)).toEqual([stale.id]);
    }
  });

  test("an agent close naming the owner's answer closes the item and keeps the answer", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({ item: base.item, text: "use B", at: at(2), device: "dev-b" });
    const close = closeRec({ item: base.item, ref: ref(at(3)), at: at(3), sees: answer.id });
    const f = fold([...base.records, answer, close]);
    expect(item(f, base.item)).toMatchObject({ state: "done", close: { ref: close.body["ref"] } });
    expect(item(f, base.item).answers).toEqual([
      expect.objectContaining({ round: 1, text: "use B", authority: "human", id: answer.id }),
    ]);
    expect(rejectedIds(f)).toEqual([]);
  });

  test("an informed agent close after the owner's close and a later owner answer supersedes the owner's close", () => {
    const { base, ownerClose, answer } = answeredAfterClose();
    const informed = closeRec({
      item: base.item,
      ref: ref(at(3)),
      at: at(3),
      state: "withdrawn",
      keep_until: "2026-12-01",
      answer: "switched to B and withdrew",
      device: "dev-c",
      sees: answer.id,
    });
    for (const records of [
      [...base.records, ownerClose, answer, informed],
      [informed, answer, ownerClose, ...base.records],
    ]) {
      const f = fold(records, Date.UTC(2026, 10, 5));
      const it = item(f, base.item);
      expect(it.state).toBe("withdrawn");
      expect(it.close).toMatchObject({
        ref: informed.body["ref"],
        authority: "agent",
        keepUntil: "2026-12-01",
      });
      expect(it.answers.map((a) => a.text)).toEqual([
        "actually use option B",
        "switched to B and withdrew",
      ]);
      expect(it.archived).toBe(false);
      expect(onBoard(f, base.item)).toBe(true);
      expect(f.dueArchives).toEqual([]);
      expect(f.nextChangeAt).toBe(Date.UTC(2026, 11, 2));
      expect(rejectedIds(f)).toEqual([]);
    }
  });

  test("a stale agent close after an informed agent close is rejected and the informed close holds", () => {
    const base = claimAndItem({ at: at(0) });
    const answer = answerRec({ item: base.item, text: "use option A", at: at(2), device: "dev-b" });
    const informed = closeRec({
      item: base.item,
      ref: ref(at(3)),
      at: at(3),
      keep_until: "2026-12-01",
      answer: "implemented option B",
      sees: answer.id,
    });
    const stale = closeRec({
      item: base.item,
      ref: ref(at(4)),
      at: at(4),
      state: "withdrawn",
      keep_until: "2026-11-01",
      answer: "stale withdraw",
      device: "dev-c",
      sees: null,
    });
    for (const records of [
      [...base.records, answer, informed, stale],
      [stale, informed, answer, ...base.records],
    ]) {
      const f = fold(records, Date.UTC(2026, 10, 5));
      const it = item(f, base.item);
      expect(it.state).toBe("done");
      expect(it.close).toMatchObject({ ref: informed.body["ref"], keepUntil: "2026-12-01" });
      expect(it.answers.map((a) => a.text)).toEqual(["use option A", "implemented option B"]);
      expect(it.archived).toBe(false);
      expect(onBoard(f, base.item)).toBe(true);
      expect(rejectedIds(f)).toEqual([stale.id]);
      expect(f.rejected[0]!.reason).toBe(
        "an agent close written before its device saw the owner's answer",
      );
    }
  });

  test("a losing agent close after an archive record of a closed round leaves the item archived", () => {
    const base = claimAndItem({ at: at(0) });
    const close = ref(at(1));
    const f = fold(
      [
        ...base.records,
        closeRec({ item: base.item, ref: close, at: at(1), authority: "human" }),
        archiveRec({ item: base.item, round: 1, at: at(2), device: "dev-b" }),
        closeRec({
          item: base.item,
          ref: ref(at(3)),
          at: at(3),
          state: "withdrawn",
          device: "dev-c",
        }),
      ],
      at(60),
    );
    const it = item(f, base.item);
    expect(it).toMatchObject({ state: "done", archived: true, archiveRecorded: true });
    expect(it.close).toMatchObject({ ref: close, authority: "human" });
    expect(f.dueArchives).toEqual([]);
    expect(rejectedIds(f)).toEqual([]);
  });
});

describe("order independence", () => {
  test("the same records in three input orders fold to the same result", () => {
    const base = claimAndItem({ at: at(0) });
    const other = claimAndItem({ at: at(1), device: "dev-b", project: "beta", summary: "b" });
    const close = ref(at(5));
    const answer = answerRec({ item: base.item, text: "use B", at: at(3), device: "dev-b" });
    const records = [
      ...base.records,
      ...other.records,
      editRec({ item: base.item, fields: { summary: "s2" }, at: at(2) }),
      answer,
      closeRec({ item: base.item, ref: close, at: at(5), sees: answer.id }),
      reopenRec({ item: base.item, closes: close, at: at(6) }),
      reopenRec({ item: base.item, closes: close, at: at(6), device: "dev-b" }),
      linesRec({ now: "x", at: at(7) }),
      linesRec({ now: "y", at: at(7), device: "dev-b" }),
    ];
    const orders = [records, records.toReversed(), [...records.slice(5), ...records.slice(0, 5)]];
    const views = orders.map((o) => view(fold(o)));
    expect(views[1]).toBe(views[0]);
    expect(views[2]).toBe(views[0]);
  });
});

describe("board order (design D7.3)", () => {
  test("open items by slot then number, then answered ones, then closed ones most recently closed first; never by waiting, deadline or age", () => {
    const claim = ref(at(0));
    const second = ref(at(-2));
    const ids = Array.from({ length: 5 }, (_, i) => ref(at(i + 1)));
    const early = ref(at(-1));
    const records = [
      slotRec({ ref: claim, at: at(0) }),
      slotRec({ ref: second, at: at(-2), slot: 2, device: "dev-b" }),
      // Raised first of all and blocked, but of the second slot: after every slot-1 item.
      itemRec({ ref: early, claim: second, n: 1, at: at(-1), device: "dev-b", waiting: "blocked" }),
      itemRec({
        ref: ids[2]!,
        claim,
        n: 3,
        at: at(3),
        waiting: "continuing",
        meanwhile: "m",
        deadline: "2026-11-03",
      }),
      itemRec({ ref: ids[3]!, claim, n: 4, at: at(4), waiting: "blocked" }),
      itemRec({ ref: ids[0]!, claim, n: 1, at: at(1), waiting: "continuing", meanwhile: "m" }),
      itemRec({
        ref: ids[1]!,
        claim,
        n: 2,
        at: at(2),
        waiting: "continuing",
        meanwhile: "m",
        deadline: "2026-11-02",
      }),
      itemRec({ ref: ids[4]!, claim, n: 5, at: at(1), kind: "notice" }),
      answerRec({ item: ids[1]!, text: "yes", at: at(6) }),
      closeRec({ item: ids[3]!, ref: ref(at(10)), at: at(10) }),
      closeRec({ item: ids[4]!, ref: ref(at(20)), at: at(20) }),
    ];
    const order = fold(records)
      .groups.get("alpha")!
      .items.map((i) => i.number);
    expect(order).toEqual(["1", "3", "2.1", "2", "5", "4"]);
  });

  test("open notices stand after the asks and the answered items, the most recently raised first (change pulse-notices)", () => {
    const claim = ref(at(0));
    const ids = Array.from({ length: 7 }, (_, i) => ref(at(i + 1)));
    const of = (n: number, extra: Record<string, unknown> = {}) =>
      itemRec({ ref: ids[n - 1]!, claim, n, at: at(n), ...extra });
    const records = [
      slotRec({ ref: claim, at: at(0) }),
      of(1, { kind: "notice" }),
      of(2, { kind: "notice" }),
      of(3),
      of(4, { kind: "action" }),
      of(5, { kind: "notice" }),
      of(6, { kind: "approval" }),
      // A notice the owner ended: it stands with the closed items.
      of(7, { kind: "notice" }),
      answerRec({ item: ids[5]!, text: "yes", at: at(10) }),
      closeRec({ item: ids[6]!, ref: ref(at(11)), at: at(11), authority: "human" }),
    ];
    for (const input of [records, records.toReversed()]) {
      const items = fold(input).groups.get("alpha")!.items;
      expect(items.map((i) => i.number)).toEqual(["3", "4", "6", "5", "2", "1", "7"]);
      expect(items.map(sectionOf)).toEqual([
        "open",
        "open",
        "answered",
        "news",
        "news",
        "news",
        "closed",
      ]);
      expect(items.toReversed().toSorted(compareBoardSections)).toEqual([...items]);
    }
    // A notice the owner answered waits for an agent: it is listed with the answered items.
    const answered = fold([...records, answerRec({ item: ids[1]!, text: "noted", at: at(12) })])
      .groups.get("alpha")!
      .items.map((i) => [i.number, sectionOf(i)]);
    expect(answered).toEqual([
      ["3", "open"],
      ["4", "open"],
      ["2", "answered"],
      ["6", "answered"],
      ["5", "news"],
      ["1", "news"],
      ["7", "closed"],
    ]);
  });

  test("a burst of notices never pushes an ask down the list", () => {
    const claim = ref(at(0));
    const records = [
      slotRec({ ref: claim, at: at(0) }),
      ...Array.from({ length: 15 }, (_, i) =>
        itemRec({ ref: ref(at(i + 1)), claim, n: i + 1, at: at(i + 1), kind: "notice" }),
      ),
      itemRec({ ref: ref(at(16)), claim, n: 16, at: at(16) }),
      itemRec({ ref: ref(at(17)), claim, n: 17, at: at(17) }),
    ];
    const order = fold(records)
      .groups.get("alpha")!
      .items.map((i) => i.number);
    expect(order.slice(0, 4)).toEqual(["16", "17", "15", "14"]);
    expect(order.at(-1)).toBe("1");
  });

  test("groups in the order of their first appearance on the board, never by name", () => {
    const claim = ref(at(0));
    const records = [
      slotRec({ ref: claim, at: at(0) }),
      linesRec({ project: "gamma", now: "x", at: at(1) }),
      itemRec({ ref: ref(at(2)), claim, n: 1, at: at(2), project: "alpha" }),
      itemRec({ ref: ref(at(3)), claim, n: 2, at: at(3), project: "delta" }),
      itemRec({ ref: ref(at(4)), claim, n: 3, at: at(4), project: "beta" }),
      // A later record of the first group moves nothing.
      itemRec({ ref: ref(at(5)), claim, n: 4, at: at(5), project: "gamma" }),
    ];
    expect([...fold(records).groups.keys()]).toEqual(["gamma", "alpha", "delta", "beta"]);
    expect([...fold(records.toReversed()).groups.keys()]).toEqual([
      "gamma",
      "alpha",
      "delta",
      "beta",
    ]);
  });
});

describe("record refs", () => {
  test("a stray ref on a lines record is not a repeat of an earlier ref: the lines apply", () => {
    const base = claimAndItem({ at: at(0) });
    const lines = linesRec({ now: "x", at: at(1) });
    const stray = { ...lines, body: { ...lines.body, ref: base.item } };
    const f = fold([...base.records, stray]);
    expect(f.rejected).toEqual([]);
    expect(f.groups.get("alpha")?.sessions[0]?.lines.now).toBe("x");
  });
});

describe("stale", () => {
  test("an item whose author was silent three days in its group is stale, still open", () => {
    const base = claimAndItem({ at: at(0) });
    expect(item(fold(base.records, at(0) + 3 * DAY - MINUTE), base.item).stale).toBe(false);
    const late = item(fold(base.records, at(0) + 3 * DAY), base.item);
    expect(late).toMatchObject({ stale: true, state: "open" });
    expect(late.staleAt).toBe(at(0) + 3 * DAY);
  });

  test("a board record of the author in the group resets the clock; elsewhere it does not", () => {
    const base = claimAndItem({ at: at(0) });
    const now = at(0) + 4 * DAY;
    const inGroup = linesRec({ now: "x", at: at(0) + 2 * DAY });
    expect(item(fold([...base.records, inGroup], now), base.item).stale).toBe(false);
    const elsewhere = linesRec({ project: "beta", now: "x", at: at(0) + 2 * DAY });
    expect(item(fold([...base.records, elsewhere], now), base.item).stale).toBe(true);
    const otherAgent = linesRec({ now: "x", at: at(0) + 2 * DAY, agent: "agent-2" });
    expect(item(fold([...base.records, otherAgent], now), base.item).stale).toBe(true);
  });

  test("a notice of a silent agent is never stale, and its question is (change pulse-notices)", () => {
    const base = claimAndItem({ at: at(0), kind: "notice" });
    const question = ref(at(1));
    const records = [
      ...base.records,
      itemRec({ ref: question, claim: base.claim, n: 2, at: at(1) }),
    ];
    const late = fold(records, at(0) + 4 * DAY);
    expect(item(late, question)).toMatchObject({ stale: true, state: "open" });
    expect(item(late, base.item)).toMatchObject({ stale: false, staleAt: null, state: "open" });
    // A notice the owner answered waits for an agent to close it and is not stale either.
    const answered = fold(
      [...records, answerRec({ item: base.item, text: "noted", at: at(2) })],
      at(0) + 30 * DAY,
    );
    expect(item(answered, base.item)).toMatchObject({
      stale: false,
      staleAt: null,
      state: "answered",
    });
  });

  test("a stale question edited into a notice loses the mark at the next fold", () => {
    const base = claimAndItem({ at: at(0) });
    const now = at(0) + 4 * DAY;
    expect(item(fold(base.records, now), base.item).stale).toBe(true);
    // The edit is another agent's, so the author's silence goes on.
    const edit = editRec({
      item: base.item,
      fields: { kind: "notice", waiting: null },
      at: at(0) + 4 * DAY - MINUTE,
      agent: "agent-2",
    });
    const edited = item(fold([...base.records, edit], now), base.item);
    expect(edited.fields.kind).toBe("notice");
    expect(edited).toMatchObject({ stale: false, staleAt: null });
  });

  test("the next change of the board names no stale time for a notice", () => {
    const notice = claimAndItem({ at: at(0), kind: "notice" });
    expect(fold(notice.records, at(60)).nextChangeAt).toBeNull();
    const question = claimAndItem({ at: at(0) });
    expect(fold(question.records, at(60)).nextChangeAt).toBe(at(0) + 3 * DAY);
  });
});

describe("reading the stream", () => {
  let store: TestStore | null = null;
  afterEach(() => {
    store?.cleanup();
    store = null;
  });

  test("a record in private/pulse is never read", () => {
    store = makeTestStore("o2b-pulse-fold-");
    const handle = openStore({ root: store.root, device: "dev-a" });
    const shared = ref(at(0));
    const hidden = ref(at(1));
    for (const [partition, r] of [
      ["shared", shared],
      ["private", hidden],
    ] as const) {
      appendRecord(handle, {
        partition,
        stream: PULSE_STREAM,
        kind: "pulse-slot",
        agent: "agent-1",
        body: { ref: r, slot: 1, replaces: null, authority: "agent" },
      });
    }
    const read = readPulseRecords(handle);
    expect(read.unreadable).toEqual([]);
    expect(read.records.map((r) => r.body["ref"])).toEqual([shared]);
  });
});
