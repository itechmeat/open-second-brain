/**
 * The one resolver of item spellings (design D5.3; spec `pulse-board`
 * "Items raised under 2.2.0 keep their numbers and every former spelling
 * resolves"): a spelling and the folded board's index answer `unknown`,
 * `one` or `several`, over the whole board and before any caller's
 * project is looked at.
 *
 * The index is built from the fold with the 2.2.0 records alone (this
 * step issues no token); the token cases hand the resolver an index of
 * the shape a later step builds, so the resolver itself needs no change
 * when tokens join the board. Each item's metadata is stored once under
 * its id, and each spelling maps to the ids of the items it names.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_INDEX_SUMMARY } from "../../../src/core/pulse/constants.ts";
import { foldPulse } from "../../../src/core/pulse/fold.ts";
import {
  buildSpellingIndex,
  parseSpelling,
  resolveSpelling,
  type SpellingEntry,
  type SpellingIndex,
} from "../../../src/core/pulse/resolver.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { archiveRec, at, closeRec, itemRec, numberRec, ref, slotRec } from "./fixtures/records.ts";

const fold = (records: StoreRecord[]) => foldPulse(records, { now: at(600) });

const iso = (minutes: number): string => new Date(at(minutes)).toISOString();

/** dev-a's item 1 (alpha), and dev-b's item displaced from 1 (`1@dev-b`) by a lost claim. */
function displaced() {
  const claim = ref(at(0));
  const a = ref(at(1));
  const lost = ref(at(2));
  const b = ref(at(3));
  return {
    a,
    b,
    lost,
    records: [
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: a, claim, n: 1, at: at(1), summary: "Alpha holds one" }),
      slotRec({ ref: lost, at: at(2), device: "dev-b", agent: "agent-b" }),
      itemRec({
        ref: b,
        claim: lost,
        n: 1,
        at: at(3),
        device: "dev-b",
        agent: "agent-b",
        project: "beta",
        summary: "Beta lost one",
      }),
    ],
  };
}

/** An item renumbered by its own device from 1 to 2.1, so `1` is a former spelling it held. */
function renumbered() {
  const claim = ref(at(0));
  const item = ref(at(1));
  const claim2 = ref(at(10));
  return {
    item,
    records: [
      slotRec({ ref: claim, at: at(0), device: "dev-a" }),
      itemRec({ ref: item, claim, n: 1, at: at(1), summary: "Moved" }),
      slotRec({ ref: claim2, slot: 2, replaces: claim, at: at(10) }),
      numberRec({ item, claim: claim2, n: 1, at: at(11) }),
    ],
  };
}

describe("parseSpelling", () => {
  test("a 2.2.0 number, plain, slotted or displaced, and a token", () => {
    expect(parseSpelling("12")).toMatchObject({ form: "number", text: "12" });
    expect(parseSpelling("2.4")).toMatchObject({ form: "number", text: "2.4" });
    expect(parseSpelling("1@dev-b")).toMatchObject({ form: "number", text: "1@dev-b" });
    expect(parseSpelling("o2b4")).toEqual({ form: "token", text: "o2b4" });
    expect(parseSpelling("gf12")).toEqual({ form: "token", text: "gf12" });
    expect(parseSpelling("q3")).toEqual({ form: "token", text: "q3" });
  });

  test("letters may hold digits and end with a letter; a token splits at its last letter", () => {
    expect(parseSpelling("o2b12")).toEqual({ form: "token", text: "o2b12" });
    expect(parseSpelling("2ab4")).toEqual({ form: "token", text: "2ab4" });
    expect(parseSpelling("a2b9")).toEqual({ form: "token", text: "a2b9" });
    // A dotted 2.2.0 number holds no letter and stays a number.
    expect(parseSpelling("2.1")).toMatchObject({ form: "number", text: "2.1" });
    expect(parseSpelling("21")).toMatchObject({ form: "number", text: "21" });
  });

  test.each([
    "01",
    "0",
    "1.0",
    "1.2.3",
    "1@",
    "=12",
    "o2b012",
    "o2b",
    "o1",
    "o2b1234x",
    "",
    " 1",
    // Letters that end with a digit, letters alone, five letters.
    "o24",
    "2ab",
    "abcde1",
  ])("refuses %j", (text) => {
    expect(parseSpelling(text)).toBeNull();
  });
});

