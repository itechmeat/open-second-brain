/**
 * Repair rule `rule-states-follow-rules`: a rule's state lives where the
 * rule is shown (`brain/rule-state-place.ts`).
 *
 * Up to 2.6.4 a rule with any record in `private` (the private history a
 * long-lived brain gathers beside the shared version) was retired,
 * confirmed or restored in `private` whole, while the pages read rules
 * from `shared`. So a retired rule stayed on the Rules page under "Not
 * yet classified" for good (classification reads the whole store, sees it
 * retired and never offers it), and the page counted more rules than the
 * status count. This rule carries each such state to `shared`:
 *
 *  - a rule `shared` shows as it exists now (`shownNow`) gets, for each
 *    state field (`PREFERENCE_STATE_FIELDS`: the status word and the
 *    times it became so) whose value in the whole store (the fold of
 *    every partition the machine holds) differs from its value in
 *    `shared` and whose deciding record sits in `private`, a state copy
 *    in `shared`: one `preference-set` per deciding record, with only the
 *    differing fields that record decides, written with the product's
 *    authority and `moved: { authority, agent, at, device }`, the
 *    authority, writer, clock and device of the record it copies. The
 *    preference fold ranks the copy as that authority at that record's
 *    place, just before it (`store/fold-preferences.ts`), so it wins in
 *    `shared` exactly where the original wins in the whole store, a
 *    record that beat the original beats it, and it never says the rule
 *    exists;
 *  - the owner's undo of this rule voids the copies (`repairs/undo.ts`),
 *    and the preference fold reads a voided copy as never written.
 *
 * It never copies:
 *
 *  - the owner's own change (human authority): no product record carries
 *    the owner's authority, so the rule is left to the owner, listed as
 *    the owner's work; a retirement is made again by deleting the rule's
 *    line from `rules.md` or About me, which writes where the pages read;
 *  - a removal (a rule forgotten in `private` that `shared` still shows,
 *    also when a rule only `private` holds reuses its id since): a repair
 *    writes no tombstone, so it is listed as the owner's work;
 *  - a state a stronger record in `shared` holds: a copy there already and
 *    still not read is not written again, and the rule is listed as the
 *    owner's work;
 *  - anything of a rule that exists only in `private`, or of a rule whose
 *    fields reserve it as private (`visibility: private` and its kin);
 *  - a value that is no status word or time (`ruleStateFields`): the rule
 *    is listed as the owner's work.
 *
 * Words in the record a state comes from (a `<private>` region in its
 * reason or in the rule's text) keep nothing back: privacy is judged on
 * what is copied, the state alone, and on the rule (the two exclusions
 * above).
 *
 * Nothing private reaches `shared`: the copy names the rule's id, which
 * `shared` already holds, its status word, its times, the name of the
 * writer and the clock of the record it copies; no words of the rule, no
 * reason, no link, no scope, no record id. The owner's work is listed
 * after the targets the rule repairs, so the per-pass target limit never
 * leaves those behind it.
 *
 * Mechanical and safe: it changes no state, only where it is read.
 */

import {
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
} from "../../store/constants.ts";
import { canonicalBodyText, type StoreRecord } from "../../store-engine/index.ts";
import {
  foldPreferences,
  PREFERENCE_STATE_FIELDS,
  preferenceRecordAuthority,
  type PreferenceState,
} from "../../store/fold-preferences.ts";
import { isPrivateFrontmatter } from "../../store/private-page.ts";
import { valueCarriesPrivateRegion } from "../../store/private-region.ts";
import { isShownVersion, ruleStateFields, shownNow } from "../../rules/rule-state-place.ts";
import { PRODUCT_AUTHORITY, REPAIR_UNDO_KIND } from "../../store/repair-records.ts";
import type { PlannedRecord, RepairRule, Violation, WorkItem } from "../types.ts";
import { prefTarget } from "./rules-without-subject.ts";

export const RULE_STATES_FOLLOW_RULES_RULE = "rule-states-follow-rules";

const SINCE = "2.7.0";

/** What one violation asks for. */
type Need =
  | { readonly kind: "copy"; readonly bodies: ReadonlyArray<Readonly<Record<string, unknown>>> }
  | { readonly kind: "owner"; readonly why: string };

