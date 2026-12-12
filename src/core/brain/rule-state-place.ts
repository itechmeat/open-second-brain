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
 *  - a `preference-set` carrying only the rule's state fields
 *    ({@link PREFERENCE_STATE_FIELDS}: its status word and the times it
 *    became so), at the authority of the write, under the same rule id;
 *  - a removal's tombstone, which carries nothing but the rule's id.
 *
 * Neither carries words of the rule, a reason, a link, a scope or the id
 * of any private record: the rule's id is in `shared` already, and its
 * status and times are no text. Each is written only when the rest of
 * the write lands in `private` (`Located.onlyIfApart`,
 * `store/dual-write.ts`), and only for a rule `shared` shows; a rule
 * only `private` holds gets nothing in `shared`, and neither does a rule
 * whose fields reserve it as private (`visibility: private` and its kin):
 * the owner said it is private, so no change of it is added to `shared`.
 */

import { PREFERENCE_REMOVE_KIND, PREFERENCE_SET_KIND } from "../store/constants.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import type { StoreRecord } from "../store/envelope.ts";
import { foldPreferences, PREFERENCE_STATE_FIELDS } from "../store/fold-preferences.ts";
import { activeOperationPrivate } from "../store/operation-scope.ts";
import { isPrivateFrontmatter } from "../store/private-page.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import { readStoreEntities } from "../store/read/store-entities.ts";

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
 * left out. `null` when no state field is left, or no status.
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
  return "status" in out ? out : null;
}

/**
 * Whether `record` is a version of a rule the pages can show: a
 * `preference-set` read from `shared` that carries no `<private>` region.
 */
export function isShownVersion(record: StoreRecord, privateIds: ReadonlySet<string>): boolean {
  return (
    record.kind === PREFERENCE_SET_KIND &&
    !privateIds.has(record.id) &&
    !valueCarriesPrivateRegion(record.body)
  );
}

/**
 * The state fields of rule `id` as `shared` alone folds it (what the
 * pages read), when the store `configPath` names shows the rule there;
 * `null` when it does not, when there is no store, or when it cannot be
 * read: then nothing is added to `shared`, as before.
 */
export function sharedRuleState(
  id: string,
  configPath?: string,
): Readonly<Record<string, unknown>> | null {
  try {
    const entry = readStoreEntities(configPath)?.preferences.get(id);
    if (entry === undefined) return null;
    const shown = entry.state.history.filter((r) => isShownVersion(r, entry.privateRecordIds));
    if (shown.length === 0) return null;
    const state = foldPreferences(
      entry.state.history.filter(
        (r) =>
          !entry.privateRecordIds.has(r.id) &&
          (r.kind !== PREFERENCE_SET_KIND || !valueCarriesPrivateRegion(r.body)),
      ),
    ).preferences.get(id);
    return state !== undefined && state.exists ? state.fields : null;
  } catch {
    return null;
  }
}

/** Whether `state` says something `shared` does not hold yet. */
function differs(
  state: Readonly<Record<string, unknown>>,
  shared: Readonly<Record<string, unknown>>,
): boolean {
  return Object.entries(state).some(([name, value]) => (shared[name] ?? null) !== value);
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
 * when the rest of the write lands elsewhere: a `preference-set` with the
 * record's state fields at its authority when they change what `shared`
 * holds (`shared`, the rule's state there), a removal's tombstone as it is.
 */
export function ruleStateRecords(
  records: ReadonlyArray<DualWriteRecord>,
  shared: Readonly<Record<string, unknown>>,
): DualWriteRecord[] {
  const out: DualWriteRecord[] = [];
  for (const record of records) {
    if (record.located !== undefined) continue;
    const preference = textOf(record.body["preference"]);
    const authority = record.body["authority"];
    if (preference === null || typeof authority !== "string") continue;
    let body: Record<string, unknown>;
    if (record.kind === PREFERENCE_SET_KIND) {
      const fields = record.body["fields"];
      const state =
        typeof fields === "object" && fields !== null
          ? ruleStateFields(fields as Record<string, unknown>)
          : null;
      if (state === null || !differs(state, shared)) continue;
      body = { authority, preference, fields: state };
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
 * `records` of one write of rule `id`, with the rule's state added for
 * `shared` ({@link ruleStateRecords}) when the rule is shown there and
 * the write may land in `private` (its own verdict, its words, or a
 * private operation running). The store is read only then.
 */
export function withRuleState(
  id: string,
  records: ReadonlyArray<DualWriteRecord>,
  configPath?: string,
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
  const shared = sharedRuleState(id, configPath);
  return shared === null ? [...records] : [...records, ...ruleStateRecords(records, shared)];
}
