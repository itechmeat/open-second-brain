/**
 * Retention of closed items (design D13; spec `pulse-board` "The agent
 * decides how long a closed item stays", "Retention applies without any
 * session running"): computed at fold time from the records and the time
 * of the fold, with no record written.
 */
import { describe, expect, test } from "bun:test";

import { foldPulse, type FoldedItem } from "../../../src/core/pulse/fold.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  answerRec,
  archiveRec,
  at,
  checkpointRec,
  claimAndItem,
  closeRec,
  DAY,
  MINUTE,
  ref,
  reopenRec,
} from "./fixtures/records.ts";

const CLOSED_AT = at(10);

function closed(close: Partial<Parameters<typeof closeRec>[0]> = {}) {
  const base = claimAndItem({ at: at(0) });
  const closeRef = ref(CLOSED_AT);
  return {
    ...base,
    closeRef,
    records: [
      ...base.records,
      closeRec({ item: base.item, ref: closeRef, at: CLOSED_AT, ...close }),
    ],
  };
}

const itemAt = (records: StoreRecord[], id: string, now: number): FoldedItem =>
  foldPulse(records, { now }).items.get(id)!;

const onBoard = (records: StoreRecord[], id: string, now: number): boolean =>
  foldPulse(records, { now })
    .groups.get("alpha")
    ?.items.some((i) => i.id === id) === true;

describe("default retention", () => {
  test("seven days after the close: archived a minute past, kept a minute before", () => {
    const c = closed();
    expect(itemAt(c.records, c.item, CLOSED_AT + 7 * DAY - MINUTE).archived).toBe(false);
    expect(onBoard(c.records, c.item, CLOSED_AT + 7 * DAY - MINUTE)).toBe(true);
    const later = itemAt(c.records, c.item, CLOSED_AT + 7 * DAY + MINUTE);
    expect(later).toMatchObject({ archived: true, state: "done" });
    expect(later.archivedAt).toBe(CLOSED_AT + 7 * DAY);
    expect(onBoard(c.records, c.item, CLOSED_AT + 7 * DAY + MINUTE)).toBe(false);
  });

  test("an open item is never archived by time", () => {
    const base = claimAndItem({ at: at(0) });
    expect(itemAt(base.records, base.item, at(0) + 400 * DAY).archived).toBe(false);
  });
});

describe("keep_until", () => {
  // CLOSED_AT is on 2026-11-02.
  test("a date of yesterday archives, tomorrow keeps", () => {
    const now = Date.UTC(2026, 10, 5, 12, 0, 0);
    const yesterday = closed({ keep_until: "2026-11-04" });
    const it = itemAt(yesterday.records, yesterday.item, now);
    expect(it.archived).toBe(true);
    expect(it.archivedAt).toBe(Date.UTC(2026, 10, 5, 0, 0, 0));
    const tomorrow = closed({ keep_until: "2026-11-06" });
    expect(itemAt(tomorrow.records, tomorrow.item, now).archived).toBe(false);
  });

  test("a far date keeps the item past seven days", () => {
    const far = closed({ keep_until: "2029-11-02" });
    expect(itemAt(far.records, far.item, CLOSED_AT + 30 * DAY).archived).toBe(false);
  });
});

describe("checkpoint", () => {
  test("keeps the item after 30 days until a declaration recorded after the close", () => {
    const c = closed({ checkpoint: "release 3" });
    const now = CLOSED_AT + 30 * DAY;
    expect(itemAt(c.records, c.item, now)).toMatchObject({
      archived: false,
      close: { checkpoint: "release 3" },
    });
    const declared = [
      ...c.records,
      checkpointRec({ label: "release 3", at: CLOSED_AT + 31 * DAY - MINUTE }),
    ];
    const it = itemAt(declared, c.item, CLOSED_AT + 31 * DAY);
    expect(it.archived).toBe(true);
    expect(it.archivedAt).toBe(CLOSED_AT + 31 * DAY - MINUTE);
    expect(it.archivedDevice).toBe("dev-a");
  });

  test("a declaration recorded before the close does not count", () => {
    const c = closed({ checkpoint: "release 3" });
    const early = [...c.records, checkpointRec({ label: "release 3", at: CLOSED_AT - MINUTE })];
    expect(itemAt(early, c.item, CLOSED_AT + 30 * DAY).archived).toBe(false);
  });

  test("a declaration of another group or another label does not count", () => {
    const c = closed({ checkpoint: "release 3" });
    const records = [
      ...c.records,
      checkpointRec({ label: "release 3", project: "beta", at: CLOSED_AT + MINUTE }),
      checkpointRec({ label: "release 4", at: CLOSED_AT + MINUTE }),
    ];
    expect(itemAt(records, c.item, CLOSED_AT + 30 * DAY).archived).toBe(false);
  });
});