const OWNER_RETIRED =
  "you retired this rule yourself and the retirement sits in private: delete its line from rules.md to retire it where the pages read";
const OWNER_CHANGED =
  "you changed this rule's state yourself and the change sits in private: no product record carries your authority";
const UNCOPIED =
  "this rule's state in private holds a value a repair does not copy: change the rule's state again to write it where the pages read";
const OUTRANKED =
  "a stronger record where the pages read holds this rule's state: change the rule's state again to write it there";
const FORGOTTEN =
  "this rule was forgotten in private and the pages still show it: a repair never forgets anything";

/** The state fields a retirement of the owner's holds against every weaker record. */
const RETIREMENT = new Set<string>(["status", "retired_at"]);

/** Whether `record` is the state copy `body` would write: of the same record, with the same fields. */
function isSameCopy(record: StoreRecord, body: Readonly<Record<string, unknown>>): boolean {
  const what = ({ authority, moved, fields }: Readonly<Record<string, unknown>>): string =>
    canonicalBodyText({
      authority: authority ?? null,
      moved: moved ?? null,
      fields: fields ?? null,
    });
  return what(record.body) === what(body);
}

/** The records the pages fold: `shared`, without a rule version that carries a `<private>` region. */
function pageRecords(
  records: ReadonlyArray<StoreRecord>,
  privateIds: ReadonlySet<string>,
): StoreRecord[] {
  return records.filter(
    (r) =>
      !privateIds.has(r.id) &&
      (r.kind !== PREFERENCE_SET_KIND || !valueCarriesPrivateRegion(r.body)),
  );
}

/**
 * Whether a removal read from `private` ended the rule as `shared` shows
 * it: one comes after the last version of it the pages can show, and
 * `shared` holds no removal of its own after that version.
 */
function forgottenInPrivate(state: PreferenceState, privateIds: ReadonlySet<string>): boolean {
  const last = state.history.findLastIndex((r) => isShownVersion(r, privateIds));
  if (last < 0) return false;
  const after = state.history.slice(last + 1).filter((r) => r.kind === PREFERENCE_REMOVE_KIND);
  return after.some((r) => privateIds.has(r.id)) && !after.some((r) => !privateIds.has(r.id));
}

/** Whether the owner's own record retired the rule `state` folds. */
function ownerRetired(state: PreferenceState): boolean {
  if (state.fields["status"] !== "retired") return false;
  const winner = state.history.find((r) => r.id === state.fieldWinners["status"]);
  return winner !== undefined && preferenceRecordAuthority(winner) === "human";
}

/** Violations in target order. */
function byTarget(a: Violation, b: Violation): number {
  return a.target < b.target ? -1 : a.target > b.target ? 1 : 0;
}

