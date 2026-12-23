/**
 * The 2.2.0 reading of item numbers and slots (design D5; spec
 * `pulse-board` "Items raised under 2.2.0 keep their numbers and every
 * former spelling resolves"): the numbers 2.2.0 issued are parsed, folded
 * and looked up as that release did; an updated machine issues none
 * (`tokens.test.ts`).
 */
import { describe, expect, test } from "bun:test";

import { foldPulse, type PulseFold } from "../../../src/core/pulse/fold.ts";
import { lookupPulseNumber, parsePulseNumber } from "../../../src/core/pulse/numbers.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { at, itemRec, numberRec, ref, slotRec } from "./fixtures/records.ts";

const fold = (records: StoreRecord[], now = at(600)): PulseFold => foldPulse(records, { now });

describe("parsePulseNumber", () => {
  test.each([
    ["1", { slot: 1, n: 1, device: null }],
    ["2.1", { slot: 2, n: 1, device: null }],
    ["123456789", { slot: 1, n: 123456789, device: null }],
    ["1@dev-b", { slot: 1, n: 1, device: "dev-b" }],
    ["2.1@a1", { slot: 2, n: 1, device: "a1" }],
  ])("accepts %s", (text, parsed) => {
    expect(parsePulseNumber(text)).toEqual({ ...parsed, number: text.split("@")[0]!, text });
  });

  test.each(["01", "0", "2.0", "1.2.3", "1234567890", "1@", "1@Dev", "1@-x", "", " 1", "1.", "a"])(
    "refuses %s",
    (text) => {
      expect(parsePulseNumber(text)).toBeNull();
    },
  );
});

/** Devices A and B both claimed slot 1 offline; A's claim is first in fold order. */
function collision() {
  const claimA = ref(at(0));
  const claimB = ref(at(1));
  const a1 = ref(at(2));
  const a2 = ref(at(3));
  const b1 = ref(at(4));
  const b2 = ref(at(5));
  const records = [
    slotRec({ ref: claimA, at: at(0), device: "dev-a" }),
    itemRec({ ref: a1, claim: claimA, n: 1, at: at(2), device: "dev-a" }),
    itemRec({ ref: a2, claim: claimA, n: 2, at: at(3), device: "dev-a" }),
    slotRec({ ref: claimB, at: at(1), device: "dev-b" }),
    itemRec({ ref: b1, claim: claimB, n: 1, at: at(4), device: "dev-b", project: "beta" }),
    itemRec({ ref: b2, claim: claimB, n: 2, at: at(5), device: "dev-b", project: "beta" }),
  ];
  return { claimA, claimB, a1, a2, b1, b2, records };
}

describe("displacement", () => {
  test("a claim lost to an earlier claim of the same slot displaces every item under it", () => {
    const c = collision();
    const f = fold(c.records);
    expect(f.items.get(c.a1)).toMatchObject({ number: "1", displaced: false });
    // Shown by the number it claimed, never with the device that issued it (design D7.4).
    expect(f.items.get(c.b1)).toMatchObject({ number: "1", displaced: true });
    expect(f.items.get(c.b2)).toMatchObject({ number: "2", displaced: true });
    expect(f.numbers.claims.get(c.claimB)?.won).toBe(false);
  });

  test("a duplicate number under one winning claim displaces the later numbering record", () => {
    const claim = ref(at(0));
    const first = ref(at(1));
    const again = ref(at(2));
    const f = fold([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: first, claim, n: 1, at: at(1) }),
      itemRec({ ref: again, claim, n: 1, at: at(2), summary: "restored" }),
    ]);
    expect(f.items.get(first)).toMatchObject({ number: "1", displaced: false });
    expect(f.items.get(again)).toMatchObject({ number: "1", displaced: true });
  });

  test("after renumbering the items show short numbers and are marked with the ones they lost", () => {
    const c = collision();
    const claim2 = ref(at(10));
    const f = fold([
      ...c.records,
      slotRec({ ref: claim2, at: at(10), slot: 2, replaces: c.claimB, device: "dev-b" }),
      numberRec({ item: c.b1, claim: claim2, n: 1, at: at(11), device: "dev-b" }),
      numberRec({ item: c.b2, claim: claim2, n: 2, at: at(12), device: "dev-b" }),
    ]);
    // A number an item lost is no former number of it: it is marked "was" for
    // the seven days after the record that settled it (design D2, D5).
    expect(f.items.get(c.b1)).toMatchObject({
      number: "2.1",
      displaced: false,
      formerNumbers: [],
      was: "1",
    });
    expect(f.items.get(c.b2)).toMatchObject({ number: "2.2", formerNumbers: [], was: "2" });
    const shown = [...f.items.values()].map((i) => i.number);
    expect(new Set(shown).size).toBe(shown.length);
  });
});

