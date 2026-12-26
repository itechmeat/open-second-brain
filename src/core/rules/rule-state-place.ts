/**
 * Where a rule's state lives: with the rule as the human view shows it.
 *
 * The view lists the rules the `shared` partition holds and folds them
 * from `shared` alone (`view/pages.ts`); a machine without `private`
 * reads nothing else. A preference write goes to one partition, and a
 * rule that has any record in `private` (the private history a long-lived
 * brain gathers beside the shared version) is written there whole, with
 * every word it carries. So a retirement, a confirmation or a removal of
 * a rule the pages show never reached them: the pages kept the rule as
 * it was, for good.
 *
 * The fix keeps the whole write where its privacy verdict puts it and
 * adds, for a rule `shared` shows, the state alone where the pages read:
 *
 *  - a state record: a `preference-set` marked `state_only: true` that
 *    carries only the rule's state fields ({@link PREFERENCE_STATE_FIELDS}:
 *    its status word and the times it became so), at the authority of
 *    the write, under the same rule id. The fold reads only those fields
 *    from it and never lets it say the rule exists
 *    (`store/fold-preferences.ts`), so it never brings back a rule
 *    another machine forgot meanwhile. It is written just before the
 *    record it comes from, so that record wins over it wherever both are
 *    read;
 *  - a removal's tombstone, which carries nothing but the rule's id.
 *
 * Neither carries words of the rule, a reason, a link, a scope or the id
 * of any private record: the rule's id is in `shared` already, and its
 * status and times are no text. Each is written only when the rest of
 * the write lands in `private` (`Located.onlyIfApart`,
 * `store/dual-write.ts`), and only for a rule `shared` shows now: the
 * rule as it exists now (after the last removal before it) has a version
 * there. Nothing is added for a rule only `private` holds, for one that
 * reuses the id of a rule forgotten in `private`, or for a rule whose
 * fields reserve it as private (`visibility: private` and its kin), in
 * the write, in the whole store or in `shared`: the owner said it is
 * private, so no change of it is added to `shared`, not even a removal.
 */

import { PREFERENCE_REMOVE_KIND, PREFERENCE_SET_KIND } from "../store/constants.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import {
  foldPreferences,
  isStateOnlyRecord,
  PREFERENCE_STATE_FIELDS,
  preferenceRecordAuthority,
  STATE_ONLY_FIELD,
  type PreferenceState,
} from "../store/fold-preferences.ts";
import type { Authority } from "../store/constants.ts";
import { authorityRank, isAuthority } from "../store/fold.ts";
import { activeOperationPrivate } from "../store/operation-scope.ts";
import { isPrivateFrontmatter } from "../store/private-page.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import { preferenceTouchedSince, type EventsMark } from "../store/read/events-mark.ts";
import {
  configuredStore,
  readStoreEntities,
  type StorePreference,
} from "../store/read/store-entities.ts";

export { PREFERENCE_STATE_FIELDS };

/** The status words a rule's state may carry. */
const STATUSES: ReadonlySet<string> = new Set([
  "unconfirmed",
  "confirmed",
  "quarantine",
  "retired",
]);

/** A date, or a date and a time with an optional zone: what the state's times are. */
const TIME_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u;

function isTime(value: unknown): boolean {
  return typeof value === "string" && TIME_RE.test(value) && Number.isFinite(Date.parse(value));
}

/**
 * The state fields of `fields` whose values carry no words: a known
 * status, a time, or `null` for a time the write clears. Anything else is
 * left out. `null` when no state field is left.
 */
