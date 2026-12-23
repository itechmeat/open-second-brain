/**
 * FROZEN COPY of the 2.3.0 release (change pulse-project-names, design
 * D11): the settings fold exactly as a machine still on 2.3.0 runs it,
 * kept for the test of a store a newer release wrote
 * (`tests/core/store/fold-settings-owner.test.ts`). Only the import paths
 * differ from the released file; never change it.
 */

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
 *    one entry of a schema field list `brain.schema.<field>` (task 3.12);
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
 * change pulse-repair: the pulse board's language, from the owner's
 * language an agent named), not a value set by someone: the register is
 * resolved over the explicit records alone (every set without the mark,
 * every unset), and a seed takes the key only while that register holds
 * no value. Then the first seed in record order that comes after the
 * register's winning unset (any seed, when the key has no explicit
 * record) holds: a later seed never replaces an earlier one, an explicit
 * set always wins, and after an explicit unset the next seed holds again.
 */

import {
  SETTING_PULSE_LANGUAGE,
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
  SETTING_TOPIC_QUIET_DAYS,
  SETTING_UNSET_KIND,
  SETTING_VIEW_LANGUAGE,
  type SettingKey,
} from "./constants.ts";
import type { StoreRecord } from "../../../../../src/core/store-engine/index.ts";
import {
  foldListSetting,
  isListSettingKey,
  listValueRejection,
  settingEntryRejection,
} from "./fold-setting-lists.ts";
import { prepareRecords } from "../../../../../src/core/store-engine/index.ts";
import {
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RegisterEntry,
  type RegisterState,
  type RejectedRecord,
} from "../../../../../src/core/store/fold.ts";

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

/** Language tags such as `en`, `fr` or `fr-CA`. */
const LANGUAGE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/** The keys this version knows: what a valid value is, and the default. */
export const SETTING_RULES: Readonly<Record<SettingKey, SettingRule>> = Object.freeze({
  [SETTING_VIEW_LANGUAGE]: {
    valid: (value) => typeof value === "string" && LANGUAGE_RE.test(value),
    expected: "a language tag such as en or en-GB",
    fallback: null,
  },
  [SETTING_TOPIC_MIN_RECORDS]: { valid: positiveInt, expected: "a positive integer", fallback: 5 },
  [SETTING_TOPIC_MIN_SESSIONS]: { valid: positiveInt, expected: "a positive integer", fallback: 2 },
  [SETTING_TOPIC_QUIET_DAYS]: { valid: positiveInt, expected: "a positive integer", fallback: 30 },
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
  [SETTING_PULSE_LANGUAGE]: {
    valid: (value) => typeof value === "string" && LANGUAGE_RE.test(value),
    expected: "a language tag such as en or en-GB",
    fallback: null,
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
 * winning record carries `seeded: true`, as the pulse board's write
 * does for `pulse.language` from the owner's language. A record written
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
