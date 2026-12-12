/**
 * Repair rule `rule-subjects-follow-rules`: a rule's subject lives where
 * the rule is shown (`brain/rule-subject-place.ts`).
 *
 * 2.6.3 wrote the subject of a rule to `private` whenever any version of
 * the rule sat there, while the pages read rules and their subjects from
 * `shared`. A long-lived brain holds most of its rules in both
 * partitions, so the subjects its repair and its agents' batches wrote
 * never reached About me or `rules.md`. This rule carries each such
 * subject to `shared`:
 *
 *  - a rule `shared` holds whose winning subject (the fold of every
 *    partition the machine holds) sits in `private` gets a copy of that
 *    subject in `shared`: the same answer (whom, the facet, the project),
 *    written with the product's authority and `moved: { authority, agent,
 *    at, repair? }`, the authority (an agent's or the product's), writer,
 *    time and repair provenance of the subject it copies. The subject
 *    folds rank the copy as that authority (`rule-subject.ts`
 *    `movedAuthority`), so it wins in `shared` exactly where the original
 *    wins in the whole store, and the owner's later classification beats
 *    it as it beats the original;
 *  - a quarantine that holds the original back from About me is copied
 *    beside it (`subject_key`: the repair key the subject copy carries),
 *    and a quarantine in `private` of a subject already in `shared` is
 *    copied naming that subject;
 *  - the owner's undo of the repair or of the agent batch that wrote the
 *    original takes the copy back too (`repairs/undo.ts` follows
 *    `moved.repair`), and the owner's undo of this rule takes back only
 *    the copies.
 *
 * It never copies:
 *
 *  - the owner's own classification (human authority): no product record
 *    carries the owner's authority, so the rule is left to the owner, who
 *    classifies it again (`o2b brain rules classify`), which now writes
 *    where the pages read; listed as the owner's work;
 *  - a project subject whose project's name only private records hold:
 *    the name stays out of `shared`, the rule stays unclassified on the
 *    pages, listed as the owner's work, and is carried once `shared`
 *    names the project (a pulse board project, a shared topic);
 *  - a subject whose record carries a `<private>` region, or of a rule
 *    that exists only in `private`.
 *
 * Mechanical and safe: it changes no answer, only where it is read.
 */

import {
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
} from "../../store/constants.ts";
import type { StoreRecord } from "../../store/envelope.ts";
import { valueCarriesPrivateRegion } from "../../store/private-region.ts";
import {
  foldRuleSubjects,
  movedAuthority,
  RULE_QUARANTINE_KIND,
  RULE_SUBJECT_KIND,
} from "../../brain/rule-subject.ts";
import { subjectPlacement } from "../../brain/rule-subject-place.ts";
import { PRODUCT_AUTHORITY, repairKey, repairOf, REPAIR_UNDO_KIND } from "../records.ts";
import type { PlannedRecord, RepairRule, Violation, WorkItem } from "../types.ts";
import { prefTarget } from "./rules-without-subject.ts";

export const RULE_SUBJECTS_FOLLOW_RULES_RULE = "rule-subjects-follow-rules";

const SINCE = "2.6.4";

/** What one violation asks for. */
type Need =
  | {
      readonly kind: "copy";
      readonly body: Readonly<Record<string, unknown>>;
      readonly quarantine: string | null;
    }
  | { readonly kind: "quarantine"; readonly subject: string; readonly reason: string }
  | { readonly kind: "owner"; readonly why: string };

const OWNER_HOLDS =
  "the owner's classification sits in private: classify the rule again to show it on the pages";
const NAME_WITHHELD =
  "its project's name is held only in private: it shows on the pages once shared names the project";

/** The original's provenance, as the copy keeps it. */
function provenanceOf(record: StoreRecord): Record<string, unknown> | null {
  const repair = repairOf(record);
  return repair === null
    ? null
    : { rule: repair.rule, version: repair.version, run: repair.run, key: repair.key };
}

