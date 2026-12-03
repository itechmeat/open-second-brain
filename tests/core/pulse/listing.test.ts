/**
 * The listing layer of the board (change pulse-notices, design D6; spec
 * `pulse-board` "Open notices are listed after the asks and the answered
 * items", "News is counted apart from what waits for the owner", "No
 * listing shows a deadline for a notice", "A notice is never stale"): the
 * sections of a group's items over any stored order, the tally of a
 * snapshot, and the marks a listing shows, also over a snapshot an
 * earlier release built.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  comparePulseListed,
  pulseLiveItems,
  pulseSections,
  pulseShownDeadline,
  pulseShownStale,
  pulseTally,
  type PulseListedItem,
} from "../../../src/core/pulse/listing.ts";
import { pulseSnapshotPath } from "../../../src/core/pulse/snapshot.ts";
import type { PulseSnapshot, SnapshotItem } from "../../../src/core/pulse/types.ts";
import { boardStore, snapshotOfRecords, type BoardStore } from "./fixtures/board-store.ts";
import {
  answerRec,
  at,
  claimAndItem,
  closeRec,
  DAY,
  itemRec,
  projectRec,
  raiseRec,
  ref,
  transitionRec,
} from "./fixtures/records.ts";
import { shuffled, seededRandom } from "../store/fixtures/fold-records.ts";
import { readPulseSnapshot230 } from "./fixtures/snapshot-230-reader.ts";

const boards: BoardStore[] = [];
afterEach(() => {
  for (const b of boards.splice(0)) b.cleanup();
});

/** A listed item of a hand-built group. */
const listed = (
  number: string,
  kind: PulseListedItem["kind"],
  state: PulseListedItem["state"] = "open",
  closedAt: string | null = null,
): PulseListedItem => ({ id: `id-${number}`, number, kind, state, closed_at: closedAt });

const numbers = (items: ReadonlyArray<PulseListedItem>): string[] => items.map((i) => i.number);

describe("pulseSections", () => {
  /** The project of the spec's scenario: three notices, a question, an action and an answered approval. */
  const project = [
    listed("osb1", "notice"),
    listed("osb2", "notice"),
    listed("osb3", "question"),
    listed("osb4", "action"),
    listed("osb5", "notice"),
    listed("osb6", "approval", "answered"),
  ];

  test("asks in number order, answered items, then open notices from the newest to the oldest", () => {
    const sections = pulseSections(project);
    expect(numbers(sections.asks)).toEqual(["osb3", "osb4"]);
    expect(numbers(sections.answered)).toEqual(["osb6"]);
    expect(numbers(sections.news)).toEqual(["osb5", "osb2", "osb1"]);
    expect(sections.closed).toEqual([]);
    expect(numbers(pulseLiveItems(project))).toEqual([
      "osb3",
      "osb4",
      "osb6",
      "osb5",
      "osb2",
      "osb1",
    ]);
  });

  test("the stored order does not matter", () => {
    const rng = seededRandom(11);
    for (let i = 0; i < 20; i += 1) {
      expect(numbers(pulseLiveItems(shuffled(rng, project)))).toEqual([
        "osb3",
        "osb4",
        "osb6",
        "osb5",
        "osb2",
        "osb1",
      ]);
    }
  });

  test("numbers compare by value, 2.2.0 numbers before tokens, and a shared number by id", () => {
    const mixed = [
      listed("osb10", "question"),
      listed("osb9", "question"),
      listed("2.1", "question"),
      listed("12", "question"),
      listed("3", "question"),
    ];
    expect(numbers(pulseSections(mixed).asks)).toEqual(["3", "12", "2.1", "osb9", "osb10"]);
    const notices = mixed.map((item) => ({ ...item, kind: "notice" as const }));
    expect(numbers(pulseSections(notices).news)).toEqual(["osb10", "osb9", "2.1", "12", "3"]);
    const a = { ...listed("osb4", "question"), id: "a" };
    const b = { ...listed("osb4", "question"), id: "b" };
    expect(comparePulseListed(a, b)).toBeLessThan(0);
    expect(comparePulseListed(b, a)).toBeGreaterThan(0);
    expect(comparePulseListed(a, a)).toBe(0);
  });

  test("an answered notice stands with the answered items, and closed items the most recently closed first", () => {
    const sections = pulseSections([
      listed("osb1", "notice", "answered"),
      listed("osb2", "question", "answered"),
      listed("osb3", "notice", "done", "2026-12-01T10:00:00.000Z"),
      listed("osb4", "question", "withdrawn", "2026-12-02T10:00:00.000Z"),
      listed("osb5", "notice", "done", "2026-12-01T10:00:00.000Z"),
      listed("osb6", "notice"),
    ]);
    expect(numbers(sections.answered)).toEqual(["osb1", "osb2"]);
    expect(numbers(sections.news)).toEqual(["osb6"]);
    expect(numbers(sections.closed)).toEqual(["osb4", "osb3", "osb5"]);
    expect(sections.asks).toEqual([]);
  });

  test("fifteen notices raised before two questions never come before them", () => {
    const burst = [
      ...Array.from({ length: 15 }, (_, i) => listed(`osb${i + 1}`, "notice")),
      listed("osb16", "question"),
      listed("osb17", "question"),
    ];
    const live = numbers(pulseLiveItems(burst));
    expect(live.slice(0, 2)).toEqual(["osb16", "osb17"]);
    expect(live.slice(2, 4)).toEqual(["osb15", "osb14"]);
    expect(live).toHaveLength(17);
  });

  test("open notices are ordered by newest change (updated_at), while asks keep number order", () => {
    const withTime = (
      number: string,
      kind: PulseListedItem["kind"],
      updated_at: string,
    ): PulseListedItem => ({ ...listed(number, kind), updated_at });
    const mixed = [
      withTime("osb1", "notice", "2026-12-02T12:00:00.000Z"),
      withTime("osb2", "question", "2026-12-02T09:00:00.000Z"),
      withTime("osb3", "notice", "2026-12-02T10:00:00.000Z"),
      withTime("osb4", "question", "2026-12-02T13:00:00.000Z"),
      withTime("osb5", "notice", "2026-12-02T10:00:00.000Z"),
    ];
    const sections = pulseSections(mixed);
    expect(numbers(sections.asks)).toEqual(["osb2", "osb4"]);
    expect(numbers(sections.news)).toEqual(["osb1", "osb5", "osb3"]);
    expect(numbers(pulseLiveItems(mixed))).toEqual(["osb2", "osb4", "osb1", "osb5", "osb3"]);
  });
});