describe("both", () => {
  test("whichever comes first archives", () => {
    const now = Date.UTC(2026, 10, 10, 12, 0, 0);
    const dateFirst = closed({ keep_until: "2026-11-05", checkpoint: "release 3" });
    expect(itemAt(dateFirst.records, dateFirst.item, now).archived).toBe(true);
    const labelFirst = closed({ keep_until: "2026-12-31", checkpoint: "release 3" });
    expect(itemAt(labelFirst.records, labelFirst.item, now).archived).toBe(false);
    const declared = [
      ...labelFirst.records,
      checkpointRec({ label: "release 3", at: CLOSED_AT + DAY }),
    ];
    expect(itemAt(declared, labelFirst.item, now).archived).toBe(true);
  });
});

describe("leaving and coming back", () => {
  test("a reopen of an archived item brings it back in a new round", () => {
    const c = closed();
    const later = CLOSED_AT + 10 * DAY;
    const reopened = [...c.records, reopenRec({ item: c.item, closes: c.closeRef, at: later })];
    const it = itemAt(reopened, c.item, later + MINUTE);
    expect(it).toMatchObject({ archived: false, round: 2, state: "open" });
    expect(onBoard(reopened, c.item, later + MINUTE)).toBe(true);
  });

  test("an archive record keeps it archived", () => {
    const c = closed({ keep_until: "2029-01-01" });
    const records = [
      ...c.records,
      archiveRec({ item: c.item, round: 1, at: CLOSED_AT + DAY, reason: "checkpoint" }),
    ];
    const it = itemAt(records, c.item, CLOSED_AT + 2 * DAY);
    expect(it.archived).toBe(true);
    expect(it.archivedAt).toBe(CLOSED_AT + DAY);
  });

  test("a second device's archive of the same round changes nothing visible", () => {
    const c = closed();
    const now = CLOSED_AT + 9 * DAY;
    const first = [...c.records, archiveRec({ item: c.item, at: CLOSED_AT + 8 * DAY })];
    const both = [
      ...first,
      archiveRec({ item: c.item, at: CLOSED_AT + 8 * DAY + MINUTE, device: "dev-b" }),
    ];
    const once = foldPulse(first, { now });
    const twice = foldPulse(both, { now });
    // Only the item's newest applied record moves (its `updatedAt`) and
    // its list of recent changes gains the archive record's entry (design
    // D15), and with it the newest of its changes that is no placement
    // (change pulse-causal-scope); the board, the archive and every field
    // a reader shows stay as they were.
    const shown = (f: typeof once) => {
      const {
        updatedAt: _at,
        updatedDevice: _device,
        diff: _diff,
        firstSight: _first,
        ...rest
      } = f.items.get(c.item)!;
      return rest;
    };
    expect(shown(twice)).toEqual(shown(once));
    expect([...twice.groups.entries()]).toEqual([...once.groups.entries()]);
    // It left the board when its retention passed, before either record.
    expect(twice.items.get(c.item)).toMatchObject({
      archived: true,
      archiveRecorded: true,
      archivedAt: CLOSED_AT + 7 * DAY,
    });
    expect(twice.rejected).toEqual([]);
    expect(twice.dueArchives).toEqual([]);
    expect(onBoard(both, c.item, now)).toBe(false);
  });

  test("the fold lists the archive records a write owes, and none once written", () => {
    const c = closed();
    const now = CLOSED_AT + 8 * DAY;
    expect(foldPulse(c.records, { now }).dueArchives).toEqual([
      { item: c.item, round: 1, reason: "retention", closes: c.closeRef },
    ]);
    const written = [...c.records, archiveRec({ item: c.item, round: 1, at: now - MINUTE })];
    expect(foldPulse(written, { now }).dueArchives).toEqual([]);
    const label = closed({ checkpoint: "r" });
    const declared = [...label.records, checkpointRec({ label: "r", at: CLOSED_AT + MINUTE })];
    expect(foldPulse(declared, { now }).dueArchives).toEqual([
      { item: label.item, round: 1, reason: "checkpoint", closes: label.closeRef },
    ]);
  });

  test("the next time-driven change is the earliest future retention end or stale time", () => {
    const c = closed();
    const f = foldPulse(c.records, { now: CLOSED_AT + DAY });
    expect(f.nextChangeAt).toBe(CLOSED_AT + 7 * DAY);
    const open = claimAndItem({ at: at(0) });
    expect(foldPulse(open.records, { now: at(1) }).nextChangeAt).toBe(at(0) + 3 * DAY);
  });
});

