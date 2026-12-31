/**
 * The shared settings fold (design D4, spec "Shared store settings";
 * task 1.6): values every machine must agree on, stored as records in the
 * `settings` stream of the `shared` partition instead of in device-local
 * config, so a change made on one machine applies on every other once the
 * record syncs.
 *
 * Input records:
 *
 *  - `setting-set` `{ authority, key, value }`: proposes `value` for `key`.
 *  - `setting-unset` `{ authority, key }`: a tombstone; the key falls back
 *    to its default.
 *  - `setting-entry` `{ authority, key, entry, present }`: adds or removes
 *    one entry of a schema field list `brain.schema.<field>` (task 3.12)
 *    or one display name of `pulse.project_names`;
 *    a key that holds one folds per entry (`./fold-setting-lists.ts`). An
 *    entry record for any other key is rejected, and so is a `setting-set`
 *    of a list key whose value is no list: it would hide the stored list
 *    from every reader of the pack while deciding no entry of it.
 *
 * Each other key is one register, resolved by authority, then clock. Keys this
 * version knows are validated (see {@link SETTING_RULES}); a record with
 * an invalid value is rejected and does not take effect. Unknown keys
 * (written by a newer release) fold as plain JSON values, so an older
 * machine keeps them instead of losing them.
 *
 * A `setting-set` that carries `seeded: true` is a seed (design D9 of
 * change pulse-repair; the one key that was ever seeded, the pulse
 * board's language, is no setting since change pulse-writing-language,
 * and its records fold as an unknown key's), not a value set by someone: the register is
 * resolved over the explicit records alone (every set without the mark,
 * every unset), and a seed takes the key only while that register holds
 * no value. Then the first seed in record order that comes after the
 * register's winning unset (any seed, when the key has no explicit
 * record) holds: a later seed never replaces an earlier one, an explicit
 * set always wins, and after an explicit unset the next seed holds again.
 */

import {
  isPulseGroupKey,
  PULSE_NAMES_MAX,
  pulseNameEntryProblem,
  pulseNamesValueProblem,
  splitPulseNameEntry,
} from "./setting-grammar.ts";
import {
  countsOwnersRecordsOnly,
  SETTING_PULSE_TURN_REMINDER,
  SETTING_PULSE_PROJECT_NAMES,
  SETTING_VIEW_ABOUT_ME_LIMIT,
  SETTING_RULES_STRIKE_LIMIT,
  SETTING_REPAIRS_OFF,
  SETTING_PULSE_PROJECT_ORDER,
  SETTING_BOARD_CAPTURE,
  SETTING_BOARD_DONE_WINDOW_DAYS,
  SETTING_BOARD_DUE_SOON_DAYS,
  SETTING_BOARD_INBOX_EXPIRY_DAYS,
  SETTING_BOARD_OBLIGATION_LEAD_DAYS,
  SETTING_BOARD_QUIET_DAYS,
  SETTING_BOARD_SESSION_CARDS,
  SETTING_BOARD_TRIGGER_DAILY_CAP,
  SETTING_BOARD_VAULT_BOARD,
  SETTING_BOARD_VAULT_CAP,
  SETTING_BOARD_VAULT_NOTES,
  SETTING_ENTRY_KIND,
  SETTING_SET_KIND,
  SETTING_SILENT_DEVICE_DAYS,
  SETTING_DREAM_APPLY_DRAFTS,
  SETTING_DREAM_AUTO,
  SETTING_TOPIC_MIN_RECORDS,
  SETTING_TOPIC_MIN_SESSIONS,
  SETTING_TOPIC_MIN_NOTES,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_TOPIC_QUIET_DAYS,
  SETTING_UNSET_KIND,
  type SettingKey,
} from "./constants.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import {
  foldListSetting,
  isListSettingKey,
  listValueRejection,
  settingEntryRejection,
} from "./fold-setting-lists.ts";
import { prepareRecords } from "../store-engine/index.ts";
import {
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RegisterEntry,
  type RegisterState,
  type RejectedRecord,
} from "./fold.ts";

/** Setting keys: dot-separated lowercase words with underscores. */
export const SETTING_KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,7}$/;

/** Validation and default of a known key. */
interface SettingRule {
  readonly valid: (value: unknown) => boolean;
  readonly expected: string;
  readonly fallback: unknown;
}

const positiveInt = (value: unknown): boolean =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/** The longest silence threshold, ten years: a larger value is a typo, not a policy. */
export const SILENT_DEVICE_DAYS_MAX = 3650;

const silenceDays = (value: unknown): boolean =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= SILENT_DEVICE_DAYS_MAX;