/** Two open questions, an answered approval, three open notices and a closed item of one project. */
function scenarioRecords() {
  const projectId = ref(at(0));
  const ids = Array.from({ length: 7 }, (_, i) => ref(at(i + 1)));
  const raise = (i: number, kind: string, extra: Record<string, unknown> = {}) =>
    raiseRec({ at: at(i + 1), item: ids[i]!, project_id: projectId, n: i + 1, kind, ...extra });
  return {
    ids,
    records: [
      projectRec({ at: at(0), key: "alpha", id: projectId, letters: "al" }),
      raise(0, "notice"),
      raise(1, "notice"),
      raise(2, "question"),
      raise(3, "action", { waiting: "continuing", meanwhile: "going on" }),
      raise(4, "notice"),
      raise(5, "approval"),
      raise(6, "question"),
      transitionRec({
        at: at(10),
        item: ids[5]!,
        op: "answered",
        answer: "yes",
        authority: "human",
      }),
      transitionRec({
        at: at(11),
        item: ids[6]!,
        op: "closed",
        ref: ref(at(11)),
        authority: "human",
      }),
    ],
  };
}

describe("a snapshot of this release", () => {
  test("its items are stored in the order every listing shows", () => {
    const snapshot = snapshotOfRecords(scenarioRecords().records, at(60));
    const stored = snapshot.groups[0]!.items;
    expect(stored.map((i) => i.number)).toEqual(["al3", "al4", "al6", "al5", "al2", "al1", "al7"]);
    const sections = pulseSections(stored);
    expect([...sections.asks, ...sections.answered, ...sections.news, ...sections.closed]).toEqual([
      ...stored,
    ]);
  });

  test("the tally counts news apart from what waits for the owner; the snapshot's own counts keep their fields", () => {
    const snapshot = snapshotOfRecords(scenarioRecords().records, at(60));
    expect(pulseTally(snapshot)).toEqual({ waiting: 2, news: 3, blocking: 2, closed: 1 });
    // `open` still counts every open item, notices included.
    expect(snapshot.counts).toEqual({
      groups: 1,
      open: 5,
      answered: 1,
      blocked: 2,
      stale: 0,
      closed: 1,
    });
  });

  test("a notice the owner answered leaves the news and is listed with the answered items", () => {
    const { ids, records } = scenarioRecords();
    const snapshot = snapshotOfRecords(
      [
        ...records,
        transitionRec({
          at: at(20),
          item: ids[1]!,
          op: "answered",
          answer: "noted",
          authority: "human",
        }),
      ],
      at(60),
    );
    expect(pulseTally(snapshot)).toMatchObject({ waiting: 2, news: 2 });
    const sections = pulseSections(snapshot.groups[0]!.items);
    expect(sections.answered.map((i) => i.number)).toEqual(["al2", "al6"]);
    expect(sections.news.map((i) => i.number)).toEqual(["al5", "al1"]);
  });

  test("the tally sums every group", () => {
    const first = claimAndItem({ at: at(0), project: "alpha", kind: "notice" });
    const second = itemRec({
      ref: ref(at(2)),
      claim: first.claim,
      n: 2,
      at: at(2),
      project: "beta",
    });
    const snapshot = snapshotOfRecords([...first.records, second], at(60));
    expect(pulseTally(snapshot)).toEqual({ waiting: 1, news: 1, blocking: 1, closed: 0 });
  });
});

