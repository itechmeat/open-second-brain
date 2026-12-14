/**
 * The record kinds of content repairs, their bodies and their folds.
 *
 *  - `content-quarantine` (`events`, in the partition of its target):
 *    `{ authority, target, quarantined, reason, repair? }`. Hides one
 *    target from the readers that honour it (the human view, the task
 *    board's projection) without deleting it. One register per target:
 *    the owner's record (human) wins over an agent's, which wins over the
 *    product's; within one authority the later clock wins. A record with
 *    `quarantined: false` releases the target.
 *  - `repair-undo` (`events`, in the partition of its target):
 *    `{ authority: "human", rule, target, voids: [<record id>...], run? }`.
 *    The owner's undo of a repair on one target: every record it names in
 *    `voids` is read as if it had never been written (only a record that
 *    carries repair provenance can be voided), and the target is exempt
 *    from the rule from then on, so a later run does not apply it again.
 *  - `store-requirement` (`settings`, `shared`): see `requirements.ts`.
 *  - `device-release` (`settings`, `shared`): see `requirements.ts`.
 *
 * Every record a repair appends carries `repair` provenance:
 * `{ rule, version, run, key }`. `key` is the sha256 of the rule id and
 * the target, so two machines that repair one target before they see each
 * other's record write records with one key, which every fold reads as
 * one repair. The record id is not derived from the key: the envelope
 * names the writing device, and one id under two envelopes is a doctor
 * finding (`store-record-id-conflict`).
 *
 * Older readers: a release that does not know a kind keeps the record and
 * leaves its body alone (FORMAT.md, "Record kinds"), so these kinds are
 * invisible to it. The authority `product` is not one of the format's
 * authorities, so a reader that knows a fold kind but not `product`
 * rejects such a record as malformed and applies nothing: a repair is
 * invisible to an older reader, never misread.
 */

import { createHash } from "node:crypto";

import type { StoreRecord } from "../store/envelope.ts";
import {
  CONTENT_QUARANTINE_KIND,
  PRODUCT_AUTHORITY,
  REPAIR_UNDO_KIND,
  foldQuarantine,
  foldRepairUndos,
  isRepairAuthority,
  quarantinedTargets,
  repairAuthorityRank,
  repairOf,
  withoutVoidedRepairs,
  type QuarantineState,
  type RepairAuthority,
  type RepairProvenance,
  type RepairUndos,
} from "../store/repair-records.ts";

export {
  CONTENT_QUARANTINE_KIND,
  PRODUCT_AUTHORITY,
  REPAIR_UNDO_KIND,
  foldQuarantine,
  foldRepairUndos,
  isRepairAuthority,
  quarantinedTargets,
  repairAuthorityRank,
  repairOf,
  withoutVoidedRepairs,
};
export type { QuarantineState, RepairAuthority, RepairProvenance, RepairUndos };

/** Settings stream: the minimum product version for writing a record kind. */
export const STORE_REQUIREMENT_KIND = "store-requirement";
/** Settings stream: the product version a device last ran. */
export const DEVICE_RELEASE_KIND = "device-release";

/** The record kinds of content repairs, in the order FORMAT.md lists them. */
export const REPAIR_RECORD_KINDS = Object.freeze([
  CONTENT_QUARANTINE_KIND,
  REPAIR_UNDO_KIND,
  STORE_REQUIREMENT_KIND,
  DEVICE_RELEASE_KIND,
] as const);

/** The agent name repair records are written under. */
export const REPAIR_AGENT = "open-second-brain-repair";

/** The key of a repair of `target` by `rule`: the same on every machine. */
export function repairKey(rule: string, target: string): string {
  return createHash("sha256").update(`${rule}\u0000${target}`).digest("hex");
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** Whether the owner exempted `target` from `rule`. */
export function isExempt(undos: RepairUndos, rule: string, target: string): boolean {
  return undos.exempt.has(`${rule}\u0000${target}`);
}

/** The quarantine target of a record (`record:<id>`). */
export function recordTarget(id: string): string {
  return `record:${id}`;
}

/** The quarantine target of a lane entry (`lane:<lane>/<entry>`). */
export function laneTarget(lane: string, entry: string): string {
  return `lane:${lane}/${entry}`;
}

/**
 * Whether `record` is hidden by `quarantined`: the record itself is a
 * target, it is a record of a lane entry that is, or a model derived it
 * from a record that is (`authority: "model"` and a `source` naming that
 * record: a topic item or a "looks answered" proposal a verdict copied
 * from it), so nothing a held record said reaches a page or a plan.
 */
export function hiddenByQuarantine(record: StoreRecord, quarantined: ReadonlySet<string>): boolean {
  if (quarantined.size === 0) return false;
  if (quarantined.has(recordTarget(record.id))) return true;
  const source = record.body["source"];
  if (
    record.body["authority"] === "model" &&
    typeof source === "string" &&
    quarantined.has(recordTarget(source))
  ) {
    return true;
  }
  if (record.kind === "lane-entry" || record.kind === "lane-entry-remove") {
    const lane = text(record.body["lane"]);
    const entry = text(record.body["entry"]);
    if (lane !== null && entry !== null && quarantined.has(laneTarget(lane, entry))) return true;
  }
  return false;
}

/** `records` without what the quarantine among them hides. */
export function withoutQuarantined(records: ReadonlyArray<StoreRecord>): StoreRecord[] {
  const quarantined = quarantinedTargets(records);
  return quarantined.size === 0
    ? [...records]
    : records.filter((r) => !hiddenByQuarantine(r, quarantined));
}