describe("the index built from the fold", () => {
  test("holds every spelling of every item, archived ones included, each item stored once under its shown token", () => {
    const claim = ref(at(0));
    const kept = ref(at(1));
    const archived = ref(at(2));
    const close = ref(at(3));
    const records = [
      slotRec({ ref: claim, slot: 2, at: at(0) }),
      itemRec({ ref: kept, claim, n: 3, at: at(1), summary: "Still here" }),
      itemRec({ ref: archived, claim, n: 4, at: at(2), summary: "Long gone" }),
      closeRec({ item: archived, ref: close, at: at(3) }),
      archiveRec({ item: archived, at: at(4), closes: close }),
    ];
    const index = buildSpellingIndex(fold(records));
    expect(index.spellings).toEqual({ "2.3": [kept], "2.4": [archived] });
    expect(index.items).toEqual({
      [kept]: { number: "2.3", project: "alpha", summary: "Still here", raised_at: iso(1) },
      [archived]: { number: "2.4", project: "alpha", summary: "Long gone", raised_at: iso(2) },
    });
  });

  test("a displaced item is indexed under its lost number and under the displaced form, never named by it", () => {
    const d = displaced();
    const index = buildSpellingIndex(fold(d.records));
    // Until a record gives it a number, the plain number names its holder alone (design D2, D5).
    expect(index.spellings).toEqual({ "1": [d.a], "1@dev-b": [d.b] });
    expect(index.items).toEqual({
      [d.a]: { number: "1", project: "alpha", summary: "Alpha holds one", raised_at: iso(1) },
      [d.b]: {
        number: "1",
        displaced: true,
        project: "beta",
        summary: "Beta lost one",
        raised_at: iso(3),
      },
    });
    expect(Object.values(index.items).some((e) => e.number.includes("@"))).toBe(false);
  });

  test("a renumbered item keeps the number it held beside its current one, its metadata stored once", () => {
    const r = renumbered();
    const index = buildSpellingIndex(fold(r.records));
    expect(index.spellings).toEqual({ "1": [r.item], "2.1": [r.item] });
    expect(index.items).toEqual({
      [r.item]: { number: "2.1", project: "alpha", summary: "Moved", raised_at: iso(1) },
    });
  });

  test("a displaced item renumbered by its device keeps its lost number and its displaced form", () => {
    const d = displaced();
    const claim2 = ref(at(10));
    const index = buildSpellingIndex(
      fold([
        ...d.records,
        slotRec({ ref: claim2, slot: 2, replaces: d.lost, at: at(10), device: "dev-b" }),
        numberRec({ item: d.b, claim: claim2, n: 1, at: at(11), device: "dev-b" }),
      ]),
    );
    expect(index.spellings).toEqual({ "1": [d.a, d.b], "1@dev-b": [d.b], "2.1": [d.b] });
    expect(index.items[d.b]).toEqual({
      number: "2.1",
      project: "beta",
      summary: "Beta lost one",
      raised_at: iso(3),
    });
    expect(Object.keys(index.items)).toHaveLength(2);
  });

  test("a summary is kept to 120 code points, cut with an ellipsis", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const index = buildSpellingIndex(
      fold([
        slotRec({ ref: claim, at: at(0) }),
        itemRec({ ref: item, claim, n: 1, at: at(1), summary: "\u{1F600}".repeat(400) }),
      ]),
    );
    expect(PULSE_INDEX_SUMMARY).toBe(120);
    expect([...index.items[item]!.summary].length).toBe(120);
    expect(index.items[item]!.summary.endsWith("…")).toBe(true);
  });
});