/** An integer from `min` to `max`, both included. */
function intRange(min: number, max: number): (value: unknown) => boolean {
  return (value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** A board switch (design D14): `on` or `off`, with its default. */
function boardSwitch(fallback: "on" | "off"): SettingRule {
  return { valid: (value) => value === "on" || value === "off", expected: "on or off", fallback };
}

/** A board day or count setting with no upper bound named by design D14: a positive integer. */
function boardPositive(fallback: number): SettingRule {
  return { valid: positiveInt, expected: "a positive integer", fallback };
}

/** The most projects the pulse board's order names (change pulse-project-order, design D1). */
export const PULSE_PROJECT_ORDER_MAX = 64;

/** A project id of the pulse board's order, `outside` among them: letters, digits, `-` and `_`. */
const PULSE_PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The prefix of the order id of a group 2.2.0 wrote and nobody adopted. */
const PULSE_OLD_ID_PREFIX = "old:";

/**
 * Whether `id` is one id of the pulse board's order: a project id,
 * `outside` for "Outside projects", or `old:<key>` for a group 2.2.0
 * wrote and nobody adopted, its key checked by the board's own group-key
 * rule, so a key in any script is one (closure review of change
 * pulse-project-order, finding 3). A project id has no colon, so the two
 * never collide.
 */
export function isPulseOrderId(id: unknown): id is string {
  if (typeof id !== "string") return false;
  return id.startsWith(PULSE_OLD_ID_PREFIX)
    ? isPulseGroupKey(id.slice(PULSE_OLD_ID_PREFIX.length))
    : PULSE_PROJECT_ID_RE.test(id);
}

/** The pulse board's order: 1 to {@link PULSE_PROJECT_ORDER_MAX} distinct ids of the id shape. */
function projectOrder(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= PULSE_PROJECT_ORDER_MAX &&
    value.every(isPulseOrderId) &&
    new Set(value).size === value.length
  );
}

/** A repair rule id: lowercase letters, digits and hyphens. */
const REPAIR_RULE_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;

/** The kill switch's value: `none`, `all`, or repair rule ids separated by commas or spaces. */
function repairsOffValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const words = value.split(/[\s,]+/u).filter((w) => w !== "");
  if (words.length === 0) return false;
  if (words.length === 1 && (words[0] === "none" || words[0] === "all")) return true;
  return words.every((w) => REPAIR_RULE_ID_RE.test(w) && w !== "none" && w !== "all");
}