export const ruleSubjectsFollowRulesRule: RepairRule = {
  id: RULE_SUBJECTS_FOLLOW_RULES_RULE,
  since: SINCE,
  scope: "shared-store",
  kind: "mechanical-safe",
  cost: "background",
  writes: { kinds: [RULE_SUBJECT_KIND, RULE_QUARANTINE_KIND], local: [] },
  after: [],
  reads: [
    {
      stream: "events",
      kinds: [
        PREFERENCE_SET_KIND,
        PREFERENCE_REMOVE_KIND,
        PREFERENCE_EVIDENCE_KIND,
        RULE_SUBJECT_KIND,
        RULE_QUARANTINE_KIND,
        REPAIR_UNDO_KIND,
      ],
    },
    { stream: "pulse", kinds: ["pulse-project"] },
    { stream: "topics", kinds: ["*"], keep: (r) => typeof r.body["scope"] === "string" },
  ],
  olderReaders:
    "a copy carries the product authority: 2.6.3 reads it as the weakest subject (the same answer, " +
    "beaten by any agent's or owner's subject) and ignores a copied hold; a release that knows " +
    "rule-subject but not the product authority rejects it as malformed and applies nothing; a " +
    "release before change about-me does not know the kinds and keeps the records",
  summary: "Subjects of shared rules that sat in private: carried to shared, where the pages read",
  detect(state) {
    const store = state.store;
    if (store === null) return [];
    const records = store.records;
    const placement = subjectPlacement(records, store.privateIds);
    const subjects = foldRuleSubjects(records);
    const byId = new Map<string, StoreRecord>();
    for (const r of records) if (r.kind === RULE_SUBJECT_KIND) byId.set(r.id, r);
    const out: Violation[] = [];
    for (const preference of [...subjects.keys()].toSorted()) {
      const subject = subjects.get(preference)!;
      if (!placement.shownShared(preference)) continue;
      const target = prefTarget(preference);
      if (store.exempt(RULE_SUBJECTS_FOLLOW_RULES_RULE, target)) continue;
      const winner = byId.get(subject.recordId);
      if (winner === undefined) continue;
      const shown = placement.sharedSubjects.get(preference);
      if (!store.privateIds.has(winner.id)) {
        // The subject is in `shared`; a quarantine of it may not be.
        if (subject.quarantine !== null && shown !== undefined && shown.quarantine === null) {
          out.push({
            target,
            partition: "shared",
            detail: {
              need: {
                kind: "quarantine",
                subject: winner.id,
                reason: placement.reasonFor(preference, subject.quarantine),
              } satisfies Need,
            },
          });
        }
        continue;
      }
      if (valueCarriesPrivateRegion(winner.body)) continue;
      if (subject.authority === "human") {
        out.push({
          target,
          partition: "shared",
          detail: { need: { kind: "owner", why: OWNER_HOLDS } satisfies Need },
        });
        continue;
      }
      if (
        subject.about === "project" &&
        subject.project !== null &&
        placement.projectWithheld(preference, subject.project)
      ) {
        out.push({
          target,
          partition: "private",
          detail: { need: { kind: "owner", why: NAME_WITHHELD } satisfies Need },
        });
        continue;
      }
      const authority = movedAuthority(winner) ?? winner.body["authority"];
      if (authority !== "agent" && authority !== PRODUCT_AUTHORITY) continue;
      const provenance = provenanceOf(winner);
      const body: Record<string, unknown> = {
        authority: PRODUCT_AUTHORITY,
        preference,
        about: subject.about,
        ...(subject.about === "person" ? { facet: subject.facet } : {}),
        ...(subject.about === "project" ? { project: subject.project } : {}),
        moved: {
          authority,
          agent: subject.agent,
          at: winner.hlc,
          ...(provenance !== null ? { repair: provenance } : {}),
        },
      };
      out.push({
        target,
        partition: "shared",
        detail: {
          need: {
            kind: "copy",
            body,
            quarantine:
              subject.quarantine === null
                ? null
                : placement.reasonFor(preference, subject.quarantine),
          } satisfies Need,
        },
      });
    }
    return out;
  },
  plan(violations) {
    const records: PlannedRecord[] = [];
    const work: WorkItem[] = [];
    for (const v of violations) {
      const need = v.detail["need"] as Need;
      const preference = v.target.slice("pref:".length);
      if (need.kind === "owner") {
        work.push({ target: v.target, who: "owner", why: need.why });
        continue;
      }
      if (need.kind === "quarantine") {
        records.push({
          target: v.target,
          partition: "shared",
          stream: "events",
          kind: RULE_QUARANTINE_KIND,
          body: {
            authority: PRODUCT_AUTHORITY,
            preference,
            subject: need.subject,
            reason: need.reason,
          },
        });
        continue;
      }
      records.push({
        target: v.target,
        partition: "shared",
        stream: "events",
        kind: RULE_SUBJECT_KIND,
        body: need.body,
      });
      if (need.quarantine !== null) {
        records.push({
          target: v.target,
          partition: "shared",
          stream: "events",
          kind: RULE_QUARANTINE_KIND,
          body: {
            authority: PRODUCT_AUTHORITY,
            preference,
            subject_key: repairKey(RULE_SUBJECTS_FOLLOW_RULES_RULE, v.target),
            reason: need.quarantine,
          },
        });
      }
    }
    return { records, moves: [], work };
  },
};
