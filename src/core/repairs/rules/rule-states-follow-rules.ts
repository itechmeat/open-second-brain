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
 *  - a rule `shared` shows whose status in the whole store (the fold of
 *    every partition the machine holds) differs from its status in
 *    `shared`, and whose deciding record sits in `private`, gets a state
 *    copy in `shared`: a `preference-set` with only the state fields of
 *    that record (`PREFERENCE_STATE_FIELDS`: the status word and the
 *    times it became so), written with the product's authority and
 *    `moved: { authority, agent, at }`, the authority, writer and clock of
 *    the record it copies. The preference fold ranks the copy as that
 *    authority at that clock, just after it (`store/fold-preferences.ts`),
 *    so it wins in `shared` exactly where the original wins in the whole
 *    store, and a change stamped later, wherever it arrives from, beats
 *    both;
 *  - the owner's undo of this rule voids the copies (`repairs/undo.ts`),
 *    and the preference fold reads a voided copy as never written.
 *
 * It never copies:
 *
 *  - the owner's own change (human authority): no product record carries
 *    the owner's authority, so the rule is left to the owner, listed as
 *    the owner's work; a retirement is made again by deleting the rule's
 *    line from `rules.md` or About me, which writes where the pages read;
 *  - a removal (a rule forgotten in `private` that `shared` still shows):
 *    a repair writes no tombstone, so it is listed as the owner's work;
 *  - anything of a rule that exists only in `private`, or of a rule whose
 *    fields reserve it as private (`visibility: private` and its kin).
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
import type { StoreRecord } from "../../store/envelope.ts";
import { foldPreferences, preferenceRecordAuthority } from "../../store/fold-preferences.ts";
import { isPrivateFrontmatter } from "../../store/private-page.ts";
import { valueCarriesPrivateRegion } from "../../store/private-region.ts";
import { isShownVersion, ruleStateFields } from "../../brain/rule-state-place.ts";
import { PRODUCT_AUTHORITY, REPAIR_UNDO_KIND } from "../records.ts";
import type { PlannedRecord, RepairRule, Violation, WorkItem } from "../types.ts";
import { prefTarget } from "./rules-without-subject.ts";

export const RULE_STATES_FOLLOW_RULES_RULE = "rule-states-follow-rules";

const SINCE = "2.6.4";

/** What one violation asks for. */
type Need =
  | { readonly kind: "copy"; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: "owner"; readonly why: string };

const OWNER_RETIRED =
  "you retired this rule yourself and the retirement sits in private: delete its line from rules.md to retire it where the pages read";
const OWNER_CHANGED =
  "you changed this rule's state yourself and the change sits in private: no product record carries your authority";
const FORGOTTEN =
  "this rule was forgotten in private and the pages still show it: a repair never forgets anything";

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
      if (!all.history.some((r) => isShownVersion(r, store.privateIds))) continue;
      const target = prefTarget(preference);
      if (store.exempt(RULE_STATES_FOLLOW_RULES_RULE, target)) continue;
      if (all.removed) {
        const winner = all.history.find((r) => r.id === all.existenceWinner);
        if (winner !== undefined && store.privateIds.has(winner.id)) {
          owner.push({
            target,
            partition: "shared",
            detail: { need: { kind: "owner", why: FORGOTTEN } satisfies Need },
          });
        }
        continue;
      }
      // A rule marked private stays as it is: nothing of it is added to `shared`.
      if (isPrivateFrontmatter(all.fields)) continue;
      const status = all.fields["status"];
      if (status === page.fields["status"]) continue;
      const winner = all.history.find((r) => r.id === all.fieldWinners["status"]);
      if (winner === undefined || !store.privateIds.has(winner.id)) continue;
      const fields = winner.body["fields"];
      const copied =
        typeof fields === "object" && fields !== null
          ? ruleStateFields(fields as Record<string, unknown>)
          : null;
      if (copied === null || copied["status"] !== status) continue;
      const authority = preferenceRecordAuthority(winner);
      if (authority === null) continue;
      if (authority === "human") {
        owner.push({
          target,
          partition: "shared",
          detail: {
            need: {
              kind: "owner",
              why: status === "retired" ? OWNER_RETIRED : OWNER_CHANGED,
            } satisfies Need,
          },
        });
        continue;
      }
      out.push({
        target,
        partition: "shared",
        detail: {
          need: {
            kind: "copy",
            body: {
              authority: PRODUCT_AUTHORITY,
              preference,
              fields: copied,
              moved: { authority, agent: winner.agent, at: winner.hlc },
            },
          } satisfies Need,
        },
      });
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
      records.push({
        target: v.target,
        partition: "shared",
        stream: "events",
        kind: PREFERENCE_SET_KIND,
        body: need.body,
      });
    }
    return { records, moves: [], work };
  },
};
