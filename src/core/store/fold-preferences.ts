/**
 * The preference fold (design D4, task 1.6): the state of every
 * preference computed from its records, in any delivery order.
 *
 * Input records (kinds from `constants.ts`, usually in the `events` stream):
 *
 *  - `preference-set` `{ authority, preference, fields: { <name>: <json> } }`:
 *    proposes a value for each named field. Every field is its own
 *    register, resolved by authority, then clock, so a human retire
 *    (`status: "retired"`) is not undone by a later agent edit while an
 *    agent may still refine a field no human has touched. A set also
 *    proposes that the preference exists.
 *  - `preference-remove` `{ authority, preference }`: a tombstone on the
 *    preference's existence, resolved by the same rule. The records and
 *    the last field values stay; the preference simply no longer exists.
 *  - `preference-evidence` `{ preference, result, artifact? }`: one
 *    application of the rule. The counters `applied_count`,
 *    `violated_count` and `outdated_count` are derived from these records
 *    and are never written back; a set that names a counter field is
 *    ignored for that field, and a set that names only counters is
 *    rejected (it would otherwise propose existence with no field). Evidence never changes a field or the
 *    existence, so a retired preference stays retired however much
 *    evidence later arrives; the evidence is kept in its history.
 *  - a state record: a `preference-set` with `state_only: true` that a
 *    write of a rule adds to `shared` beside the rule's whole record in
 *    `private` (`brain/rule-state-place.ts`). It carries the rule's state
 *    ({@link PREFERENCE_STATE_FIELDS}) at the write's authority and is
 *    written just before the record it comes from, so that record, later
 *    at the same authority, wins over it wherever both are read.
 *  - a state copy: a `preference-set` the content repair
 *    `rule-states-follow-rules` wrote (`authority: "product"`, repair
 *    provenance, `moved: { authority, agent, at, device }`, `agent` or
 *    `model`) that carries a rule's state from `private` to `shared`,
 *    where the pages read. It ranks as the authority of the record it
 *    copies and stands in the fold at that record's place (`moved.at`,
 *    then `moved.device`), just before it: where the original is read
 *    too, the original wins; where it is not, the copy wins exactly where
 *    the original would, and a record that beat the original beats the
 *    copy. A release that does not know it rejects the product authority
 *    as malformed and applies nothing.
 *
 * A state record and a state copy carry no content: only their state
 * fields are read, and neither proposes that the preference exists, so
 * neither creates a rule, brings back a removed one or keeps one alive
 * without its words.
 *
 * A repair record the owner's undo voids (`repairs/records.ts`) is read
 * as never written, when the undo is among the records folded.
 *
 * A rule's state is several fields that only make sense together, and the
 * records that wrote them can carry different authorities, so registers
 * resolved one by one can join two lives of a rule: retired by the owner's
 * old record, with no `retired_at` since the owner's new record cleared it.
 * {@link readState} reads the state as one thing on top of the registers:
 *
 *  - a retirement ends with a later write, at its authority or above, of
 *    a live version of the rule ({@link endsRetirement}): from there on
 *    the status is the one the later records say. A weaker write ends
 *    nothing: no agent brings back what the owner retired;
 *  - a retired rule takes the retire fields a later life cleared from the
 *    record that retired it;
 *  - an unconfirmed rule has the deadline of the record that made it
 *    unconfirmed, not an older one a stronger record left. A deadline a
 *    stronger record gave the rule during that trial stays.
 *
 * What is stored, and the {@link preferencesFingerprint} machines compare,
 * stay the plain registers.
 *
 * Output: one {@link PreferenceState} per preference id, with the winning
 * values, the record that won each, the derived counters and the full
 * history, plus the records rejected as malformed.
 */

import { AUTHORITY_FIELD } from "../store-engine/index.ts";
import {
  EVIDENCE_RESULTS,
  PREFERENCE_COUNTER_FIELDS,
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  type Authority,
  type EvidenceResult,
} from "./constants.ts";
import {
  foldRepairUndos,
  REPAIR_UNDO_KIND,
  repairOf,
  withoutVoidedRepairs,
} from "./repair-records.ts";
import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import { compareHlc, parseHlc, type Hlc } from "../store-engine/index.ts";
import {
  authorityRank,
  isAuthority,
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RejectedRecord,
} from "./fold.ts";
import { prepareRecords } from "../store-engine/index.ts";

