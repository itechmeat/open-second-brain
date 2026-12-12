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

import { compareRecords, type StoreRecord } from "../store/envelope.ts";

/** Events stream: one target hidden from the readers, or released. */
export const CONTENT_QUARANTINE_KIND = "content-quarantine";
/** Events stream: the owner's undo of a repair on one target. */
export const REPAIR_UNDO_KIND = "repair-undo";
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

/** The authority of a record the product's own code wrote (a repair). */
export const PRODUCT_AUTHORITY = "product";

/** The agent name repair records are written under. */
export const REPAIR_AGENT = "open-second-brain-repair";

/** The authorities a repair-aware fold reads, strongest first. */
const REPAIR_AUTHORITIES = ["human", "agent", "model", PRODUCT_AUTHORITY] as const;
export type RepairAuthority = (typeof REPAIR_AUTHORITIES)[number];

export function isRepairAuthority(value: unknown): value is RepairAuthority {
  return typeof value === "string" && (REPAIR_AUTHORITIES as ReadonlyArray<string>).includes(value);
}

/** Rank of an authority in a repair-aware fold: higher beats lower. */
export function repairAuthorityRank(authority: RepairAuthority): number {
  return REPAIR_AUTHORITIES.length - REPAIR_AUTHORITIES.indexOf(authority);
}

/** The provenance block of a repair record. */
export interface RepairProvenance {
  readonly rule: string;
  readonly version: string;
  readonly run: string;
  readonly key: string;
}

/** The key of a repair of `target` by `rule`: the same on every machine. */
export function repairKey(rule: string, target: string): string {
  return createHash("sha256").update(`${rule}\u0000${target}`).digest("hex");
}

/** The repair provenance `record` carries, or `null`. */
export function repairOf(record: StoreRecord): RepairProvenance | null {
  const raw = record.body["repair"];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const rule = r["rule"];
  const version = r["version"];
  const run = r["run"];
  const key = r["key"];
  if (
    typeof rule !== "string" ||
    typeof version !== "string" ||
    typeof run !== "string" ||
    typeof key !== "string"
  ) {
    return null;
  }
  return { rule, version, run, key };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** What the owner's undos say. */
export interface RepairUndos {
  /** Ids of repair records read as never written. */
  readonly voided: ReadonlySet<string>;
  /** `<rule>\u0000<target>` pairs the owner exempted. */
  readonly exempt: ReadonlySet<string>;
}

/** The undos among `records`: only human records count. */
export function foldRepairUndos(records: Iterable<StoreRecord>): RepairUndos {
  const voided = new Set<string>();
  const exempt = new Set<string>();
  for (const record of records) {
    if (record.kind !== REPAIR_UNDO_KIND || record.body["authority"] !== "human") continue;
    const rule = text(record.body["rule"]);
    const target = text(record.body["target"]);
    if (rule === null || target === null) continue;
    exempt.add(`${rule}\u0000${target}`);
    const voids = record.body["voids"];
    if (Array.isArray(voids)) {
      for (const id of voids) if (typeof id === "string") voided.add(id);
    }
  }
  return { voided, exempt };
}

/** Whether the owner exempted `target` from `rule`. */
export function isExempt(undos: RepairUndos, rule: string, target: string): boolean {
  return undos.exempt.has(`${rule}\u0000${target}`);
}

/**
 * `records` without the repair records an undo voids. A record without
 * repair provenance is never voided, so an undo cannot take back what an
 * agent or the owner wrote.
 */
export function withoutVoidedRepairs(
  records: ReadonlyArray<StoreRecord>,
  undos: RepairUndos = foldRepairUndos(records),
): ReadonlyArray<StoreRecord> {
  if (undos.voided.size === 0) return records;
  return records.filter((r) => !(undos.voided.has(r.id) && repairOf(r) !== null));
}

/** The state of one quarantine target. */
export interface QuarantineState {
  readonly target: string;
  readonly quarantined: boolean;
  readonly reason: string;
  readonly authority: RepairAuthority;
  /** The deciding record. */
  readonly record: StoreRecord;
}

/**
 * The quarantine registers among `records`: authority first, then fold
 * order; voided repair records are left out.
 */
export function foldQuarantine(
  records: ReadonlyArray<StoreRecord>,
  undos: RepairUndos = foldRepairUndos(records),
): Map<string, QuarantineState> {
  const out = new Map<string, QuarantineState>();
  const ordered = withoutVoidedRepairs(
    records.filter((r) => r.kind === CONTENT_QUARANTINE_KIND),
    undos,
  ).toSorted(compareRecords);
  for (const record of ordered) {
    const authority = record.body["authority"];
    const target = text(record.body["target"]);
    const flag = record.body["quarantined"];
    if (!isRepairAuthority(authority) || target === null || typeof flag !== "boolean") continue;
    const current = out.get(target);
    if (
      current !== undefined &&
      repairAuthorityRank(authority) < repairAuthorityRank(current.authority)
    ) {
      continue;
    }
    out.set(target, {
      target,
      quarantined: flag,
      reason: text(record.body["reason"]) ?? "",
      authority,
      record,
    });
  }
  return out;
}

/** The quarantined targets of `records`. */
export function quarantinedTargets(records: ReadonlyArray<StoreRecord>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [target, state] of foldQuarantine(records)) if (state.quarantined) out.add(target);
  return out;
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