describe("lookup", () => {
  test("a plain number returns the holder, former holders and displaced items", () => {
    const c = collision();
    const before = lookupPulseNumber(fold(c.records), parsePulseNumber("1")!);
    expect(before).toEqual({ items: [c.a1, c.b1], holder: c.a1, ambiguous: false });
    const claim2 = ref(at(10));
    const after = fold([
      ...c.records,
      slotRec({ ref: claim2, at: at(10), slot: 2, replaces: c.claimB, device: "dev-b" }),
      numberRec({ item: c.b1, claim: claim2, n: 1, at: at(11), device: "dev-b" }),
    ]);
    expect(lookupPulseNumber(after, parsePulseNumber("1")!)).toEqual({
      items: [c.a1, c.b1],
      holder: c.a1,
      ambiguous: false,
    });
    expect(lookupPulseNumber(after, parsePulseNumber("2.1")!)).toEqual({
      items: [c.b1],
      holder: c.b1,
      ambiguous: false,
    });
  });

  test("a number held earlier by an item renumbered since lists it as a former holder", () => {
    const claim = ref(at(0));
    const item = ref(at(1));
    const f = fold([
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: item, claim, n: 1, at: at(1) }),
      numberRec({ item, claim, n: 7, at: at(2) }),
    ]);
    expect(f.items.get(item)).toMatchObject({ number: "7", formerNumbers: ["1"] });
    expect(lookupPulseNumber(f, parsePulseNumber("1")!)).toEqual({
      items: [item],
      holder: null,
      ambiguous: false,
    });
  });

  test("<number>@<device> names the displaced item before and after its renumbering", () => {
    const c = collision();
    const parsed = parsePulseNumber("1@dev-b")!;
    expect(lookupPulseNumber(fold(c.records), parsed)).toEqual({
      items: [c.b1],
      holder: c.b1,
      ambiguous: false,
    });
    const claim2 = ref(at(10));
    const after = fold([
      ...c.records,
      slotRec({ ref: claim2, at: at(10), slot: 2, replaces: c.claimB, device: "dev-b" }),
      numberRec({ item: c.b1, claim: claim2, n: 1, at: at(11), device: "dev-b" }),
    ]);
    expect(lookupPulseNumber(after, parsed)).toEqual({
      items: [c.b1],
      holder: c.b1,
      ambiguous: false,
    });
    expect(lookupPulseNumber(after, parsePulseNumber("1@dev-a")!).items).toEqual([]);
  });

  test("a displaced form naming two items is ambiguous", () => {
    const claim = ref(at(0));
    const ids = [ref(at(1)), ref(at(2)), ref(at(3))];
    const f = fold([
      slotRec({ ref: claim, at: at(0) }),
      ...ids.map((id, i) => itemRec({ ref: id, claim, n: 1, at: at(i + 1), summary: `copy ${i}` })),
    ]);
    expect(lookupPulseNumber(f, parsePulseNumber("1@dev-a")!)).toEqual({
      items: [ids[1]!, ids[2]!],
      holder: null,
      ambiguous: true,
    });
    expect(lookupPulseNumber(f, parsePulseNumber("1")!)).toEqual({
      items: [ids[0]!, ids[1]!, ids[2]!],
      holder: ids[0]!,
      ambiguous: false,
    });
  });

  test("a number nobody issued names nothing", () => {
    const c = collision();
    expect(lookupPulseNumber(fold(c.records), parsePulseNumber("9")!)).toEqual({
      items: [],
      holder: null,
      ambiguous: false,
    });
  });
});
