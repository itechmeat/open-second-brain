/**
 * Test helper: a slot claim and an item naming it, appended to a real
 * store on another device's handle exactly as stored records, with no
 * handler check in front: an offline device's item whose number the fold
 * displaces, or a record that never passed the write check.
 */
import {
  PULSE_ITEM_KIND,
  PULSE_SLOT_KIND,
  PULSE_STREAM,
} from "../../../../src/core/pulse/constants.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import type { StoreHandle } from "../../../../src/core/store/store-open.ts";

/** The ids of the claim and the item {@link appendForeignItem} writes. */
export const FOREIGN_CLAIM = "01KB00000000000000000000C1";
export const FOREIGN_ITEM = "01KB00000000000000000000T1";

export interface ForeignItem {
  readonly project: string;
  readonly summary: string;
  readonly details?: string | null;
  readonly kind?: string;
  readonly agent?: string;
}

/**
 * Append slot 1's claim and item `1` under it, as a notice of `o.project`
 * by `agent-b`, on `handle`'s device. Returns the item's id.
 */
export function appendForeignItem(handle: StoreHandle, o: ForeignItem): string {
  const agent = o.agent ?? "agent-b";
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: PULSE_SLOT_KIND,
    agent,
    body: { ref: FOREIGN_CLAIM, slot: 1, replaces: null, authority: "agent" },
  });
  appendRecord(handle, {
    partition: "shared",
    stream: PULSE_STREAM,
    kind: PULSE_ITEM_KIND,
    agent,
    body: {
      ref: FOREIGN_ITEM,
      claim: FOREIGN_CLAIM,
      n: 1,
      project: o.project,
      kind: o.kind ?? "notice",
      summary: o.summary,
      details: o.details ?? null,
      waiting: null,
      meanwhile: null,
      deadline: null,
      key: null,
      session: null,
      authority: "agent",
    },
  });
  return FOREIGN_ITEM;
}
