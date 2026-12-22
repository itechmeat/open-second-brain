/**
 * The store side of rule subjects (`rule-subject.ts`): one read of what
 * the subject rules need (the subject, quarantine and strike records, the
 * rules, the pulse board's projects and the topics' project scopes) and
 * the writes of subject, quarantine and strike records.
 *
 * A subject record goes where its rule is shown (`rule-subject-place.ts`):
 * to `shared` for a rule the shared partition holds, however much private
 * history it has, so the pages and a machine without `private` read it;
 * to `private` for a rule that exists only there, so a private rule's
 * subject (which may name its project) never reaches `shared`. A rule not
 * yet in the store gets the partition of the operation, raised to
 * `private` when the text carries a `<private>` region.
 */

import {
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  type StorePartition,
} from "../store/constants.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import type { StoreRecord } from "../store/envelope.ts";
import { foldPreferences, type PreferenceState } from "../store/fold-preferences.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { configuredStore } from "../store/read/store-entities.ts";
import type { StoreInspection } from "../store/store-open.ts";
import { routeWrite } from "../store/store-write.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import { REPAIR_UNDO_KIND } from "../store/repair-records.ts";
import { subjectPlacement, type SubjectPlacement } from "./rule-subject-place.ts";
import {
  foldRuleSubjects,
  knownProjects,
  ruleStrikes,
  RULE_QUARANTINE_KIND,
  RULE_STRIKE_KIND,
  RULE_SUBJECT_KIND,
  type RuleStrike,
  type RuleSubject,
  type RuleSubjectInput,
} from "./rule-subject.ts";

/** The pulse board's stream and its project records (`pulse/constants.ts`). */
const PULSE_STREAM = "pulse";
const PULSE_PROJECT_KIND = "pulse-project";
const TOPICS_STREAM = "topics";

const EVENT_KINDS: ReadonlySet<string> = new Set([
  RULE_SUBJECT_KIND,
  RULE_QUARANTINE_KIND,
  RULE_STRIKE_KIND,
  PREFERENCE_SET_KIND,
  // A removed rule's tombstone: the rule is gone, not classified or checked.
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_EVIDENCE_KIND,
  // The owner's undo of a repair voids a subject the product wrote.
  REPAIR_UNDO_KIND,
]);

/** What one read of the store holds for the subject rules. */
export interface RuleSubjectRead {
  readonly store: StoreInspection;
  /** Every record read, from every partition the machine holds. */
  readonly records: ReadonlyArray<StoreRecord>;
  /** The ids of the records read from `private`. */
  readonly privateIds: ReadonlySet<string>;
  readonly subjects: ReadonlyMap<string, RuleSubject>;
  readonly prefs: ReadonlyMap<string, PreferenceState>;
  readonly strikes: ReadonlyArray<RuleStrike>;
  readonly projects: ReadonlySet<string>;
  /** Where each rule's subject records live, and what `shared` alone folds. */
  readonly placement: SubjectPlacement;
}

/**
 * Read the subject rules' records of `store`. For a caller below local
 * reach (`privateWithheld`) only `shared` is read: its rules, subjects,
 * strikes and projects are what a machine without `private` would fold, so
 * no answer, check or refusal it gets can name a private rule or project.
 */