describe("an archive record and the owner's answer", () => {
  // Device A folds round 1 as closed and past its retention and archives
  // it; the owner answered round 1 on device B, offline, after the close.
  // An archive counts only while its round is closed at the end of the fold
  // and was recorded after the round's last close: the owner's answer is
  // never taken off the board by it.
  const ARCHIVED_AT = CLOSED_AT + 8 * DAY;
  const NOW = ARCHIVED_AT + DAY;

  test("an answer before the archive in fold order: the archive is rejected, the item answered on the board", () => {
    const c = closed();
    const archive = archiveRec({ item: c.item, round: 1, at: ARCHIVED_AT, device: "dev-a" });
    const records = [
      ...c.records,
      answerRec({ item: c.item, text: "use B", at: CLOSED_AT + MINUTE, device: "dev-b" }),
      archive,
    ];
    const f = foldPulse(records, { now: NOW });
    expect(f.items.get(c.item)).toMatchObject({ state: "answered", archived: false });
    expect(f.rejected.map((r) => r.id)).toEqual([archive.id]);
    expect(onBoard(records, c.item, NOW)).toBe(true);
  });

  test("an answer after the archive in fold order: the item is answered on the board", () => {
    const c = closed();
    const records = [
      ...c.records,
      archiveRec({ item: c.item, round: 1, at: ARCHIVED_AT, device: "dev-a" }),
      answerRec({ item: c.item, text: "use B", at: ARCHIVED_AT + MINUTE, device: "dev-b" }),
    ];
    const it = itemAt(records, c.item, NOW);
    expect(it).toMatchObject({ state: "answered", archived: false, archiveRecorded: false });
    expect(it.staleAt).not.toBeNull();
    expect(onBoard(records, c.item, NOW)).toBe(true);
    expect(foldPulse(records, { now: NOW }).dueArchives).toEqual([]);
  });

  test("a close after the answer is kept for its own retention, and owes its own archive", () => {
    const c = closed();
    const again = ARCHIVED_AT + 2 * MINUTE;
    const againRef = ref(again);
    const answer = answerRec({
      item: c.item,
      text: "use B",
      at: ARCHIVED_AT + MINUTE,
      device: "dev-b",
    });
    const records = [
      ...c.records,
      archiveRec({ item: c.item, round: 1, at: ARCHIVED_AT, device: "dev-a" }),
      answer,
      closeRec({ item: c.item, ref: againRef, at: again, sees: answer.id }),
    ];
    expect(itemAt(records, c.item, NOW)).toMatchObject({ state: "done", archived: false });
    expect(onBoard(records, c.item, NOW)).toBe(true);
    const past = again + 7 * DAY + MINUTE;
    expect(itemAt(records, c.item, past)).toMatchObject({ archived: true, archiveRecorded: false });
    expect(foldPulse(records, { now: past }).dueArchives).toEqual([
      { item: c.item, round: 1, reason: "retention", closes: againRef },
    ]);
  });

  test("an archive naming a round that is not closed at its place is rejected", () => {
    const base = claimAndItem({ at: at(0) });
    const archive = archiveRec({ item: base.item, round: 1, at: at(5) });
    const f = foldPulse([...base.records, archive], { now: at(6) });
    expect(f.items.get(base.item)).toMatchObject({ state: "open", archived: false });
    expect(f.rejected.map((r) => r.id)).toEqual([archive.id]);
  });
});