/** Field names: lowercase words joined by underscores. */
export const PREFERENCE_FIELD_RE = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_ID_LENGTH = 200;

export type PreferenceCounters = {
  readonly [K in (typeof PREFERENCE_COUNTER_FIELDS)[number]]: number;
};

export interface PreferenceState {
  readonly id: string;
  /** Whether a set won the existence register (no removal beat it). */
  readonly exists: boolean;
  /** Whether a removal won the existence register. */
  readonly removed: boolean;
  /** Field values as they read (the registers, the state read as one), keys in code unit order. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** Id of the record each field is read from. */
  readonly fieldWinners: Readonly<Record<string, string>>;
  /** The plain registers, only when {@link fields} reads the state otherwise. */
  readonly registers?: FieldRegisters;
  /** Id of the record that won the existence register, or `null` with evidence only. */
  readonly existenceWinner: string | null;
  /** Counters derived from evidence; never written back. */
  readonly counters: PreferenceCounters;
  /** Every set, removal and evidence record of this preference, in fold order. */
  readonly history: ReadonlyArray<StoreRecord>;
}

/** Field values with the id of the record each came from. */
export interface FieldRegisters {
  readonly fields: Readonly<Record<string, unknown>>;
  readonly fieldWinners: Readonly<Record<string, string>>;
}

export interface PreferencesFold {
  /** Preference states by id, inserted in code unit order of the id. */
  readonly preferences: ReadonlyMap<string, PreferenceState>;
  readonly rejected: ReadonlyArray<RejectedRecord>;
}

const COUNTER_OF: Readonly<Record<EvidenceResult, keyof PreferenceCounters>> = {
  applied: "applied_count",
  violated: "violated_count",
  outdated: "outdated_count",
};

const COUNTERS = new Set<string>(PREFERENCE_COUNTER_FIELDS);

/**
 * The fields of a rule's state: what it is (`status`) and when it became
 * so. Values are a status word or a time, never words of the rule, so
 * they can be written where a rule is shown whatever partition its other
 * fields need (`brain/rule-state-place.ts`).
 */
export const PREFERENCE_STATE_FIELDS = Object.freeze([
  "status",
  "confirmed_at",
  "retired_at",
  "unconfirmed_until",
  "expiration_date",
] as const);
const STATE_FIELDS = new Set<string>(PREFERENCE_STATE_FIELDS);

/** The authority of a record the product's code wrote (`repairs/records.ts`). */
const PRODUCT = "product";

/** What a record says, also before it is written. */
type SaidRecord = Pick<StoreRecord, "kind" | "body">;

/** The record a state copy copies: its authority, clock and device (`moved`). */
interface CopiedFrom {
  readonly authority: Authority;
  readonly at: Hlc;
  readonly device: string;
}

/**
 * What a state copy says of the record it copies, or `null` when `record`
 * is no state copy: a `preference-set` with the product's authority,
 * repair provenance and `moved: { authority, at, device }`.
 */
function copiedFrom(record: SaidRecord): CopiedFrom | null {
  if (record.kind !== PREFERENCE_SET_KIND || record.body[AUTHORITY_FIELD] !== PRODUCT) return null;
  if (repairOf(record) === null) return null;
  const moved = record.body["moved"];
  if (!isPlainObject(moved)) return null;
  const authority = moved["authority"];
  const at = typeof moved["at"] === "string" ? parseHlc(moved["at"]) : null;
  const device = moved["device"];
  // No product record carries the owner's authority.
  return isAuthority(authority) &&
    authority !== "human" &&
    at !== null &&
    typeof device === "string" &&
    device !== ""
    ? { authority, at, device }
    : null;
}

/** The body field that marks a state record (`brain/rule-state-place.ts`). */
export const STATE_ONLY_FIELD = "state_only";

/**
 * Whether `record` carries a rule's state and no content: a state record
 * (`state_only: true`) or a state copy. Only its state fields are read,
 * it proposes no existence, and it is no version of the rule a page shows.
 */
