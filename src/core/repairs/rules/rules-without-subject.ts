/**
 * Repair rule `rules-without-subject`: every confirmed rule says whom it
 * is about (`brain/rule-subject.ts`). A release before change about-me
 * wrote rules with no subject; they are the pending work of this rule.
 *
 * Semantic, with a mechanical pre-filter:
 *
 *  - the pre-filter classifies, with the product's authority, only what is
 *    certain by shape: a rule that names exactly one project this store
 *    knows (a pulse board project, a topic's project, a project another
 *    rule names) is about that project; a rule that names none and holds
 *    machine text (a link, a path, a branch, a repository, a command line,
 *    a version, a file name: the shapes that refuse a person write) is
 *    about the environment. It never classifies a rule as about the
 *    person, never a rule whose words the owner wrote (human authority on
 *    its principle), and never a rule that names two projects;
 *  - everything else waits for agents, in bounded batches through
 *    `brain_rules` (`repairs/batches.ts`), with the agent's authority and
 *    this rule's provenance.
 *
 * A subject the product wrote is the weakest: an agent's or the owner's
 * classification replaces it. The owner's undo voids it and exempts the
 * rule from this repair (and from the agents' queue).
 */

import { PREFERENCE_REMOVE_KIND, PREFERENCE_SET_KIND } from "../../store/constants.ts";
import { ownerWordsOf } from "../../rules/rule-classify.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import { foldPreferences, type PreferenceState } from "../../store/fold-preferences.ts";
import {
  foldRuleSubjects,
  knownProjects,
  namedProject,
  personRuleProblem,
  RULE_QUARANTINE_KIND,
  RULE_SUBJECT_KIND,
} from "../../rules/rule-subject.ts";
import { subjectPlacement } from "../../rules/rule-subject-place.ts";
import { PRODUCT_AUTHORITY, REPAIR_UNDO_KIND } from "../../store/repair-records.ts";
import type { PlannedRecord, RepairRule, Violation, WorkItem } from "../types.ts";

export const RULES_WITHOUT_SUBJECT_RULE = "rules-without-subject";

/** The target of a rule: `pref:<id>`. */
export function prefTarget(preference: string): string {
  return `pref:${preference}`;
}

/** What the pre-filter decides for one rule, or `null` when agents must judge it. */
export type PrefilterVerdict =
  | { readonly about: "project"; readonly project: string }
  | { readonly about: "environment" };

function principleOf(state: PreferenceState): string {
  const p = state.fields["principle"];
  return typeof p === "string" ? p : "";
}

function scopeOf(state: PreferenceState): string {
  const s = state.fields["scope"];
  return typeof s === "string" ? s : "";
}

/**
 * Every known project the text names by its whole name. A name found is
 * blanked out of the text before the next is looked for, so a project
 * whose name holds another's ("atlas-server" and "atlas") is named once,
 * and the shorter name counts only where it stands by itself.
 */
function projectsNamed(text: string, projects: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  let rest = text;
  let left = [...projects];
  for (;;) {
    const name = namedProject(rest, left);
    if (name === null) return out;
    out.push(name);
    left = left.filter((p) => p !== name);
    rest = rest.replace(new RegExp(name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), " ");
  }
}

/** The pre-filter's verdict for a rule's words. */
export function prefilter(
  principle: string,
  scope: string,
  projects: ReadonlyArray<string>,
): PrefilterVerdict | null {
  const text = [principle, scope].filter((t) => t.trim() !== "").join("\n");
  if (text.trim() === "") return null;
  const named = projectsNamed(text, projects);
  if (named.length === 1) return { about: "project", project: named[0]! };
  if (named.length > 1) return null;
  // No project named: machine text only is certain (the shapes of the person check).
  return personRuleProblem([text], null, []) !== null ? { about: "environment" } : null;
}