export function ruleStateFields(
  fields: Readonly<Record<string, unknown>>,
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const name of PREFERENCE_STATE_FIELDS) {
    if (!(name in fields)) continue;
    const value = fields[name];
    if (name === "status") {
      if (typeof value === "string" && STATUSES.has(value)) out[name] = value;
    } else if (value === null || isTime(value)) {
      out[name] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Whether `record` is a version of a rule the pages can show: a
 * `preference-set` read from `shared` that carries no `<private>` region
 * and has content (a state record or a state copy is no version).
 */
export function isShownVersion(record: StoreRecord, privateIds: ReadonlySet<string>): boolean {
  return (
    record.kind === PREFERENCE_SET_KIND &&
    !privateIds.has(record.id) &&
    !isStateOnlyRecord(record) &&
    !valueCarriesPrivateRegion(record.body)
  );
}

/**
 * The records of the rule as it exists now, in fold order: those after
 * the last removal that came before the record that made it exist. Empty
 * when it does not exist (a removal won, or nothing says it exists).
 */
export function currentIncarnation(state: PreferenceState): ReadonlyArray<StoreRecord> {
  if (!state.exists || state.existenceWinner === null) return [];
  const winner = state.history.findIndex((r) => r.id === state.existenceWinner);
  if (winner < 0) return [];
  const cut = state.history.findLastIndex(
    (r, i) => i < winner && r.kind === PREFERENCE_REMOVE_KIND,
  );
  return state.history.slice(cut + 1);
}

/**
 * Whether the pages show the rule as it exists now: a version of it after
 * the last removal before it sits in `shared` ({@link isShownVersion}).
 * An earlier rule that a removal ended, whose id a rule only `private`
 * holds now reuses, does not count.
 */
export function shownNow(state: PreferenceState, privateIds: ReadonlySet<string>): boolean {
  return currentIncarnation(state).some((r) => isShownVersion(r, privateIds));
}

/**
 * Whether the fold keeps rule `id` over a removal written at `authority`: a
 * record of a higher authority, the owner's, is what makes it exist.
 */
export function outranksRemoval(id: string, authority: Authority, configPath?: string): boolean {
  const state = currentEntry(id, configPath)?.state;
  if (state === undefined || !state.exists) return false;
  const winner = state.history.find((record) => record.id === state.existenceWinner);
  const held = winner === undefined ? null : preferenceRecordAuthority(winner);
  return held !== null && authorityRank(held) > authorityRank(authority);
}

/** Rule `id` as `shared` folds it: its state fields and the authority that won each. */
export interface SharedRuleState {
  readonly fields: Readonly<Record<string, unknown>>;
  readonly authorities: Readonly<Record<string, Authority>>;
}

/**
 * A rule's entry a caller already holds (the retirement loop's snapshot,
 * `dream-apply.ts`), with the mark of the `events` stream taken before
 * the read it comes from: what proves the entry still current for the
 * rule ({@link decidingEntry}).
 */
export interface CheckedRuleEntry {
  readonly entry: StorePreference;
  readonly mark: EventsMark;
}

/**
 * The entry rule `id`'s place in `shared` is decided from, under the one
 * invariant every caller of this module meets:
 *
 *   A rule's state is added to `shared` only when the read it is decided
 *   from is WHOLE (no shard it could not read, no record left out because
 *   its body has not arrived, anywhere the read could not see, beyond a
 *   dream window's boundary too: `StorePreference.readWhole`) and CURRENT
 *   for the rule (nothing about the rule, and no partition, arrived since
 *   that read). In every other case nothing is added (fail closed): the
 *   whole write still lands where its privacy puts it, and the repair
 *   `rule-states-follow-rules` brings the state later.
 *
 * A read made here is current by being made now (the entity read is
 * re-stamped on every call: `store-entities.ts`); a viewed read (a dream
 * window) reads every state record beyond the boundary too
 * (`viewed-read.ts`). A `checked` entry is used only when its mark proves
 * that nothing about the rule, and no partition, arrived since
 * (`preferenceTouchedSince` answers `false`) and the mark is of the store
 * `configPath` names; otherwise the store is read afresh. A checked entry
 * whose read was not whole decides nothing, even when a fresh read would
 * be whole: it is what the caller wrote the rest of the write from.
 * `null`: nothing may be added.
 */
export function decidingEntry(
  id: string,
  configPath?: string,
  checked?: CheckedRuleEntry,
): StorePreference | null {
  const entry = currentEntry(id, configPath, checked);
  return entry !== undefined && entry.readWhole ? entry : null;
}

/**
 * Rule `id`'s entry from a read current for it: `checked` when its mark
 * proves it ({@link decidingEntry}), else a read made now. `undefined`
 * when the store holds no such rule or there is no store.
 */
export function currentEntry(
  id: string,
  configPath?: string,
  checked?: CheckedRuleEntry,
): StorePreference | undefined {
  if (checked !== undefined && checkedIsCurrent(id, configPath, checked)) return checked.entry;
  return readStoreEntities(configPath)?.preferences.get(id);
}

function checkedIsCurrent(id: string, configPath: string | undefined, checked: CheckedRuleEntry) {
  if (configuredStore(configPath)?.root !== checked.mark.root) return false;
  return preferenceTouchedSince(checked.mark, id) === false;
}

/**
 * Rule `id` as `shared` alone folds it (what the pages read), when the
 * store `configPath` names shows the rule as it exists now
 * ({@link shownNow}) and nothing marks it private, decided from an entry
 * that meets the invariant of {@link decidingEntry}; `null` otherwise, or
 * when there is no store: then nothing is added to `shared`.
 */
export function sharedRuleState(
  id: string,
  configPath?: string,
  checked?: CheckedRuleEntry,
): SharedRuleState | null {
  try {
    const entry = decidingEntry(id, configPath, checked);
    if (entry === null) return null;
    const whole = entry.state;
    if (isPrivateFrontmatter(whole.fields)) return null;
    if (!shownNow(whole, entry.privateRecordIds)) return null;
    const state = foldPreferences(
      whole.history.filter(
        (r) =>
          !entry.privateRecordIds.has(r.id) &&
          (r.kind !== PREFERENCE_SET_KIND || !valueCarriesPrivateRegion(r.body)),
      ),
    ).preferences.get(id);
    if (state === undefined || !state.exists || isPrivateFrontmatter(state.fields)) return null;
    const authorities: Record<string, Authority> = {};
    for (const name of PREFERENCE_STATE_FIELDS) {
      const winner = state.history.find((r) => r.id === state.fieldWinners[name]);
      const authority = winner === undefined ? null : preferenceRecordAuthority(winner);
      if (authority !== null) authorities[name] = authority;
    }
    return { fields: state.fields, authorities };
  } catch {
    return null;
  }
}

/**
 * Whether `state`, written at `authority`, says something `shared` does
 * not hold yet: another value, or the same value at a higher authority
 * than the one that holds it there (the owner's retirement of a rule an
 * agent retired already). A cleared `retired_at` is news to a rule that is
 * retired there whatever time it holds: it says the retirement is over.
 */
function differs(
  state: Readonly<Record<string, unknown>>,
  authority: Authority,
  shared: SharedRuleState,
): boolean {
  return Object.entries(state).some(([name, value]) => {
    if ((shared.fields[name] ?? null) !== value) return true;
    if (name === "retired_at" && value === null && shared.fields["status"] === "retired")
      return true;
    const held = shared.authorities[name];
    return held !== undefined && authorityRank(authority) > authorityRank(held);
  });
}

/** Whether `fields` reserve the rule as private, as a page's frontmatter does. */
function markedPrivate(fields: unknown): boolean {
  return (
    typeof fields === "object" &&
    fields !== null &&
    isPrivateFrontmatter(fields as Record<string, unknown>)
  );
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * The state of each preference record of `records`, placed in `shared`
 * when the rest of the write lands elsewhere: a state record with the
 * record's state fields at its authority when they change what `shared`
 * holds (`shared`, the rule's state there), a removal's tombstone as it is.
 */
function ruleStateRecords(
  records: ReadonlyArray<DualWriteRecord>,
  shared: SharedRuleState,
): DualWriteRecord[] {
  const out: DualWriteRecord[] = [];
  for (const record of records) {
    if (record.located !== undefined) continue;
    const preference = textOf(record.body["preference"]);
    const authority = record.body["authority"];
    if (preference === null || !isAuthority(authority)) continue;
    let body: Record<string, unknown>;
    if (record.kind === PREFERENCE_SET_KIND) {
      const fields = record.body["fields"];
      const state =
        typeof fields === "object" && fields !== null
          ? ruleStateFields(fields as Record<string, unknown>)
          : null;
      if (state === null || !differs(state, authority, shared)) continue;
      body = { authority, preference, fields: state, [STATE_ONLY_FIELD]: true };
    } else if (record.kind === PREFERENCE_REMOVE_KIND) {
      body = { authority, preference };
    } else {
      continue;
    }
    out.push({
      stream: "events",
      kind: record.kind,
      ...(record.agent !== undefined ? { agent: record.agent } : {}),
      scope: null,
      body,
      located: { partition: "shared", content: false, onlyIfApart: true },
    });
  }
  return out;
}

/**
 * `record`, a write of state fields alone, marked as one: it is no version of
 * the rule and no claim on it, and goes where the rest of its write goes.
 */
export function asStateRecord(record: DualWriteRecord): DualWriteRecord {
  return { ...record, body: { ...record.body, [STATE_ONLY_FIELD]: true } };
}

/**
 * `records` of one write of rule `id`, with the rule's state added for
 * `shared` ({@link ruleStateRecords}) when the rule is shown there and
 * the write may land in `private` (its own verdict, its words, or a
 * private operation running). The store is read only then. The state
 * goes first: each record of one write is stamped with a later clock
 * than the one before it (`store/appender.ts`), so the whole record
 * comes after its state and wins over it where both are read. `checked`:
 * see {@link sharedRuleState}.
 */
export function withRuleState(
  id: string,
  records: ReadonlyArray<DualWriteRecord>,
  configPath?: string,
  checked?: CheckedRuleEntry,
): DualWriteRecord[] {
  const mayBePrivate =
    activeOperationPrivate() ||
    records.some(
      (r) => r.located === undefined && (r.private === true || valueCarriesPrivateRegion(r.body)),
    );
  if (!mayBePrivate) return [...records];
  // A rule marked private (`visibility: private` and its kin) keeps
  // every change of it out of `shared`, its state too.
  if (records.some((r) => r.kind === PREFERENCE_SET_KIND && markedPrivate(r.body["fields"]))) {
    return [...records];
  }
  const shared = sharedRuleState(id, configPath, checked);
  return shared === null ? [...records] : [...ruleStateRecords(records, shared), ...records];
}