export function isStateOnlyRecord(record: SaidRecord): boolean {
  return (
    record.kind === PREFERENCE_SET_KIND &&
    (record.body[STATE_ONLY_FIELD] === true || copiedFrom(record) !== null)
  );
}

/**
 * The authority a preference record ranks as: its own, or, for a state
 * copy, the authority of the record it copies. `null` when it has none.
 */
export function preferenceRecordAuthority(record: StoreRecord): Authority | null {
  return copiedFrom(record)?.authority ?? recordAuthority(record);
}

/**
 * The fold order of preference records: a state copy stands at the place
 * of the record it copies (its clock, then its device), just before it;
 * every other record keeps its own clock and device, and the store order
 * breaks the rest. A device stamps each record with a clock of its own,
 * so nothing but the original shares that place.
 */
function foldOrder(a: StoreRecord, b: StoreRecord): number {
  const ka = foldPlace(a);
  const kb = foldPlace(b);
  return (
    compareHlc(ka.hlc, kb.hlc) ||
    (ka.device === kb.device ? 0 : ka.device < kb.device ? -1 : 1) ||
    ka.copy - kb.copy ||
    compareRecords(a, b)
  );
}

/** Where `record` stands in the fold: a state copy at the clock and device of what it copies. */
export function foldPlace(record: StoreRecord): {
  readonly hlc: Hlc;
  readonly device: string;
  readonly copy: number;
} {
  const from = copiedFrom(record);
  return from !== null
    ? { hlc: from.at, device: from.device, copy: -1 }
    : { hlc: parseHlc(record.hlc)!, device: record.device, copy: 0 };
}

/** `prepared` (`prepareRecords`) in the order {@link foldPreferences} reads it. */
export function inFoldOrder(prepared: ReadonlyArray<StoreRecord>): ReadonlyArray<StoreRecord> {
  return prepared.some((record) => copiedFrom(record) !== null)
    ? prepared.toSorted(foldOrder)
    : prepared;
}

/** Whether the owner takes repairs back with `record`. */
export const isRepairUndo = (record: StoreRecord): boolean => record.kind === REPAIR_UNDO_KIND;

/** Records as {@link foldPreferences} reads them beside `undos`, folded once: without the repairs these take back. */
export function withoutRepairsUndoneBy(
  undos: ReadonlyArray<StoreRecord>,
): (records: ReadonlyArray<StoreRecord>) => ReadonlyArray<StoreRecord> {
  const undone = foldRepairUndos(undos);
  return (records) => withoutVoidedRepairs(records, undone);
}

/** The fields a set offers: a state record or copy offers only its state fields. */
function offeredFields(record: StoreRecord): Array<[string, unknown]> {
  const all = Object.entries(record.body["fields"] as Record<string, unknown>);
  return isStateOnlyRecord(record) ? all.filter(([name]) => STATE_FIELDS.has(name)) : all;
}

/** The fields only a retirement writes. */
export const RETIRE_ONLY_FIELDS: ReadonlyArray<string> = Object.freeze([
  "retired_at",
  "retired_reason",
  "retired_by",
  "superseded_by",
  "user_rejected_reason",
]);

const RETIRED = "retired";
const UNCONFIRMED = "unconfirmed";

/** One `preference-set` of a rule: what it offers, at which rank, in fold order. */
interface Offer {
  readonly record: StoreRecord;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly rank: number;
}