/**
 * The pre-filter's verdict on a rule as it stands: none for a rule whose
 * words the owner wrote (no product verdict is put on the owner's words;
 * agents classify it), else {@link prefilter}. The worker and the agents'
 * batches use this one test, so a rule the worker leaves is offered.
 */
export function prefilterOf(
  state: PreferenceState,
  projects: ReadonlyArray<string>,
): PrefilterVerdict | null {
  return ownerWordsOf(state) ? null : prefilter(principleOf(state), scopeOf(state), projects);
}

export const rulesWithoutSubjectRule: RepairRule = {
  id: RULES_WITHOUT_SUBJECT_RULE,
  since: "2.6.3",
  scope: "both-stores",
  kind: "semantic",
  cost: "agent",
  writes: { kinds: [RULE_SUBJECT_KIND], local: [] },
  after: [],
  reads: [
    {
      stream: "events",
      kinds: [
        PREFERENCE_SET_KIND,
        PREFERENCE_REMOVE_KIND,
        RULE_SUBJECT_KIND,
        RULE_QUARANTINE_KIND,
        REPAIR_UNDO_KIND,
      ],
    },
    { stream: "pulse", kinds: ["pulse-project"] },
    { stream: "topics", kinds: ["*"] },
  ],
  olderReaders:
    "rule-subject is unknown to a release before change about-me, which keeps the record and " +
    "leaves it alone; a release that knows the kind but not the product authority rejects the " +
    "record as malformed and applies nothing",
  summary:
    "Confirmed rules with no subject: certain ones classified by shape, the rest offered to agents",
  detect(state) {
    const store = state.store;
    if (store === null) return [];
    const subjects = foldRuleSubjects(store.records);
    // A removed rule (its tombstone wins) is not classified.
    const prefs = foldPreferences(
      store.records.filter(
        (r) =>
          r.kind === PREFERENCE_SET_KIND ||
          r.kind === PREFERENCE_REMOVE_KIND ||
          r.kind === REPAIR_UNDO_KIND,
      ),
    ).preferences;
    const projects = [...knownProjects(store.records, subjects)];
    // A subject goes where its rule is shown (`brain/rule-subject-place.ts`).
    const placement = subjectPlacement(store.records, store.privateIds, prefs);
    const out: Violation[] = [];
    for (const state0 of [...prefs.values()].toSorted((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    )) {
      if (!state0.exists || state0.fields["status"] !== "confirmed") continue;
      if (subjects.has(state0.id)) continue;
      const target = prefTarget(state0.id);
      if (store.exempt(RULES_WITHOUT_SUBJECT_RULE, target)) continue;
      const verdict = prefilterOf(state0, projects);
      const partition =
        (verdict === null
          ? placement.partition(state0.id)
          : placement.subjectPartition(state0.id, verdict)) ?? "shared";
      out.push({
        target,
        partition,
        detail: { preference: state0.id, verdict },
      });
    }
    // What the pre-filter can classify comes first, so the cap of a pass
    // never leaves it behind rules that wait for agents.
    return [
      ...out.filter((v) => v.detail["verdict"] !== null),
      ...out.filter((v) => v.detail["verdict"] === null),
    ];
  },
  plan(violations) {
    const records: PlannedRecord[] = [];
    const work: WorkItem[] = [];
    for (const v of violations) {
      const verdict = v.detail["verdict"] as PrefilterVerdict | null;
      const preference = String(v.detail["preference"]);
      if (verdict === null) {
        work.push({ target: v.target, who: "agent", why: "needs a reading of the rule's meaning" });
        continue;
      }
      records.push({
        target: v.target,
        partition: v.partition ?? "shared",
        stream: "events",
        kind: RULE_SUBJECT_KIND,
        body: {
          authority: PRODUCT_AUTHORITY,
          preference,
          about: verdict.about,
          ...(verdict.about === "project" ? { project: verdict.project } : {}),
        },
      });
    }
    return { records, moves: [], work };
  },
};