describe("the marks a listing shows", () => {
  test("the shown stale mark of a notice is false whatever the item holds", () => {
    expect(pulseShownStale({ kind: "notice", stale: true })).toBe(false);
    expect(pulseShownStale({ kind: "notice", stale: false })).toBe(false);
    for (const kind of ["question", "approval", "action"] as const) {
      expect(pulseShownStale({ kind, stale: true })).toBe(true);
      expect(pulseShownStale({ kind, stale: false })).toBe(false);
    }
  });

  test("the shown deadline of a notice is none whatever the item holds", () => {
    expect(pulseShownDeadline({ kind: "notice", deadline: "2026-12-20" })).toBeNull();
    expect(pulseShownDeadline({ kind: "question", deadline: "2026-12-20" })).toBe("2026-12-20");
    expect(pulseShownDeadline({ kind: "action", deadline: null })).toBeNull();
  });
});

describe("a snapshot an earlier release built", () => {
  /**
   * The snapshot 2.3.1 wrote for a silent agent's board: open items of
   * every kind in one number order, then the answered item, and the stale
   * mark on every item of the agent, notices included.
   */
  function earlierSnapshot(board: BoardStore): PulseSnapshot {
    const c = claimAndItem({ at: at(0), kind: "notice" });
    const second = ref(at(1));
    const third = ref(at(2));
    const fourth = ref(at(3));
    board.put([
      ...c.records,
      itemRec({ ref: second, claim: c.claim, n: 2, at: at(1) }),
      itemRec({ ref: third, claim: c.claim, n: 3, at: at(2), kind: "notice" }),
      itemRec({ ref: fourth, claim: c.claim, n: 4, at: at(3) }),
      answerRec({ item: fourth, text: "yes", at: at(4) }),
      closeRec({ item: third, ref: ref(at(5)), at: at(5), authority: "human" }),
    ]);
    const built = board.refresh(at(0) + 4 * DAY).snapshot;
    const group = built.groups[0]!;
    const byNumber = (n: string): SnapshotItem => group.items.find((i) => i.number === n)!;
    // As 2.3.1 stored it: open items in one number order, the answered one, the closed one.
    const items = [
      { ...byNumber("1"), stale: true },
      { ...byNumber("2"), stale: true },
      { ...byNumber("4"), stale: true },
      byNumber("3"),
    ];
    return {
      ...built,
      counts: { ...built.counts, stale: 3 },
      groups: [{ ...group, items }],
    };
  }

  test("is a snapshot 2.3.1 reads, listed in the new order and without a notice's stale mark, with no rebuild", () => {
    const board = boardStore("osb-pulse-listing-earlier-");
    boards.push(board);
    const earlier = earlierSnapshot(board);
    const path = pulseSnapshotPath(board.handle);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(earlier));
    // The file is one the reader of the earlier release takes whole.
    const onDisk = readPulseSnapshot230(board.handle);
    expect(onDisk).not.toBeNull();
    const stored = onDisk!.groups[0]!.items;
    expect(stored.map((i) => [i.number, i.kind, i.stale])).toEqual([
      ["1", "notice", true],
      ["2", "question", true],
      ["4", "question", true],
      ["3", "notice", false],
    ]);
    const sections = pulseSections(stored);
    expect(sections.asks.map((i) => i.number)).toEqual(["2"]);
    expect(sections.answered.map((i) => i.number)).toEqual(["4"]);
    expect(sections.news.map((i) => i.number)).toEqual(["1"]);
    expect(sections.closed.map((i) => i.number)).toEqual(["3"]);
    expect(pulseLiveItems(stored).map((i) => [i.number, pulseShownStale(i)])).toEqual([
      ["2", true],
      ["4", true],
      ["1", false],
    ]);
    expect(pulseTally(onDisk!)).toEqual({ waiting: 1, news: 1, blocking: 2, closed: 1 });
  });
});