/** Epoch second of a time, or `null`. The writers cut a rule's times to the second. */
function secondOf(value: unknown): number | null {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Whether `offer` says a rule `retirement` retired lives again: it clears
 * `retired_at`, or it is a whole live version (only those name a deadline)
 * created no earlier than the retirement. The second covers a retirement
 * that wrote no `retired_at` to clear (a line deleted from a rules page).
 * An edit of the old version, by a machine that had not read the
 * retirement, keeps the old `created_at` and ends nothing.
 */
function endsRetirement(offer: Offer, retirement: Offer): boolean {
  const { fields } = offer;
  if (fields["status"] === RETIRED) return false;
  if (fields["retired_at"] === null) return true;
  if (typeof fields["unconfirmed_until"] !== "string") return false;
  const created = secondOf(fields["created_at"]);
  const retired = Math.floor(foldPlace(retirement.record).hlc.physical / 1000);
  return created !== null && created >= retired;
}

/** The offer that holds register `name` among `offers` (fold order). */
function holderOf(offers: ReadonlyArray<Offer>, name: string): Offer | undefined {
  let held: Offer | undefined;
  for (const offer of offers) {
    if (!(name in offer.fields)) continue;
    if (held === undefined || offer.rank >= held.rank) held = offer;
  }
  return held;
}

/**
 * Where the trial the rule is in began: the first record that made it
 * unconfirmed after the last one that said something else, among those of
 * `rank` or above, which decide its status. Later writes of the same status
 * only repeat it. A state copy that names both the status and a deadline
 * begins a trial of its own when earlier unconfirmed records of the trial
 * gave a deadline and none of them gave this one: it stands where the pages
 * read, whose records may not show what ended the trial before. Where none
 * gave a deadline, the copy only adds it to the trial under way.
 */
function beganTrial(offers: ReadonlyArray<Offer>, rank: number): number {
  const says = (offer: Offer): boolean => offer.rank >= rank && "status" in offer.fields;
  const other = offers.findLastIndex((o) => says(o) && o.fields["status"] !== UNCONFIRMED);
  const first = offers.findIndex((offer, at) => at > other && says(offer));
  if (first < 0) return offers.length;
  let began = first;
  const given = new Set<string>();
  for (let at = first; at < offers.length; at += 1) {
    const offer = offers[at]!;
    if (!says(offer)) continue;
    const deadline = offer.fields["unconfirmed_until"];
    if (typeof deadline !== "string") continue;
    if (given.size > 0 && !given.has(deadline) && copiedFrom(offer.record) !== null) {
      began = at;
      given.clear();
    }
    given.add(deadline);
  }
  return began;
}

/**
 * A rule's registers with its state read as one (see the module docblock),
 * from the `sets` that offered them, in fold order. Records of one
 * authority resolve by clock alone, which already reads as one.
 */
function readState(registers: FieldRegisters, sets: ReadonlyArray<StoreRecord>): FieldRegisters {
  const ranks = sets.map((record) => authorityRank(preferenceRecordAuthority(record)!));
  if (ranks.every((rank) => rank === ranks[0])) return registers;
  const offers = sets.map((record, at): Offer => {
    return { record, fields: Object.fromEntries(offeredFields(record)), rank: ranks[at]! };
  });
  const fields: Record<string, unknown> = { ...registers.fields };
  const winners: Record<string, string> = { ...registers.fieldWinners };
  const take = (name: string, from: Offer): void => {
    fields[name] = from.fields[name];
    winners[name] = from.record.id;
  };
  let decided = offers.findIndex((offer) => offer.record.id === winners["status"]);
  if (decided >= 0 && fields["status"] === RETIRED) {
    const retirement = offers[decided]!;
    const ends = offers.findIndex(
      (offer, at) =>
        at > decided && offer.rank >= retirement.rank && endsRetirement(offer, retirement),
    );
    const next = ends < 0 ? undefined : holderOf(offers.slice(ends), "status");
    // With no status after it the write is not whole yet: still retired.
    if (next !== undefined) {
      decided = offers.indexOf(next);
      take("status", next);
    }
  }
  const state = offers[decided];
  if (state !== undefined && fields["status"] === RETIRED) {
    for (const name of RETIRE_ONLY_FIELDS) {
      if ((fields[name] ?? null) === null && (state.fields[name] ?? null) !== null) {
        take(name, state);
      }
    }
  }
  if (state !== undefined && fields["status"] === UNCONFIRMED) {
    const trial = offers.findLastIndex(
      (offer) =>
        offer.rank >= state.rank &&
        offer.fields["status"] === UNCONFIRMED &&
        typeof offer.fields["unconfirmed_until"] === "string",
    );
    const held = offers.findIndex((offer) => offer.record.id === winners["unconfirmed_until"]);
    if (trial > held && held < beganTrial(offers, state.rank)) {
      take("unconfirmed_until", offers[trial]!);
    }
  }
  const changed = Object.keys(winners).some(
    (name) => winners[name] !== registers.fieldWinners[name],
  );
  return changed ? { fields: inOrder(fields), fieldWinners: inOrder(winners) } : registers;
}

/** `values` with its keys in code unit order. */
function inOrder<V>(values: Readonly<Record<string, V>>): Record<string, V> {
  return Object.fromEntries(Object.entries(values).toSorted(([a], [b]) => (a < b ? -1 : 1)));
}

const KINDS = new Set<string>([
  PREFERENCE_SET_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_EVIDENCE_KIND,
]);

function preferenceId(record: StoreRecord): string | null {
  const id = record.body["preference"];
  if (typeof id !== "string" || id.trim() === "" || id.length > MAX_ID_LENGTH) return null;
  return /[\r\n]/.test(id) ? null : id;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Why a record of a preference kind cannot be applied, or `null` when it can. */
function rejection(record: StoreRecord): string | null {
  if (preferenceId(record) === null) return "missing or invalid preference id";
  if (record.kind === PREFERENCE_EVIDENCE_KIND) {
    const result = record.body["result"];
    return (EVIDENCE_RESULTS as ReadonlyArray<unknown>).includes(result)
      ? null
      : `evidence result must be one of ${EVIDENCE_RESULTS.join(", ")}`;
  }
  if (preferenceRecordAuthority(record) === null) return "missing or invalid authority";
  if (record.kind === PREFERENCE_REMOVE_KIND) return null;
  const fields = record.body["fields"];
  if (!isPlainObject(fields) || Object.keys(fields).length === 0) {
    return "fields must be a non-empty object";
  }
  const bad = Object.keys(fields).find((name) => !PREFERENCE_FIELD_RE.test(name));
  if (bad !== undefined) return `invalid field name "${bad}"`;
  if (isStateOnlyRecord(record) && offeredFields(record).length === 0) {
    return "a state record names no state field";
  }
  // A set that names only derived counters would change no field yet still
  // propose that the preference exists (and could undo a removal).
  return Object.keys(fields).some((name) => !COUNTERS.has(name))
    ? null
    : "fields name only derived counters";
}

const fieldKey = (id: string, field: string): string => `${id}\u0000${field}`;

/** Counters of a preference with no evidence yet, one per counter field. */
function zeroCounters(): Record<keyof PreferenceCounters, number> {
  return Object.fromEntries(PREFERENCE_COUNTER_FIELDS.map((name) => [name, 0])) as Record<
    keyof PreferenceCounters,
    number
  >;
}

/** Fold preference records (any order, duplicates allowed) into preference states. */
export function foldPreferences(input: Iterable<StoreRecord>): PreferencesFold {
  // The owner's undo voids a repair's records; the state copies stand at
  // the clock of the record they copy.
  const records = inFoldOrder(prepareRecords(withoutVoidedRepairs([...input])).records);
  const existence = new RegisterSet<true>();
  const fields = new RegisterSet<unknown>();
  const fieldNames = new Map<string, Set<string>>();
  const history = new Map<string, StoreRecord[]>();
  const counters = new Map<string, Record<keyof PreferenceCounters, number>>();
  const rejected: RejectedRecord[] = [];
  // Fold-order position of every record, and of each preference's tombstones.
  const position = new Map<string, number>();
  const removes = new Map<string, number[]>();

  for (const [index, record] of records.entries()) {
    position.set(record.id, index);
    if (!KINDS.has(record.kind)) continue;
    const reason = rejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const id = preferenceId(record)!;
    const own = history.get(id) ?? [];
    own.push(record);
    history.set(id, own);
    if (record.kind === PREFERENCE_EVIDENCE_KIND) {
      const count = counters.get(id) ?? zeroCounters();
      count[COUNTER_OF[record.body["result"] as EvidenceResult]] += 1;
      counters.set(id, count);
      continue;
    }
    const authority = preferenceRecordAuthority(record)!;
    if (record.kind === PREFERENCE_REMOVE_KIND) {
      existence.offer(id, { record, authority, value: TOMBSTONE });
      removes.set(id, [...(removes.get(id) ?? []), index]);
      continue;
    }
    // A state record or copy carries no content: it never says the rule exists.
    if (!isStateOnlyRecord(record)) existence.offer(id, { record, authority, value: true });
    const names = fieldNames.get(id) ?? new Set<string>();
    for (const [name, value] of offeredFields(record)) {
      if (COUNTERS.has(name)) continue; // derived, never written back
      names.add(name);
      fields.offer(fieldKey(id, name), { record, authority, value });
    }
    fieldNames.set(id, names);
  }

  const preferences = new Map<string, PreferenceState>();
  for (const id of [...history.keys()].toSorted()) {
    const exist = existence.get(id);
    const values: Record<string, unknown> = {};
    const winners: Record<string, string> = {};
    // A removed preference keeps no content in the fold: its fields (the
    // principle, the prose `text`, ...) are dropped from every read, so a
    // forgotten preference shows nowhere. The shards still hold the lines
    // until store compaction exists (FORMAT.md, "Removal").
    const removed = exist?.removed ?? false;
    // Re-created after a tombstone (the existence winner is a set later in
    // fold order): the forgotten preference's fields stay forgotten, so
    // only the sets after the tombstone offer field values. The cut is the
    // last tombstone BEFORE the winner: a later tombstone that lost the
    // existence register must not hide an earlier one the winner re-created
    // over.
    const winnerAt = exist === undefined ? -1 : position.get(exist.winner.record.id)!;
    const cut = (removes.get(id) ?? []).findLast((at) => at < winnerAt);
    const recreated = !removed && exist !== undefined && cut !== undefined;
    if (recreated) {
      const after = new RegisterSet<unknown>();
      const names = new Set<string>();
      for (const record of history.get(id)!) {
        if (record.kind !== PREFERENCE_SET_KIND || position.get(record.id)! < cut) continue;
        const authority = preferenceRecordAuthority(record)!;
        for (const [name, value] of offeredFields(record)) {
          if (COUNTERS.has(name)) continue;
          names.add(name);
          after.offer(name, { record, authority, value });
        }
      }
      for (const name of [...names].toSorted()) {
        const state = after.get(name)!;
        values[name] = state.value;
        winners[name] = state.winner.record.id;
      }
    }
    for (const name of removed || recreated ? [] : [...(fieldNames.get(id) ?? [])].toSorted()) {
      const state = fields.get(fieldKey(id, name))!;
      values[name] = state.value;
      winners[name] = state.winner.record.id;
    }
    const registers: FieldRegisters = { fields: values, fieldWinners: winners };
    const sets = history
      .get(id)!
      .filter((r) => r.kind === PREFERENCE_SET_KIND && (!recreated || position.get(r.id)! > cut));
    const read = winners["status"] === undefined ? registers : readState(registers, sets);
    preferences.set(id, {
      id,
      exists: exist !== undefined && !exist.removed,
      removed: exist?.removed ?? false,
      fields: read.fields,
      fieldWinners: read.fieldWinners,
      ...(read === registers ? {} : { registers }),
      existenceWinner: exist?.winner.record.id ?? null,
      counters: counters.get(id) ?? zeroCounters(),
      history: history.get(id)!,
    });
  }
  return { preferences, rejected };
}

/**
 * The resolved preference state as plain JSON, for the state digest: what
 * every machine must agree on for the same records. The fields are the
 * plain registers, so a machine on a release that reads a rule's state
 * field by field still agrees. History is left out; it is the records
 * themselves, which the digest's cut already pins.
 */
export function preferencesFingerprint(fold: PreferencesFold): unknown {
  // `Object.fromEntries` defines own properties, so an id such as
  // `__proto__` is a key like any other and is never dropped from the hash.
  const out = Object.fromEntries(
    [...fold.preferences].map(([id, state]) => [
      id,
      {
        exists: state.exists,
        removed: state.removed,
        fields: (state.registers ?? state).fields,
        field_winners: (state.registers ?? state).fieldWinners,
        existence_winner: state.existenceWinner,
        counters: state.counters,
      },
    ]),
  );
  return { preferences: out, rejected: fold.rejected.map((r) => r.id) };
}
