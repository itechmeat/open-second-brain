/**
 * A replaced notice in the fold (change pulse-notices, design D9.1, D9.2;
 * spec `pulse-board` "A notice replaces the open notices of its subject",
 * "Open notices are listed by their newest change"):
 *
 * One record carries a replacement: the successor's own `pulse-raise` or
 * `pulse-transition` (`edited`) record naming predecessor item ids in
 * `replaces`. The fold ends each eligible predecessor at that point in
 * merged record order, freezes its summary, details, time and token in the
 * successor's history, and records claims that did not hold in
 * `replacesLost`.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_MOVE_KIND } from "../../../src/core/pulse/constants.ts";
import {
  compareBoardSections,
  foldPulse,
  sectionOf,
  type FoldedItem,
} from "../../../src/core/pulse/fold.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import { buildRecord } from "../../../src/core/store/envelope.ts";
import { boardStore } from "./fixtures/board-store.ts";
import { readPulseSnapshot230 } from "./fixtures/snapshot-230-reader.ts";
import {
  at,
  editRec,
  projectRec,
  raiseRec,
  ref,
  reopenRec,
  transitionRec,
} from "./fixtures/records.ts";

const NOW = at(120);
const DAY_MS = 24 * 60 * 60 * 1000;
const projectId = ref(at(0));
const project = projectRec({ at: at(0), key: "alpha", id: projectId, letters: "al" });
const otherProjectId = ref(at(1));
const otherProject = projectRec({ at: at(1), key: "beta", id: otherProjectId, letters: "be" });

/** A notice raised at minute `m` as number `n`, with its item id. */
const notice = (
  m: number,
  n: number,
  extra: {
    readonly summary?: string;
    readonly details?: string | null;
    readonly replaces?: string[];
    readonly project_id?: string;
    readonly device?: string;
  } = {},
) => {
  const id = ref(at(m));
  return {
    id,
    record: raiseRec({
      at: at(m),
      item: id,
      project_id: extra.project_id ?? projectId,
      n,
      kind: "notice",
      ...extra,
    }),
  };
};