export function readRuleSubjectsOf(store: StoreInspection): RuleSubjectRead {
  const records: StoreRecord[] = [];
  const privateIds = new Set<string>();
  const withheld = privateWithheld();
  for (const partition of store.partitions) {
    if (withheld && partition === "private") continue;
    const take = (list: ReadonlyArray<StoreRecord>): void => {
      for (const record of list) {
        records.push(record);
        if (partition === "private") privateIds.add(record.id);
      }
    };
    take(
      readStreamRecords(
        store.root,
        partition,
        { stream: "events" },
        {
          keep: (r) => EVENT_KINDS.has(r.kind),
        },
      ).records,
    );
    take(
      readStreamRecords(
        store.root,
        partition,
        { stream: PULSE_STREAM },
        {
          keep: (r) => r.kind === PULSE_PROJECT_KIND,
        },
      ).records,
    );
    take(
      readStreamRecords(
        store.root,
        partition,
        { stream: TOPICS_STREAM },
        {
          keep: (r) => typeof r.body["scope"] === "string",
        },
      ).records,
    );
  }
  const subjects = foldRuleSubjects(records);
  const prefs = foldPreferences(
    records.filter(
      (r) =>
        r.kind === PREFERENCE_SET_KIND ||
        r.kind === PREFERENCE_REMOVE_KIND ||
        r.kind === PREFERENCE_EVIDENCE_KIND ||
        r.kind === REPAIR_UNDO_KIND,
    ),
  ).preferences;
  return {
    store,
    records,
    privateIds,
    subjects,
    prefs,
    strikes: ruleStrikes(records),
    projects: knownProjects(records, subjects),
    placement: subjectPlacement(records, privateIds, prefs),
  };
}

/** The read of the configured store, or `null` when there is none. */
export function readRuleSubjects(configPath?: string): RuleSubjectRead | null {
  const store = configuredStore(configPath);
  return store === null ? null : readRuleSubjectsOf(store);
}

/**
 * The partition the records about rule `preference` go to: `shared` when
 * the shared partition holds the rule (the pages show it from there),
 * `private` when only `private` does; `null` when the read holds no
 * record of it.
 */
export function rulePartition(read: RuleSubjectRead, preference: string): StorePartition | null {
  return read.placement.partition(preference);
}

/**
 * The partition of a subject record of rule `preference`: the rule's,
 * except a project subject whose name only private sources hold, which
 * stays in `private`.
 */
export function subjectPartition(
  read: RuleSubjectRead,
  preference: string,
  subject: RuleSubjectInput,
): StorePartition | null {
  return read.placement.subjectPartition(preference, subject);
}

/** One subject-rule record to write. */
export interface RuleSubjectWrite {
  readonly kind: typeof RULE_SUBJECT_KIND | typeof RULE_QUARANTINE_KIND | typeof RULE_STRIKE_KIND;
  readonly body: Record<string, unknown>;
  /** The partition of the rule it concerns, when known. */
  readonly partition?: StorePartition | null;
  /** Raise to `private` (the rule's text carries a private region). */
  readonly private?: boolean;
  readonly agent?: string;
}

/**
 * Write subject-rule records: to the store on a store-only machine, and
 * as the phase 1 dual write beside nothing on an unswitched one.
 */
export function writeRuleSubjectRecords(
  writes: ReadonlyArray<RuleSubjectWrite>,
  context: { readonly vault?: string | null; readonly configPath?: string } = {},
): void {
  if (writes.length === 0) return;
  assertStoreNativeWrite(context);
  // One write per partition: an operation never mixes shared and private.
  const isPrivate = (w: RuleSubjectWrite): boolean =>
    w.private === true || w.partition === "private";
  const privateWrites = writes.filter(isPrivate);
  const sharedWrites = writes.filter((w) => !isPrivate(w));
  if (privateWrites.length > 0 && sharedWrites.length > 0) {
    writeRuleSubjectRecords(sharedWrites, context);
    writeRuleSubjectRecords(privateWrites, context);
    return;
  }
  routeWrite({
    legacy: () => null,
    store: () =>
      writes.map((w): DualWriteRecord => ({
        stream: "events",
        kind: w.kind,
        body: w.body,
        ...(w.agent !== undefined ? { agent: w.agent } : {}),
        ...(w.private === true ? { private: true } : {}),
        ...(w.private !== true && w.partition !== undefined && w.partition !== null
          ? { located: { partition: w.partition, content: true } }
          : {}),
      })),
    context: {
      ...(context.vault !== undefined ? { vault: context.vault } : {}),
      ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
    },
  });
}
