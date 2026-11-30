/**
 * Item numbers and slots (design D3; spec `pulse-board` "Item numbers
 * are global and never reused", "Devices that numbered offline converge on
 * distinct numbers", "A displaced item stays addressable").
 */
import { describe, expect, test } from "bun:test";

import { foldPulse, type PulseFold } from "../../../src/core/pulse/fold.ts";
import {
  pulseAllocator,
  dueRenumbers,
  lookupPulseNumber,
  parsePulseNumber,
} from "../../../src/core/pulse/numbers.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { archiveRec, at, closeRec, itemRec, numberRec, ref, slotRec } from "./fixtures/records.ts";

const fold = (records: StoreRecord[], now = at(600)): PulseFold => foldPulse(records, { now });

/** A minting function that hands out fresh refs. */
const mint = (): (() => string) => {
  let i = 0;
  return () => ref(at(1000 + i++));
};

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

describe("allocation", () => {
  test("the first claim takes slot 1 and plain numbers, named by the items of its call", () => {
    const alloc = pulseAllocator(fold([]), "dev-a", mint());
    expect(alloc.claim).toMatchObject({ slot: 1, replaces: null });
    const first = alloc.take();
    const second = alloc.take();
    expect([first.number, second.number]).toEqual(["1", "2"]);
    expect(first.claim).toBe(alloc.claim!.ref);
    expect(second.claim).toBe(alloc.claim!.ref);
  });

  test("a device with a winning claim claims nothing and goes on numbering", () => {
    const claim = ref(at(0));
    const records = [
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: ref(at(1)), claim, n: 1, at: at(1) }),
    ];
    const alloc = pulseAllocator(fold(records), "dev-a", mint());
    expect(alloc.claim).toBeNull();
    expect(alloc.take()).toEqual({ claim, n: 2, number: "2" });
  });

  test("a second device claims max + 1", () => {
    const records = [
      slotRec({ ref: ref(at(0)), at: at(0) }),
      slotRec({ ref: ref(at(1)), at: at(1), slot: 4, device: "dev-c" }),
    ];
    const alloc = pulseAllocator(fold(records), "dev-b", mint());
    expect(alloc.claim).toMatchObject({ slot: 5, replaces: null });
    expect([alloc.take().number, alloc.take().number]).toEqual(["5.1", "5.2"]);
  });

  test("an archived number is never issued again", () => {
    const claim = ref(at(0));
    const third = ref(at(3));
    const close = ref(at(4));
    const records = [
      slotRec({ ref: claim, at: at(0) }),
      itemRec({ ref: ref(at(1)), claim, n: 1, at: at(1) }),
      itemRec({ ref: ref(at(2)), claim, n: 2, at: at(2) }),
      itemRec({ ref: third, claim, n: 3, at: at(3) }),
      closeRec({ item: third, ref: close, at: at(4) }),
      archiveRec({ item: third, at: at(5) }),
    ];
    const f = fold(records);
    expect(f.items.get(third)!.archived).toBe(true);
    expect(pulseAllocator(f, "dev-a", mint()).take().number).toBe("4");
  });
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
    expect(f.items.get(c.b1)).toMatchObject({ number: "1@dev-b", displaced: true });
    expect(f.items.get(c.b2)).toMatchObject({ number: "2@dev-b", displaced: true });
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
    expect(f.items.get(again)).toMatchObject({ number: "1@dev-a", displaced: true });
  });

  test("the displaced device's next allocation claims a new slot replacing its lost claim, and owes renumbers", () => {
    const c = collision();
    const f = fold(c.records);
    expect(dueRenumbers(f, "dev-a")).toEqual([]);
    expect(dueRenumbers(f, "dev-b")).toEqual([c.b1, c.b2]);
    const alloc = pulseAllocator(f, "dev-b", mint());
    expect(alloc.claim).toMatchObject({ slot: 2, replaces: c.claimB });
    expect([alloc.take().number, alloc.take().number]).toEqual(["2.1", "2.2"]);
  });

  test("after renumbering the items show short numbers and keep the old ones as former numbers", () => {
    const c = collision();
    const claim2 = ref(at(10));
    const f = fold([
      ...c.records,
      slotRec({ ref: claim2, at: at(10), slot: 2, replaces: c.claimB, device: "dev-b" }),
      numberRec({ item: c.b1, claim: claim2, n: 1, at: at(11), device: "dev-b" }),
      numberRec({ item: c.b2, claim: claim2, n: 2, at: at(12), device: "dev-b" }),
    ]);
    expect(f.items.get(c.b1)).toMatchObject({
      number: "2.1",
      displaced: false,
      formerNumbers: ["1@dev-b"],
    });
    expect(f.items.get(c.b2)).toMatchObject({ number: "2.2", formerNumbers: ["2@dev-b"] });
    expect(dueRenumbers(f, "dev-b")).toEqual([]);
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