describe("resolveSpelling", () => {
  test("a spelling nothing is indexed under is unknown", () => {
    const d = displaced();
    const index = buildSpellingIndex(fold(d.records));
    expect(resolveSpelling("40", index)).toEqual({ kind: "unknown", items: [] });
    expect(resolveSpelling("o2b4", index)).toEqual({ kind: "unknown", items: [] });
  });

  test("a spelling of the wrong form is unknown", () => {
    const d = displaced();
    const index = buildSpellingIndex(fold(d.records));
    expect(resolveSpelling("01", index)).toEqual({ kind: "unknown", items: [] });
    expect(resolveSpelling("=1", index)).toEqual({ kind: "unknown", items: [] });
  });

  test("an archived item resolves by its 2.2.0 number", () => {
    const claim = ref(at(0));
    const archived = ref(at(1));
    const close = ref(at(2));
    const index = buildSpellingIndex(
      fold([
        slotRec({ ref: claim, slot: 2, at: at(0) }),
        itemRec({ ref: archived, claim, n: 4, at: at(1), summary: "Long gone" }),
        closeRec({ item: archived, ref: close, at: at(2) }),
        archiveRec({ item: archived, at: at(3), closes: close }),
      ]),
    );
    expect(resolveSpelling("2.4", index)).toEqual({
      kind: "one",
      items: [
        {
          item: archived,
          number: "2.4",
          project: "alpha",
          summary: "Long gone",
          raised_at: iso(1),
        },
      ],
    });
  });

  test("a 2.2.0 number one item holds and another lost names the holder alone until the other gets a number; the displaced form names the other", () => {
    const d = displaced();
    const index = buildSpellingIndex(fold(d.records));
    const found = resolveSpelling("1", index);
    expect(found.kind).toBe("one");
    // The displaced item carries the mark its candidate line shows.
    const lost = {
      item: d.b,
      number: "1",
      displaced: true as const,
      project: "beta",
      summary: "Beta lost one",
      raised_at: iso(3),
    };
    expect(found.items).toEqual([
      { item: d.a, number: "1", project: "alpha", summary: "Alpha holds one", raised_at: iso(1) },
    ]);
    expect(resolveSpelling("1@dev-b", index)).toEqual({ kind: "one", items: [lost] });
  });

  test("a former spelling resolves to its item, named by its current token", () => {
    const r = renumbered();
    const index = buildSpellingIndex(fold(r.records));
    expect(resolveSpelling("1", index)).toEqual({
      kind: "one",
      items: [
        { item: r.item, number: "2.1", project: "alpha", summary: "Moved", raised_at: iso(1) },
      ],
    });
    expect(resolveSpelling("2.1", index)).toEqual({
      kind: "one",
      items: [
        { item: r.item, number: "2.1", project: "alpha", summary: "Moved", raised_at: iso(1) },
      ],
    });
  });

  test("a token resolves from an index a later step builds, whatever its project", () => {
    const item = ref(at(1));
    const meta = { number: "o2b4", project: "beta", summary: "Pick B", raised_at: iso(1) };
    // The same item under a token and under the letters it held before a rename.
    const index: SpellingIndex = {
      items: { [item]: meta },
      spellings: { o2b4: [item], gf4: [item] },
    };
    const entry: SpellingEntry = { item, ...meta };
    expect(resolveSpelling("o2b4", index)).toEqual({ kind: "one", items: [entry] });
    expect(resolveSpelling("gf4", index)).toEqual({ kind: "one", items: [entry] });
  });

  test("two items under one token are several, each with its own token", () => {
    const a = ref(at(1));
    const b = ref(at(2));
    const index: SpellingIndex = {
      items: {
        [a]: { number: "o2b4", project: "alpha", summary: "Kept", raised_at: iso(1) },
        [b]: { number: "o2b5", project: "alpha", summary: "Renumbered", raised_at: iso(2) },
      },
      spellings: { o2b4: [a, b] },
    };
    const found = resolveSpelling("o2b4", index);
    expect(found.kind).toBe("several");
    expect(found.items.map((e) => e.number)).toEqual(["o2b4", "o2b5"]);
  });
});