/** The keys this version knows: what a valid value is, and the default. */
export const SETTING_RULES: Readonly<Record<SettingKey, SettingRule>> = Object.freeze({
  [SETTING_TOPIC_MIN_RECORDS]: { valid: positiveInt, expected: "a positive integer", fallback: 5 },
  [SETTING_TOPIC_MIN_SESSIONS]: { valid: positiveInt, expected: "a positive integer", fallback: 2 },
  [SETTING_TOPIC_QUIET_DAYS]: { valid: positiveInt, expected: "a positive integer", fallback: 30 },
  [SETTING_TOPIC_MIN_NOTES]: { valid: positiveInt, expected: "a positive integer", fallback: 3 },
  [SETTING_TOPIC_MIN_NOTE_SESSIONS]: {
    valid: positiveInt,
    expected: "a positive integer",
    fallback: 3,
  },
  [SETTING_TOPIC_MIN_NOTE_DAYS]: {
    valid: positiveInt,
    expected: "a positive integer",
    fallback: 3,
  },
  [SETTING_SILENT_DEVICE_DAYS]: {
    valid: silenceDays,
    expected: `an integer from 0 (off) to ${SILENT_DEVICE_DAYS_MAX}`,
    fallback: 30,
  },
  [SETTING_DREAM_APPLY_DRAFTS]: {
    valid: (value) => value === "auto" || value === "review",
    expected: "auto or review",
    fallback: "auto",
  },
  [SETTING_DREAM_AUTO]: {
    valid: (value) => typeof value === "boolean",
    expected: "true or false",
    fallback: true,
  },
  [SETTING_BOARD_CAPTURE]: boardSwitch("on"),
  [SETTING_BOARD_SESSION_CARDS]: {
    valid: intRange(0, 3),
    expected: "an integer from 0 to 3",
    fallback: 3,
  },
  [SETTING_BOARD_VAULT_BOARD]: boardSwitch("off"),
  [SETTING_BOARD_VAULT_NOTES]: boardSwitch("on"),
  [SETTING_BOARD_VAULT_CAP]: {
    valid: intRange(50, 1000),
    expected: "an integer from 50 to 1000",
    fallback: 300,
  },
  [SETTING_BOARD_OBLIGATION_LEAD_DAYS]: boardPositive(7),
  [SETTING_BOARD_DUE_SOON_DAYS]: boardPositive(3),
  [SETTING_BOARD_INBOX_EXPIRY_DAYS]: boardPositive(30),
  [SETTING_BOARD_QUIET_DAYS]: boardPositive(30),
  [SETTING_BOARD_DONE_WINDOW_DAYS]: boardPositive(14),
  [SETTING_BOARD_TRIGGER_DAILY_CAP]: boardPositive(3),
  [SETTING_PULSE_TURN_REMINDER]: {
    valid: (value) => typeof value === "boolean",
    expected: "true or false",
    fallback: true,
  },
  [SETTING_PULSE_PROJECT_ORDER]: {
    valid: projectOrder,
    expected: `a list of 1 to ${PULSE_PROJECT_ORDER_MAX} distinct project ids (letters, digits, - and _), outside for Outside projects, old:<key> for a group 2.2.0 wrote (the key as the board keys a folder)`,
    fallback: null,
  },
  // The display names of the projects (change pulse-project-names, D1): a
  // list key, so the fold checks it with `listValueRejection` and each
  // entry with `settingEntryRejection`; this rule serves the settings table.
  [SETTING_PULSE_PROJECT_NAMES]: {
    valid: (value) => pulseNamesValueProblem(value) === null,
    expected: `a list of 1 to ${PULSE_NAMES_MAX} entries <key> <name>, each key once`,
    fallback: null,
  },
  [SETTING_VIEW_ABOUT_ME_LIMIT]: {
    valid: intRange(1, 500),
    expected: "an integer from 1 to 500",
    fallback: 40,
  },
  [SETTING_REPAIRS_OFF]: {
    valid: repairsOffValue,
    expected: "none, all, or repair rule ids separated by commas or spaces",
    fallback: "none",
  },
  [SETTING_RULES_STRIKE_LIMIT]: {
    valid: intRange(1, 100),
    expected: "an integer from 1 to 100",
    fallback: 3,
  },
});

function ruleOf(key: string): SettingRule | undefined {
  return Object.hasOwn(SETTING_RULES, key) ? SETTING_RULES[key as SettingKey] : undefined;
}

export interface SettingsFold {
  /** Resolved keys, inserted in code unit order. */
  readonly settings: ReadonlyMap<string, RegisterState<unknown>>;
  /** Per-entry registers of the list keys that hold a `setting-entry` record. */
  readonly lists: ReadonlyMap<string, ReadonlyMap<string, RegisterState<string>>>;
  readonly rejected: ReadonlyArray<RejectedRecord>;
}

function rejection(record: StoreRecord): string | null {
  if (recordAuthority(record) === null) return "missing or invalid authority";
  const key = record.body["key"];
  if (typeof key !== "string" || !SETTING_KEY_RE.test(key)) return "missing or invalid key";
  // The settings only the owner writes: a set, a seed, an unset or an entry
  // of any other authority is ignored, whatever machine wrote it, also
  // while no record of the owner exists.
  if (countsOwnersRecordsOnly(key) && recordAuthority(record) !== "human") {
    return `${key} is the owner's: a record of another authority is ignored`;
  }
  if (record.kind === SETTING_UNSET_KIND) return null;
  if (record.kind === SETTING_ENTRY_KIND) return settingEntryRejection(record);
  if (!("value" in record.body) || record.body["value"] === null) return "value is required";
  if (isListSettingKey(key)) return listValueRejection(key, record.body["value"]);
  const rule = ruleOf(key);
  if (rule !== undefined && !rule.valid(record.body["value"])) {
    return `${key} must be ${rule.expected}`;
  }
  return null;
}

/** Whether `record` is a seed: a `setting-set` its writer marked `seeded: true`. */
const isSeed = (record: StoreRecord): boolean =>
  record.kind === SETTING_SET_KIND && record.body["seeded"] === true;

/**
 * The state of a key that holds seeds: the explicit register's when it
 * holds a value; else the first seed in record order after the
 * register's winning unset (every seed counts when there is none); else
 * the register's removal. `place` is a record's place in record order.
 */
