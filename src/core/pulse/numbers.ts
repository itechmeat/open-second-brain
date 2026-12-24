/**
 * The item numbers 2.2.0 issued (design D5; spec `pulse-board` "Items
 * raised under 2.2.0 keep their numbers and every former spelling
 * resolves"), read as that release folded them. An updated machine
 * issues none: a raise is named by a token (`tokens.ts`), and no slot
 * claim or number record is written again (design D12).
 *
 * A number is formatted from a slot claim and `n`: slot 1 prints `n`, slot
 * `s >= 2` prints `s.n`. For each slot value the claim first in fold order
 * wins. A numbering (an item record or a `pulse-number`) holds its
 * number when its claim won and no earlier numbering holds that number;
 * otherwise it is displaced, and the item prints as `<number>@<device>`
 * (the number it lost and the device that issued it).
 */

import type { StoreRecord } from "../store-engine/index.ts";

/** One `pulse-slot` record, as the fold met it. */
export interface SlotClaim {
  readonly ref: string;
  readonly slot: number;
  readonly replaces: string | null;
  readonly device: string;
  readonly record: StoreRecord;
}

/** One numbering of an item: its item record or a `pulse-number`. */
export interface Numbering {
  readonly item: string;
  readonly claim: string;
  readonly n: number;
  /** The device that issued the number (the record's envelope device). */
  readonly device: string;
  readonly record: StoreRecord;
}

/** How an item is numbered now. */
export interface ShownNumber {
  /** The number as every surface prints it. */
  readonly number: string;
  readonly slot: number;
  readonly n: number;
  readonly displaced: boolean;
  /** The numbers of its earlier numberings, as they printed. */
  readonly former: ReadonlyArray<string>;
}

/** One numbering after the fold: the number it names and whether it holds it. */
interface NumberEntry {
  readonly item: string;
  readonly number: string;
  readonly device: string;
  readonly holds: boolean;
}

/** The numbering of every item. */
export interface NumberFold {
  /** Every claim by `ref`, with whether it won its slot. */
  readonly claims: ReadonlyMap<string, SlotClaim & { readonly won: boolean }>;
  /** The current number of each item, by item `ref`. */
  readonly shown: ReadonlyMap<string, ShownNumber>;
  /** Every numbering in fold order. */
  readonly entries: ReadonlyArray<NumberEntry>;
  /** The largest `n` numbered under each claim `ref`. */
  readonly maxN: ReadonlyMap<string, number>;
}

/** A number as a caller wrote it. */
export interface ParsedNumber {
  /** The whole text. */
  readonly text: string;
  /** The number without the device part. */
  readonly number: string;
  readonly slot: number;
  readonly n: number;
  /** The device of the displaced form, `null` for a plain number. */
  readonly device: string | null;
}

const NUMBER_RE = /^([1-9][0-9]{0,8})(?:\.([1-9][0-9]{0,8}))?(?:@([a-z0-9][a-z0-9-]{0,31}))?$/;

/** The printed form of `n` under `slot`. */
export function formatPulseNumber(slot: number, n: number): string {
  return slot === 1 ? String(n) : `${slot}.${n}`;
}

/** Parse a plain (`12`, `2.1`) or displaced (`1@dev-b`) number; `null` for any other text. */
export function parsePulseNumber(text: string): ParsedNumber | null {
  const match = NUMBER_RE.exec(text);
  if (match === null) return null;
  const twoParts = match[2] !== undefined;
  return {
    text,
    // As written: `1.5` is of the right form and names no item, since slot 1 prints plain numbers.
    number: twoParts ? `${match[1]}.${match[2]}` : match[1]!,
    slot: twoParts ? Number(match[1]) : 1,
    n: Number(twoParts ? match[2] : match[1]),
    device: match[3] ?? null,
  };
}

/**
 * Fold the claims and the numberings, both in fold order: the winning
 * claim of each slot, which numbering holds each number, and each item's
 * shown and former numbers.
 */
export function foldNumbers(
  claims: ReadonlyArray<SlotClaim>,
  numberings: ReadonlyArray<Numbering>,
): NumberFold {
  const bySlot = new Map<number, string>();
  const folded = new Map<string, SlotClaim & { readonly won: boolean }>();
  for (const claim of claims) {
    const won = !bySlot.has(claim.slot);
    if (won) bySlot.set(claim.slot, claim.ref);
    folded.set(claim.ref, { ...claim, won });
  }
  const held = new Set<string>();
  const entries: NumberEntry[] = [];
  const maxN = new Map<string, number>();
  const perItem = new Map<
    string,
    Array<NumberEntry & { readonly slot: number; readonly n: number }>
  >();
  for (const numbering of numberings) {
    const claim = folded.get(numbering.claim)!;
    const number = formatPulseNumber(claim.slot, numbering.n);
    const holds = claim.won && !held.has(number);
    if (holds) held.add(number);
    maxN.set(numbering.claim, Math.max(maxN.get(numbering.claim) ?? 0, numbering.n));
    const entry = { item: numbering.item, number, device: numbering.device, holds };
    entries.push(entry);
    const list = perItem.get(numbering.item) ?? [];
    list.push({ ...entry, slot: claim.slot, n: numbering.n });
    perItem.set(numbering.item, list);
  }
  const printed = (e: NumberEntry): string => (e.holds ? e.number : `${e.number}@${e.device}`);
  const shown = new Map<string, ShownNumber>();
  for (const [item, list] of perItem) {
    const current = list.at(-1)!;
    shown.set(item, {
      number: printed(current),
      slot: current.slot,
      n: current.n,
      displaced: !current.holds,
      former: list.slice(0, -1).map(printed),
    });
  }
  return { claims: folded, shown, entries, maxN };
}

/** What a number names. */
export interface NumberLookup {
  /**
   * Every item it names: for a plain number the holder, then every item
   * that held it before, then every item displaced from it; for a
   * displaced form every item that device numbered so and that lost it.
   */
  readonly items: ReadonlyArray<string>;
  /**
   * The one item a write addresses: the holder of a plain number, or the
   * item a displaced form names when it names exactly one; else `null`.
   */
  readonly holder: string | null;
  /** Whether a displaced form names more than one item. */
  readonly ambiguous: boolean;
}

/** The distinct items of `list`, in order. */
function uniqueItems(list: ReadonlyArray<NumberEntry>): string[] {
  return [...new Set(list.map((e) => e.item))];
}

/** Look a number up in the fold's numbering. */
export function lookupPulseNumber(
  fold: { readonly numbers: NumberFold },
  parsed: ParsedNumber,
): NumberLookup {
  const entries = fold.numbers.entries.filter((e) => e.number === parsed.number);
  if (parsed.device !== null) {
    const items = uniqueItems(entries.filter((e) => !e.holds && e.device === parsed.device));
    return { items, holder: items.length === 1 ? items[0]! : null, ambiguous: items.length > 1 };
  }
  const holding = entries.find((e) => e.holds);
  const holder =
    holding !== undefined && fold.numbers.shown.get(holding.item)?.number === parsed.number
      ? holding.item
      : null;
  const items = uniqueItems([
    ...entries.filter((e) => e.holds && e.item === holder),
    ...entries.filter((e) => e.holds && e.item !== holder),
    ...entries.filter((e) => !e.holds),
  ]);
  return { items, holder, ambiguous: false };
}
