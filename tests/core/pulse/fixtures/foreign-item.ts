/**
 * Test helper: a slot claim and an item naming it, appended to a real
 * store on another device's handle exactly as stored records, with no
 * handler check in front: an offline device's item whose number the fold
 * displaces, or a record that never passed the write check.
 */
import {
  PULSE_ITEM_KIND,
  PULSE_NUMBER_KIND,
  PULSE_SLOT_KIND,
  PULSE_STREAM,
} from "../../../../src/core/pulse/constants.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";

/** The ids of the claim and the item {@link appendForeignItem} writes. */
export const FOREIGN_CLAIM = "01KB00000000000000000000C1";
export const FOREIGN_ITEM = "01KB00000000000000000000T1";

export interface ForeignItem {
  readonly project: string;
  readonly summary: string;
  readonly details?: string | null;
  readonly kind?: string;
  /** A deadline the 2.3.1 writer stored (change pulse-notices, C4). */
  readonly deadline?: string | null;
  readonly agent?: string;
  /** The ids of the claim and the item, {@link FOREIGN_CLAIM} and {@link FOREIGN_ITEM} by default. */
  readonly claim?: string;
  readonly item?: string;
}

/** The ids of a 2.2.0 item the holding device numbered first: {@link appendHeldItem}. */
export const HELD_CLAIM = "01KB00000000000000000000C0";
export const HELD_ITEM = "01KB00000000000000000000T0";

/**
 * Append slot 1's claim and item `1` under it, as a notice of `o.project`
 * by `agent-b`, on `handle`'s device. Returns the item's id.
 */
export function appendForeignItem(handle: StoreHandle, o: ForeignItem): string {
  const agent = o.agent ?? "agent-b";
  const claim = o.claim ?? FOREIGN_CLAIM;
  const item = o.item ?? FOREIGN_ITEM;
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: PULSE_SLOT_KIND,
    agent,
    body: { ref: claim, slot: 1, replaces: null, authority: "agent" },
  });
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: PULSE_ITEM_KIND,
    agent,
    body: {
      ref: item,
      claim,
      n: 1,
      project: o.project,
      kind: o.kind ?? "notice",
      summary: o.summary,
      details: o.details ?? null,
      waiting: null,
      meanwhile: null,
      deadline: o.deadline ?? null,
      key: null,
      session: null,
      authority: "agent",
    },
  });
  return item;
}

/**
 * Append, on `handle`'s device, a 2.2.0 item `1` that holds its number: a
 * claim of slot 1 and its item, appended before {@link appendForeignItem}
 * on another device so that device's claim of slot 1 loses and its item
 * is displaced from `1`. Returns the item's id.
 */
export function appendHeldItem(handle: StoreHandle, o: ForeignItem): string {
  return appendForeignItem(handle, {
    agent: "agent-1",
    claim: HELD_CLAIM,
    item: HELD_ITEM,
    ...o,
  });
}

/** The id of the slot 2 claim {@link settleForeignItem} writes. */
export const FOREIGN_CLAIM_2 = "01KB00000000000000000000C2";

/**
 * Number the item {@link appendForeignItem} wrote again, on `handle`'s
 * device, under a claim of slot 2 that replaces its lost claim, as 2.2.0
 * renumbers a displaced item of its own device: the item holds `2.1`, and
 * the number 1 it lost names it beside its holder for the seven days after
 * this record (design D2, D5).
 */
export function settleForeignItem(handle: StoreHandle): void {
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: PULSE_SLOT_KIND,
    agent: "agent-b",
    body: { ref: FOREIGN_CLAIM_2, slot: 2, replaces: FOREIGN_CLAIM, authority: "agent" },
  });
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: PULSE_NUMBER_KIND,
    agent: "agent-b",
    body: { item: FOREIGN_ITEM, claim: FOREIGN_CLAIM_2, n: 1, authority: "agent" },
  });
}