function seededState(
  explicit: RegisterState<unknown> | undefined,
  seeds: ReadonlyArray<RegisterEntry<unknown>>,
  place: (entry: RegisterEntry<unknown>) => number,
): RegisterState<unknown> {
  const history = [...(explicit?.history ?? []), ...seeds].toSorted((a, b) => place(a) - place(b));
  if (explicit !== undefined && !explicit.removed) return { ...explicit, history };
  const after = explicit === undefined ? -1 : place(explicit.winner);
  const holding = seeds.find((entry) => place(entry) > after);
  if (holding === undefined) return { ...explicit!, history };
  return { value: holding.value, removed: false, winner: holding, history };
}

/** Fold setting records (any order, duplicates allowed). */
export function foldSettings(input: Iterable<StoreRecord>): SettingsFold {
  const { records } = prepareRecords(input);
  const places = new Map(records.map((record, i) => [record.id, i]));
  const valid: StoreRecord[] = [];
  const listKeys = new Set<string>();
  const rejected: RejectedRecord[] = [];
  for (const record of records) {
    if (
      record.kind !== SETTING_SET_KIND &&
      record.kind !== SETTING_UNSET_KIND &&
      record.kind !== SETTING_ENTRY_KIND
    )
      continue;
    const reason = rejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    valid.push(record);
    if (record.kind === SETTING_ENTRY_KIND) listKeys.add(record.body["key"] as string);
  }
  const registers = new RegisterSet<unknown>();
  const byListKey = new Map<string, StoreRecord[]>();
  const seeds = new Map<string, RegisterEntry<unknown>[]>();
  for (const record of valid) {
    const key = record.body["key"] as string;
    if (listKeys.has(key)) {
      const list = byListKey.get(key) ?? [];
      list.push(record);
      byListKey.set(key, list);
      continue;
    }
    const value = record.kind === SETTING_UNSET_KIND ? TOMBSTONE : record.body["value"];
    const entry = { record, authority: recordAuthority(record)!, value };
    if (isSeed(record)) {
      const list = seeds.get(key) ?? [];
      list.push(entry);
      seeds.set(key, list);
      continue;
    }
    registers.offer(key, entry);
  }
  const resolved = new Map<string, RegisterState<unknown>>();
  for (const key of registers.keys()) resolved.set(key, registers.get(key)!);
  const place = (entry: RegisterEntry<unknown>): number => places.get(entry.record.id)!;
  for (const [key, list] of seeds) resolved.set(key, seededState(resolved.get(key), list, place));
  const lists = new Map<string, ReadonlyMap<string, RegisterState<string>>>();
  for (const [key, list] of byListKey) {
    const folded = foldListSetting(key, list);
    if (folded === null) continue;
    resolved.set(key, folded.state);
    lists.set(key, folded.slots);
  }
  const settings = new Map<string, RegisterState<unknown>>();
  for (const key of [...resolved.keys()].toSorted()) settings.set(key, resolved.get(key)!);
  return { settings, lists, rejected };
}

/**
 * The effective value of `key`: the folded value, or the key's default
 * when it was never set or a removal won (`null` for an unknown key).
 */
export function settingValue(fold: SettingsFold, key: string): unknown {
  const state = fold.settings.get(key);
  if (state !== undefined && !state.removed) return state.value;
  return ruleOf(key)?.fallback ?? null;
}

/**
 * Whether the value of `key` in force was seeded (design D9): its
 * winning record carries `seeded: true`. A record written
 * by the settings command carries no mark, so an explicit set clears it.
 */
export function settingSeeded(fold: SettingsFold, key: string): boolean {
  const state = fold.settings.get(key);
  return state !== undefined && !state.removed && state.winner.record.body["seeded"] === true;
}

/** The resolved settings as plain JSON, for the state digest. */
export function settingsFingerprint(fold: SettingsFold): unknown {
  const out: Record<string, unknown> = {};
  for (const [key, state] of fold.settings) {
    out[key] = { value: state.value, removed: state.removed, winner: state.winner.record.id };
  }
  return { settings: out, rejected: fold.rejected.map((r) => r.id) };
}

/**
 * The display names of the projects in force (`pulse.project_names`), by
 * project key, from the records of the `settings` stream; an entry that breaks
 * the rule of a name is left out. The board and the choice of rules both ask
 * here.
 */
export function projectDisplayNames(records: Iterable<StoreRecord>): ReadonlyMap<string, string> {
  const value = settingValue(foldSettings(records), SETTING_PULSE_PROJECT_NAMES);
  const names = new Map<string, string>();
  if (!Array.isArray(value)) return names;
  for (const entry of value) {
    if (pulseNameEntryProblem(entry, true) !== null) continue;
    const { key, name } = splitPulseNameEntry(entry as string);
    if (name !== null && !names.has(key)) names.set(key, name);
  }
  return names;
}