export const ruleStatesFollowRulesRule: RepairRule = {
  id: RULE_STATES_FOLLOW_RULES_RULE,
  since: SINCE,
  scope: "shared-store",
  kind: "mechanical-safe",
  cost: "background",
  writes: { kinds: [PREFERENCE_SET_KIND], local: [] },
  after: [],
  reads: [
    {
      stream: "events",
      kinds: [
        PREFERENCE_SET_KIND,
        PREFERENCE_REMOVE_KIND,
        PREFERENCE_EVIDENCE_KIND,
        REPAIR_UNDO_KIND,
      ],
    },
  ],
  olderReaders:
    "a copy carries the product authority, which a preference fold that does not know state " +
    "copies (2.6.4 and earlier) rejects as malformed: an older machine applies nothing and " +
    "keeps showing the rule as it did",
  summary: "States of shared rules that sat in private: carried to shared, where the pages read",
  detect(state) {
    const store = state.store;
    if (store === null) return [];
    const whole = foldPreferences(store.records).preferences;
    const shown = foldPreferences(pageRecords(store.records, store.privateIds)).preferences;
    const out: Violation[] = [];
    // The owner's work comes after every target a pass can repair.
    const owner: Violation[] = [];
    for (const [preference, all] of whole) {
      const page = shown.get(preference);
      if (page === undefined || !page.exists) continue;
      const target = prefTarget(preference);
      if (store.exempt(RULE_STATES_FOLLOW_RULES_RULE, target)) continue;
      if (!shownNow(all, store.privateIds)) {
        // The pages still show a rule that a removal in `private` ended:
        // forgotten there, maybe reused since by a rule only `private` holds.
        if (forgottenInPrivate(all, store.privateIds)) {
          owner.push({
            target,
            partition: "shared",
            detail: { need: { kind: "owner", why: FORGOTTEN } satisfies Need },
          });
        }
        continue;
      }
      // A rule marked private stays as it is: nothing of it is added to `shared`.
      if (isPrivateFrontmatter(all.fields) || isPrivateFrontmatter(page.fields)) continue;
      // The deciding records in `private` of each state field `shared` holds otherwise.
      const decided = new Map<string, string[]>();
      for (const name of PREFERENCE_STATE_FIELDS) {
        if ((all.fields[name] ?? null) === (page.fields[name] ?? null)) continue;
        const winner = all.fieldWinners[name];
        if (winner === undefined || !store.privateIds.has(winner)) continue;
        decided.set(winner, [...(decided.get(winner) ?? []), name]);
      }
      const bodies: Array<Record<string, unknown>> = [];
      let ownerWhy: string | null = null;
      for (const [id, names] of decided) {
        const winner = all.history.find((r) => r.id === id);
        const authority = winner === undefined ? null : preferenceRecordAuthority(winner);
        if (authority === "human") {
          ownerWhy ??= all.fields["status"] === "retired" ? OWNER_RETIRED : OWNER_CHANGED;
          continue;
        }
        const fields = winner?.body["fields"];
        const carried =
          typeof fields === "object" && fields !== null
            ? ruleStateFields(fields as Record<string, unknown>)
            : null;
        // The owner's own retirement in `shared` ends only with a record of
        // the owner's, which no copy can be: it would be written and change
        // nothing, on every pass again.
        if (names.some((name) => RETIREMENT.has(name)) && ownerRetired(page)) {
          ownerWhy ??= OWNER_CHANGED;
          continue;
        }
        const copied: Record<string, unknown> = {};
        for (const name of names)
          if (carried !== null && name in carried) copied[name] = carried[name];
        // A deadline or a retirement time is read from the record that
        // decided the status (`fold-preferences.ts`), so it goes with it.
        if (
          carried !== null &&
          Object.keys(copied).length > 0 &&
          carried["status"] === all.fields["status"]
        ) {
          copied["status"] = carried["status"];
        }
        const body =
          winner === undefined || authority === null || Object.keys(copied).length === 0
            ? null
            : {
                authority: PRODUCT_AUTHORITY,
                preference,
                fields: copied,
                moved: { authority, agent: winner.agent, at: winner.hlc, device: winner.device },
              };
        // Privacy is judged on what is copied: the state alone, never the
        // record's words, so a `<private>` region in its reason or in the
        // rule's text keeps nothing back. A state the copy cannot carry
        // (a value that is no status or time, a copy that would still hold
        // a region) is left to the owner, never dropped without a word.
        if (body === null || valueCarriesPrivateRegion(body)) {
          ownerWhy ??= UNCOPIED;
          continue;
        }
        // `shared` holds this very copy and still reads the state otherwise:
        // the same copy again would change nothing, on every pass.
        if (page.history.some((r) => isSameCopy(r, body))) {
          ownerWhy ??= OUTRANKED;
          continue;
        }
        bodies.push(body);
        if (Object.keys(copied).length < names.length) ownerWhy ??= UNCOPIED;
      }
      if (bodies.length > 0) {
        out.push({
          target,
          partition: "shared",
          detail: { need: { kind: "copy", bodies } satisfies Need },
        });
      }
      if (ownerWhy !== null) {
        owner.push({
          target,
          partition: "shared",
          detail: { need: { kind: "owner", why: ownerWhy } satisfies Need },
        });
      }
    }
    return [...out.toSorted(byTarget), ...owner.toSorted(byTarget)];
  },
  plan(violations) {
    const records: PlannedRecord[] = [];
    const work: WorkItem[] = [];
    for (const v of violations) {
      const need = v.detail["need"] as Need;
      if (need.kind === "owner") {
        work.push({ target: v.target, who: "owner", why: need.why });
        continue;
      }
      for (const body of need.bodies) {
        records.push({
          target: v.target,
          partition: "shared",
          stream: "events",
          kind: PREFERENCE_SET_KIND,
          body,
        });
      }
    }
    return { records, moves: [], work };
  },
};