describe("one record carries a replacement", () => {
  test("a raise with replaces ends the predecessor and freezes its texts in the successor's history", () => {
    const old = notice(2, 1, { summary: "Merged: importer", details: "Initial details." });
    const next = notice(5, 2, { summary: "Merged: importer + tests", replaces: [old.id] });
    const fold = foldPulse([project, old.record, next.record], { now: NOW });
    expect(fold.rejected).toEqual([]);
    const replaced = fold.items.get(old.id)!;
    expect(replaced.state).toBe("withdrawn");
    expect(replaced.close?.authority).toBe("agent");
    expect(replaced.close?.at).toBe(at(5));
    expect(replaced.close?.replacedBy).toBe(next.id);
    expect(replaced.replacedBy).toBe(next.id);
    expect(replaced.replaces).toEqual([]);
    expect(sectionOf(replaced)).toBe("closed");

    const successor = fold.items.get(next.id)!;
    expect(successor.state).toBe("open");
    expect(successor.replacedBy).toBeNull();
    expect(successor.replaces).toEqual([
      {
        item: old.id,
        tokenAt: "al1",
        summary: "Merged: importer",
        details: "Initial details.",
        replacedAt: at(5),
      },
    ]);
    expect(successor.replacesLost).toEqual([]);
  });

  test("an edit with replaces ends each eligible predecessor and freezes its texts", () => {
    const first = notice(2, 1, { summary: "First", details: "Details one" });
    const second = notice(3, 2, { summary: "Second", details: null });
    const successor = notice(4, 3, { summary: "Combined" });
    const fold = foldPulse(
      [
        project,
        first.record,
        second.record,
        successor.record,
        transitionRec({
          at: at(6),
          item: successor.id,
          op: "edited",
          fields: {},
          replaces: [first.id, second.id],
        }),
      ],
      { now: NOW },
    );
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(first.id)!.state).toBe("withdrawn");
    expect(fold.items.get(first.id)!.replacedBy).toBe(successor.id);
    expect(fold.items.get(second.id)!.state).toBe("withdrawn");
    expect(fold.items.get(second.id)!.replacedBy).toBe(successor.id);
    expect(fold.items.get(successor.id)!.replaces).toEqual([
      {
        item: first.id,
        tokenAt: "al1",
        summary: "First",
        details: "Details one",
        replacedAt: at(6),
      },
      {
        item: second.id,
        tokenAt: "al2",
        summary: "Second",
        details: null,
        replacedAt: at(6),
      },
    ]);
    expect(fold.items.get(successor.id)!.replacesLost).toEqual([]);
  });

  test("two successors from two devices naming one predecessor: first holds it, second records replacesLost", () => {
    const old = notice(2, 1, { summary: "Original notice", details: "Original details" });
    const first = notice(5, 2, {
      summary: "Successor B from dev-a",
      replaces: [old.id],
      device: "dev-a",
    });
    const second = notice(6, 2, {
      summary: "Successor C from dev-b",
      replaces: [old.id],
      device: "dev-b",
    });
    const fold = foldPulse([project, old.record, first.record, second.record], { now: NOW });
    expect(fold.rejected).toEqual([]);
    const pred = fold.items.get(old.id)!;
    expect(pred.state).toBe("withdrawn");
    expect(pred.replacedBy).toBe(first.id);
    expect(pred.close?.at).toBe(at(5));

    const b = fold.items.get(first.id)!;
    expect(b.replaces).toEqual([
      {
        item: old.id,
        tokenAt: "al1",
        summary: "Original notice",
        details: "Original details",
        replacedAt: at(5),
      },
    ]);
    expect(b.replacesLost).toEqual([]);

    const c = fold.items.get(second.id)!;
    expect(c.replaces).toEqual([]);
    expect(c.replacesLost).toEqual([{ item: old.id, reason: "already-replaced" }]);
  });

  test("owner's seen mark before successor: predecessor stays done and successor records replacesLost", () => {
    const old = notice(2, 1, { summary: "Original" });
    const ownerSeen = transitionRec({
      at: at(4),
      item: old.id,
      op: "closed",
      ref: ref(at(4)),
      authority: "human",
    });
    const next = notice(5, 2, { summary: "Later successor", replaces: [old.id] });
    const fold = foldPulse([project, old.record, ownerSeen, next.record], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(old.id)!.state).toBe("done");
    expect(fold.items.get(old.id)!.replacedBy).toBeNull();
    expect(fold.items.get(next.id)!.replaces).toEqual([]);
    expect(fold.items.get(next.id)!.replacesLost).toEqual([{ item: old.id, reason: "closed" }]);
  });

  test("successor before owner's seen mark: owner's seen mark wins on predecessor while successor keeps frozen history", () => {
    const old = notice(2, 1, { summary: "Original", details: "Before seen" });
    const next = notice(4, 2, { summary: "Successor", replaces: [old.id] });
    const ownerSeen = transitionRec({
      at: at(5),
      item: old.id,
      op: "closed",
      ref: ref(at(5)),
      authority: "human",
    });
    const fold = foldPulse([project, old.record, next.record, ownerSeen], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(old.id)!.state).toBe("done");
    expect(fold.items.get(old.id)!.replacedBy).toBeNull();
    expect(fold.items.get(next.id)!.replaces).toEqual([
      {
        item: old.id,
        tokenAt: "al1",
        summary: "Original",
        details: "Before seen",
        replacedAt: at(4),
      },
    ]);
    expect(fold.items.get(next.id)!.replacesLost).toEqual([]);
  });

  test("owner's answer before successor: predecessor stays answered and successor records replacesLost", () => {
    const old = notice(2, 1, { summary: "Original" });
    const ownerAnswer = transitionRec({
      at: at(4),
      item: old.id,
      op: "answered",
      answer: "Please keep this",
      authority: "human",
    });
    const next = notice(5, 2, { summary: "Successor", replaces: [old.id] });
    const fold = foldPulse([project, old.record, ownerAnswer, next.record], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(old.id)!.state).toBe("answered");
    expect(fold.items.get(old.id)!.replacedBy).toBeNull();
    expect(fold.items.get(next.id)!.replaces).toEqual([]);
    expect(fold.items.get(next.id)!.replacesLost).toEqual([{ item: old.id, reason: "answered" }]);
  });

  test("successor before owner's answer: predecessor becomes answered while successor keeps frozen history", () => {
    const old = notice(2, 1, { summary: "Original", details: "Details" });
    const next = notice(4, 2, { summary: "Successor", replaces: [old.id] });
    const ownerAnswer = transitionRec({
      at: at(5),
      item: old.id,
      op: "answered",
      answer: "Actually wait",
      authority: "human",
    });
    const fold = foldPulse([project, old.record, next.record, ownerAnswer], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(old.id)!.state).toBe("answered");
    expect(fold.items.get(old.id)!.replacedBy).toBeNull();
    expect(fold.items.get(next.id)!.replaces).toEqual([
      {
        item: old.id,
        tokenAt: "al1",
        summary: "Original",
        details: "Details",
        replacedAt: at(4),
      },
    ]);
    expect(fold.items.get(next.id)!.replacesLost).toEqual([]);
  });

  test("ineligible claims (other project, non-notice, unknown, self) land in replacesLost", () => {
    const foreign = notice(2, 1, { project_id: otherProjectId, summary: "Other project" });
    const askId = ref(at(3));
    const askRec = raiseRec({
      at: at(3),
      item: askId,
      project_id: projectId,
      n: 1,
      kind: "question",
      waiting: "blocked",
      summary: "Not a notice",
    });
    const unknownId = ref(at(99));
    const succId = ref(at(5));
    const succ = raiseRec({
      at: at(5),
      item: succId,
      project_id: projectId,
      n: 2,
      kind: "notice",
      summary: "Successor",
      replaces: [foreign.id, askId, unknownId, succId],
    });
    const fold = foldPulse([project, otherProject, foreign.record, askRec, succ], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(foreign.id)!.state).toBe("open");
    expect(fold.items.get(askId)!.state).toBe("open");
    expect(fold.items.get(succId)!.replaces).toEqual([]);
    expect(fold.items.get(succId)!.replacesLost).toEqual([
      { item: foreign.id, reason: "other-project" },
      { item: askId, reason: "not-notice" },
      { item: unknownId, reason: "unknown" },
      { item: succId, reason: "self" },
    ]);
  });

  test("predecessor edited before and after replacement: history holds the text before", () => {
    const old = notice(2, 1, { summary: "Version 1", details: "Details 1" });
    const beforeEdit = transitionRec({
      at: at(3),
      item: old.id,
      op: "edited",
      fields: { summary: "Version 2", details: "Details 2" },
    });
    const next = notice(4, 2, { summary: "Successor", replaces: [old.id] });
    const afterEdit = transitionRec({
      at: at(6),
      item: old.id,
      op: "edited",
      fields: { summary: "Version 3", details: "Details 3" },
      authority: "human",
    });
    const fold = foldPulse([project, old.record, beforeEdit, next.record, afterEdit], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(old.id)!.fields.summary).toBe("Version 3");
    expect(fold.items.get(old.id)!.fields.details).toBe("Details 3");
    expect(fold.items.get(next.id)!.replaces).toEqual([
      {
        item: old.id,
        tokenAt: "al1",
        summary: "Version 2",
        details: "Details 2",
        replacedAt: at(4),
      },
    ]);
  });

  test("chain A -> B -> C keeps each history as its own frozen list", () => {
    const a = notice(2, 1, { summary: "Notice A", details: "A details" });
    const b = notice(4, 2, { summary: "Notice B", details: "B details", replaces: [a.id] });
    const c = notice(6, 3, { summary: "Notice C", details: "C details", replaces: [b.id] });
    const fold = foldPulse([project, a.record, b.record, c.record], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(a.id)!.state).toBe("withdrawn");
    expect(fold.items.get(a.id)!.replacedBy).toBe(b.id);
    expect(fold.items.get(b.id)!.state).toBe("withdrawn");
    expect(fold.items.get(b.id)!.replacedBy).toBe(c.id);
    expect(fold.items.get(b.id)!.replaces).toEqual([
      { item: a.id, tokenAt: "al1", summary: "Notice A", details: "A details", replacedAt: at(4) },
    ]);
    expect(fold.items.get(c.id)!.state).toBe("open");
    expect(fold.items.get(c.id)!.replaces).toEqual([
      { item: b.id, tokenAt: "al2", summary: "Notice B", details: "B details", replacedAt: at(6) },
    ]);
  });

  test("reopening a replaced predecessor leaves successor history untouched, and it can replace its former successor", () => {
    const a = notice(2, 1, { summary: "Notice A", details: "A details" });
    const b = notice(4, 2, { summary: "Notice B", details: "B details", replaces: [a.id] });
    const reopenA = reopenRec({
      at: at(6),
      item: a.id,
      closes: b.record.id,
      reason: "the owner asked",
    });
    const aReplacesB = transitionRec({
      at: at(8),
      item: a.id,
      op: "edited",
      fields: { summary: "Notice A revived" },
      replaces: [b.id],
    });
    const fold = foldPulse([project, a.record, b.record, reopenA, aReplacesB], { now: NOW });
    expect(fold.rejected).toEqual([]);
    const itemA = fold.items.get(a.id)!;
    const itemB = fold.items.get(b.id)!;
    expect(itemA.state).toBe("open");
    expect(itemA.replacedBy).toBeNull();
    expect(itemA.replaces).toEqual([
      { item: b.id, tokenAt: "al2", summary: "Notice B", details: "B details", replacedAt: at(8) },
    ]);
    expect(itemB.state).toBe("withdrawn");
    expect(itemB.replacedBy).toBe(a.id);
    expect(itemB.replaces).toEqual([
      { item: a.id, tokenAt: "al1", summary: "Notice A", details: "A details", replacedAt: at(4) },
    ]);
  });

  test("reopening two predecessors replaced by one successor record succeeds for both", () => {
    const a = notice(2, 1, { summary: "A" });
    const b = notice(3, 2, { summary: "B" });
    const c = notice(4, 3, { summary: "C", replaces: [a.id, b.id] });
    const fold = foldPulse(
      [
        project,
        a.record,
        b.record,
        c.record,
        reopenRec({ at: at(6), item: a.id, closes: c.record.id, reason: "reopen a" }),
        reopenRec({ at: at(7), item: b.id, closes: c.record.id, reason: "reopen b" }),
      ],
      { now: NOW },
    );
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(a.id)!.state).toBe("open");
    expect(fold.items.get(b.id)!.state).toBe("open");
    expect(fold.items.get(c.id)!.replaces).toHaveLength(2);
  });

  test("a predecessor that left the board by retention stays in successor history with token_at fallback", () => {
    const old = notice(2, 1, { summary: "Old notice", details: "Old details" });
    const next = notice(4, 2, { summary: "Current notice", replaces: [old.id] });
    const board = boardStore("o2b-pulse-replace-retention-");
    try {
      board.put([project, old.record, next.record]);
      const afterRetention = at(4) + 8 * DAY_MS;
      const snapshot = board.refresh(afterRetention).snapshot;
      const items = snapshot.groups[0]!.items;
      // Predecessor left the board by retention.
      expect(items.find((i) => i.id === old.id)).toBeUndefined();
      const succSnap = items.find((i) => i.id === next.id)!;
      expect(succSnap.replaces).toEqual([
        {
          item: old.id,
          token_at: "al1",
          summary: "Old notice",
          details: "Old details",
          replaced_at: new Date(at(4)).toISOString(),
        },
      ]);
      // Board document still shows the frozen text with token_at fallback.
      const doc = boardForBrowser(snapshot, { markdownPage: null });
      const succWeb = doc.groups[0]!.items.find((i) => i.id === next.id)!;
      expect(succWeb.replaces).toEqual([
        {
          token: "al1",
          summary: "Old notice",
          details: "Old details",
          replaced_at: new Date(at(4)).toISOString(),
        },
      ]);
    } finally {
      board.cleanup();
    }
  });

  test("a predecessor moved after replacement resolves its current token while on the board and falls back to token_at after retention", () => {
    const old = notice(2, 1, { summary: "Moved notice", details: "Keep me" });
    const next = notice(4, 2, { summary: "Successor", replaces: [old.id] });
    const moveOld = buildRecord({
      hlc: { physical: at(6), counter: 0 },
      device: "dev-a",
      agent: "owner",
      kind: PULSE_MOVE_KIND,
      body: { item: old.id, project_id: otherProjectId, claim: { n: 1 }, authority: "human" },
    });
    const board = boardStore("o2b-pulse-replace-moved-");
    try {
      board.put([project, otherProject, old.record, next.record, moveOld]);
      const snapLive = board.refresh(NOW).snapshot;
      const docLive = boardForBrowser(snapLive, { markdownPage: null });
      const succLive = docLive.groups.flatMap((g) => g.items).find((i) => i.id === next.id)!;
      expect(succLive.replaces).toEqual([
        {
          token: "be1",
          summary: "Moved notice",
          details: "Keep me",
          replaced_at: new Date(at(4)).toISOString(),
        },
      ]);
      // After retention, old leaves the board; token_at is al1 (its token at replacement).
      const snapArchived = board.refresh(at(4) + 8 * DAY_MS).snapshot;
      const docArchived = boardForBrowser(snapArchived, { markdownPage: null });
      const succArchived = docArchived.groups
        .flatMap((g) => g.items)
        .find((i) => i.id === next.id)!;
      expect(succArchived.replaces).toEqual([
        {
          token: "al1",
          summary: "Moved notice",
          details: "Keep me",
          replaced_at: new Date(at(4)).toISOString(),
        },
      ]);
    } finally {
      board.cleanup();
    }
  });

  test("a record whose replaces is no item id is rejected", () => {
    const old = notice(2, 1);
    const bad = raiseRec({
      at: at(3),
      item: ref(at(3)),
      project_id: projectId,
      n: 2,
      kind: "notice",
      replaces: ["o2b1"],
    });
    const fold = foldPulse([project, old.record, bad], { now: NOW });
    expect(fold.rejected.map((r) => r.id)).toEqual([bad.id]);
  });

  test("a withdrawal record carrying replaced_by no longer sets replacedBy", () => {
    const old = notice(2, 1);
    const next = notice(3, 2);
    const stray = buildRecord({
      hlc: { physical: at(4), counter: 0 },
      device: "dev-a",
      agent: "agent-1",
      kind: "pulse-transition",
      body: {
        item: old.id,
        op: "withdrawn",
        text: "Withdrew it.",
        ref: ref(at(4)),
        round: 1,
        answer: null,
        keep_until: null,
        checkpoint: null,
        sees: null,
        replaced_by: next.id,
        authority: "agent",
      },
    });
    const fold = foldPulse([project, old.record, next.record, stray], { now: NOW });
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(old.id)!.state).toBe("withdrawn");
    expect(fold.items.get(old.id)!.replacedBy).toBeNull();
  });

  test("the snapshot carries frozen replaces and replaced_by, and the 2.3.0 reader still lists the items", () => {
    const old = notice(2, 1, { summary: "Old summary", details: "Old details" });
    const next = notice(5, 2, { summary: "New summary", replaces: [old.id] });
    const board = boardStore("o2b-pulse-replace-fold-");
    try {
      board.put([project, old.record, next.record]);
      const snapshot = board.refresh(NOW).snapshot;
      const items = snapshot.groups[0]!.items;
      expect(items.find((i) => i.id === old.id)!.replaced_by).toBe("al2");
      expect(items.find((i) => i.id === next.id)!.replaced_by).toBeNull();
      expect(items.find((i) => i.id === next.id)!.replaces).toEqual([
        {
          item: old.id,
          token_at: "al1",
          summary: "Old summary",
          details: "Old details",
          replaced_at: new Date(at(5)).toISOString(),
        },
      ]);
      // The reader of 2.3.0 ignores fields it does not know.
      const read = readPulseSnapshot230(board.handle);
      expect(read).not.toBeNull();
      expect(read!.groups[0]!.items.map((i) => i.number)).toEqual(["al2", "al1"]);
    } finally {
      board.cleanup();
    }
  });
});