describe("an archive record names the close it archives", () => {
  // Device A folds a round as closed with its retention passed and writes
  // an archive for that close; a later close of the same round, which A had
  // not seen, wins the round with its own retention. The archive counts
  // only when it names the close that wins at its place, or names none.
  const base = claimAndItem({ at: Date.UTC(2026, 10, 1, 10, 0, 0) });
  const C1_AT = Date.UTC(2026, 10, 1, 12, 0, 0);
  const ANSWER_AT = Date.UTC(2026, 10, 2, 1, 0, 0);
  const C2_AT = ANSWER_AT + 60 * MINUTE;
  const ARCHIVE_AT = C2_AT + 60 * MINUTE;
  const NOW = ARCHIVE_AT + 60 * MINUTE;
  const first = {
    ...base,
    c1: ref(C1_AT),
  };

  const informedClose = () => {
    const c = first;
    const answer = answerRec({
      item: c.item,
      text: "actually use option B",
      at: ANSWER_AT,
      device: "dev-b",
    });
    const c2 = ref(C2_AT);
    const records = [
      ...c.records,
      closeRec({ item: c.item, ref: c.c1, at: C1_AT, keep_until: "2026-11-01" }),
      answer,
      closeRec({
        item: c.item,
        ref: c2,
        at: C2_AT,
        answer: "switched to B",
        keep_until: "2026-12-01",
        sees: answer.id,
        device: "dev-c",
      }),
    ];
    return { records, c1: c.c1, c2 };
  };

  const withdrawn = () => {
    const c = first;
    const c2 = ref(C2_AT);
    const records = [
      ...c.records,
      closeRec({ item: c.item, ref: c.c1, at: C1_AT, keep_until: "2026-11-01" }),
      closeRec({
        item: c.item,
        ref: c2,
        at: C2_AT,
        state: "withdrawn",
        keep_until: "2026-12-01",
        authority: "human",
        device: "dev-b",
      }),
    ];
    return { records, c1: c.c1, c2 };
  };

  const checkpointed = () => {
    const c = first;
    const answer = answerRec({
      item: c.item,
      text: "ship it with release 2",
      at: ANSWER_AT,
      device: "dev-b",
    });
    const c2 = ref(C2_AT);
    const records = [
      ...c.records,
      closeRec({ item: c.item, ref: c.c1, at: C1_AT, checkpoint: "release 1" }),
      answer,
      closeRec({
        item: c.item,
        ref: c2,
        at: C2_AT,
        checkpoint: "release 2",
        sees: answer.id,
        device: "dev-c",
      }),
      checkpointRec({ label: "release 1", at: C2_AT + 30 * MINUTE }),
    ];
    return { records, c1: c.c1, c2 };
  };

  test("an informed agent close wins over an archive of the earlier close", () => {
    const { records, c1, c2 } = informedClose();
    const withArchive = [
      ...records,
      archiveRec({ item: base.item, round: 1, at: ARCHIVE_AT, closes: c1 }),
    ];
    const f = foldPulse(withArchive, { now: NOW });
    expect(f.items.get(base.item)).toMatchObject({
      archived: false,
      archiveRecorded: false,
      state: "done",
      close: { ref: c2 },
    });
    expect(onBoard(withArchive, base.item, NOW)).toBe(true);
    expect(f.rejected.map((r) => r.reason)).toEqual([
      `archives the close ${c1}, not the winning close of round 1`,
    ]);
  });

  test("a human withdrawal wins over an archive of the earlier close", () => {
    const { records, c1, c2 } = withdrawn();
    const withArchive = [
      ...records,
      archiveRec({ item: base.item, round: 1, at: ARCHIVE_AT, closes: c1 }),
    ];
    const f = foldPulse(withArchive, { now: NOW });
    expect(f.items.get(base.item)).toMatchObject({
      archived: false,
      state: "withdrawn",
      close: { ref: c2 },
    });
    expect(onBoard(withArchive, base.item, NOW)).toBe(true);
    expect(f.rejected).toHaveLength(1);
    expect(itemAt(withArchive, base.item, Date.UTC(2026, 11, 2))).toMatchObject({ archived: true });
  });

  test("a checkpoint archive of the earlier close loses to a later checkpoint close", () => {
    const { records, c1, c2 } = checkpointed();
    const withArchive = [
      ...records,
      archiveRec({ item: base.item, round: 1, at: ARCHIVE_AT, closes: c1, reason: "checkpoint" }),
    ];
    const f = foldPulse(withArchive, { now: NOW });
    expect(f.items.get(base.item)).toMatchObject({
      archived: false,
      archiveRecorded: false,
      close: { ref: c2 },
    });
    expect(onBoard(withArchive, base.item, NOW)).toBe(true);
    expect(f.rejected).toHaveLength(1);
    const declared = [
      ...withArchive,
      checkpointRec({ label: "release 2", at: ARCHIVE_AT + MINUTE }),
    ];
    expect(foldPulse(declared, { now: NOW }).dueArchives).toEqual([
      { item: base.item, round: 1, reason: "checkpoint", closes: c2 },
    ]);
  });

  test("an archive naming the winning close archives", () => {
    const { records, c2 } = informedClose();
    const withArchive = [
      ...records,
      archiveRec({ item: base.item, round: 1, at: ARCHIVE_AT, closes: c2 }),
    ];
    const f = foldPulse(withArchive, { now: NOW });
    expect(f.items.get(base.item)).toMatchObject({
      archived: true,
      archiveRecorded: true,
      archivedAt: ARCHIVE_AT,
      archivedDevice: "dev-a",
    });
    expect(onBoard(withArchive, base.item, NOW)).toBe(false);
    expect(f.rejected).toEqual([]);
  });

  test("an archive without closes behaves as before", () => {
    const { records } = informedClose();
    const absent = [...records, archiveRec({ item: base.item, round: 1, at: ARCHIVE_AT })];
    const explicit = [
      ...records,
      archiveRec({ item: base.item, round: 1, at: ARCHIVE_AT, closes: null }),
    ];
    for (const recs of [absent, explicit]) {
      const f = foldPulse(recs, { now: NOW });
      expect(f.items.get(base.item)).toMatchObject({ archived: true, archiveRecorded: true });
      expect(f.rejected).toEqual([]);
    }
  });
});