describe("the board order of the open notices", () => {
  const first = notice(2, 1);
  const second = notice(3, 2);
  const third = notice(4, 3);

  test("follows the time of the newest change, newest first", () => {
    const fold = foldPulse(
      [
        project,
        first.record,
        second.record,
        third.record,
        transitionRec({
          at: at(10),
          item: first.id,
          op: "edited",
          fields: { summary: "Corrected" },
        }),
      ],
      { now: NOW },
    );
    const items = [...fold.items.values()]
      .toSorted(compareBoardSections)
      .filter((i) => sectionOf(i) === "news");
    expect(items.map((i) => i.number)).toEqual(["al1", "al3", "al2"]);
  });

  test("two notices changed at one instant keep the reverse number order", () => {
    const fold = foldPulse([project, first.record, second.record, third.record], { now: NOW });
    const items = [...fold.items.values()].toSorted(compareBoardSections);
    expect(items.map((i) => i.number)).toEqual(["al3", "al2", "al1"]);
  });

  test("a successor raised with replaces stands above what it replaced, which is closed", () => {
    const next = notice(5, 4, { replaces: [second.id] });
    const fold = foldPulse([project, first.record, second.record, third.record, next.record], {
      now: NOW,
    });
    const sorted = [...fold.items.values()].toSorted(compareBoardSections);
    expect(sorted.map((i) => [i.number, sectionOf(i)])).toEqual([
      ["al4", "news"],
      ["al3", "news"],
      ["al1", "news"],
      ["al2", "closed"],
    ]);
  });

  test("Finding 6: an edit that leaves displayed content unchanged does not promote the notice", () => {
    const a = notice(2, 1, { summary: "Initial A" });
    const b = notice(5, 2, { summary: "Newer B" });
    const ownerEditA = transitionRec({
      at: at(3),
      item: a.id,
      op: "edited",
      fields: { summary: "Owner text" },
      authority: "human",
    });
    // Agent tries to overwrite owner's summary at minute 10: human register wins, displayed summary stays "Owner text".
    const losingAgentEdit = transitionRec({
      at: at(10),
      item: a.id,
      op: "edited",
      fields: { summary: "Agent text" },
      authority: "agent",
    });
    // Agent writes the exact same displayed text (with a line break that collapses) at minute 11.
    const sameTextEdit = transitionRec({
      at: at(11),
      item: a.id,
      op: "edited",
      fields: { summary: "Owner\ntext" },
      authority: "human",
    });
    const fold = foldPulse(
      [project, a.record, ownerEditA, b.record, losingAgentEdit, sameTextEdit],
      {
        now: NOW,
      },
    );
    const news = [...fold.items.values()]
      .toSorted(compareBoardSections)
      .filter((i) => sectionOf(i) === "news");
    // B (at 5) stays above A (last effective change at 3).
    expect(news.map((i) => i.number)).toEqual(["al2", "al1"]);
  });

  test("Finding 6: effective changes (details, becoming a notice, held replaces, owner move) advance the notice order, while lost replaces does not", () => {
    const a = notice(2, 1, { summary: "Notice A" });
    const b = notice(5, 2, { summary: "Notice B" });
    const c = notice(3, 3, { summary: "Notice C" });
    const unknownId = ref(at(99));
    // Edit with only a lost replaces claim does not move A above B.
    const lostEdit = transitionRec({
      at: at(10),
      item: a.id,
      op: "edited",
      fields: {},
      replaces: [unknownId],
    });
    const foldLost = foldPulse([project, a.record, c.record, b.record, lostEdit], { now: NOW });
    expect(
      [...foldLost.items.values()]
        .toSorted(compareBoardSections)
        .filter((i) => sectionOf(i) === "news")
        .map((i) => i.number),
    ).toEqual(["al2", "al3", "al1"]);

    // Edit with a held replaces claim moves A above B.
    const heldEdit = transitionRec({
      at: at(12),
      item: a.id,
      op: "edited",
      fields: {},
      replaces: [c.id],
    });
    const foldHeld = foldPulse([project, a.record, c.record, b.record, heldEdit], { now: NOW });
    expect(
      [...foldHeld.items.values()]
        .toSorted(compareBoardSections)
        .filter((i) => sectionOf(i) === "news")
        .map((i) => i.number),
    ).toEqual(["al1", "al2"]);

    // Details change moves B above A.
    const detailsEdit = transitionRec({
      at: at(14),
      item: b.id,
      op: "edited",
      fields: { details: "Added details" },
    });
    const foldDetails = foldPulse([project, a.record, c.record, b.record, heldEdit, detailsEdit], {
      now: NOW,
    });
    expect(
      [...foldDetails.items.values()]
        .toSorted(compareBoardSections)
        .filter((i) => sectionOf(i) === "news")
        .map((i) => i.number),
    ).toEqual(["al2", "al1"]);

    // An ask edited into a notice takes that edit's time.
    const askId = ref(at(1));
    const askRecord = raiseRec({
      at: at(1),
      item: askId,
      project_id: projectId,
      n: 4,
      kind: "question",
      waiting: "blocked",
      summary: "Was a question",
    });
    const toNotice = transitionRec({
      at: at(16),
      item: askId,
      op: "edited",
      fields: { kind: "notice", waiting: null },
    });
    const foldKind = foldPulse(
      [project, askRecord, a.record, c.record, b.record, heldEdit, detailsEdit, toNotice],
      { now: NOW },
    );
    expect(
      [...foldKind.items.values()]
        .toSorted(compareBoardSections)
        .filter((i) => sectionOf(i) === "news")
        .map((i) => i.number),
    ).toEqual(["al4", "al2", "al1"]);

    // An owner move advances notice order in the target project.
    const foreign = notice(2, 1, { project_id: otherProjectId, summary: "Old foreign notice" });
    const moveIn = buildRecord({
      hlc: { physical: at(20), counter: 0 },
      device: "dev-a",
      agent: "owner",
      kind: PULSE_MOVE_KIND,
      body: { item: foreign.id, project_id: projectId, claim: { n: 5 }, authority: "human" },
    });
    const foldMove = foldPulse([project, otherProject, foreign.record, b.record, moveIn], {
      now: NOW,
    });
    expect(
      [...foldMove.items.values()]
        .toSorted(compareBoardSections)
        .filter((i) => sectionOf(i) === "news")
        .map((i) => i.number),
    ).toEqual(["al5", "al2"]);
  });
});

describe("an edit record of an earlier release", () => {
  test("with no replaces folds as before", () => {
    const old = notice(2, 1);
    const fold = foldPulse(
      [project, old.record, editRec({ at: at(3), item: old.id, fields: { summary: "Edited" } })],
      { now: NOW },
    );
    expect(fold.rejected).toEqual([]);
    const item: FoldedItem = fold.items.get(old.id)!;
    expect(item.fields.summary).toBe("Edited");
    expect(item.replaces).toEqual([]);
  });
});
