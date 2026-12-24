/**
 * Repair rule `topics-by-project` (change topics-by-project, advice
 * section 6): the topics an earlier release made (the first batch, built
 * from the old knowledge when topics came) join the project their records
 * name, and a topic nobody touched in the quiet period reads as dormant.
 *
 * Mechanical, on the topic fold and the records the topics hold:
 *
 *  - **Project.** A topic of the personal scope that the owner did not
 *    create, whose held records name exactly one project, by at least two
 *    of them (or by its only record), gets that project
 *    (`topic-project`). A shared topic reads only the shared records its
 *    shared records hold (a private assignment counts for nothing), so
 *    nothing private reaches a shared record and a machine without the
 *    private partition decides alike.
 *    A record that names no project counts for nothing; two projects
 *    named leave the topic as it is.
 *  - **A shared topic from shared records.** Whether a shared topic was
 *    merged away, its scope, its activity (so the day it went quiet) and
 *    its owner's status come from the shared topic records alone: a
 *    private record attached to a shared topic neither reaches a shared
 *    repair record nor makes a machine decide otherwise than one without
 *    the private partition.
 *  - **Dormant.** An active topic with no topic record inside the quiet
 *    period (`topics.quiet_days`, 30 days by default), whose status the
 *    owner never set, is marked dormant (`topic-dormant`). It is not
 *    closed, not deleted and not hidden: its page and its hub say
 *    Dormant, routing and the session start leave it out, and it wakes as
 *    soon as a record is attached to it or any other topic record of it
 *    comes later (`brain_note` with `topic`, an assignment, a status):
 *    later than the newest activity the pass saw (`seen`, a full clock),
 *    so a record attached between the pass's look and its mark, or one
 *    synced in after the mark, wakes it too.
 *    Quiet again after it woke, it is marked again.
 *
 * Merges are never made here: small topics of one project that look like
 * one are asked about in the nightly queue (`topic-same`, which admits a
 * dormant topic too), and only a person or an agent merges.
 *
 * The targets are `topic-project:<id>` and `topic-dormant:<id>`, so the
 * owner can undo either alone. The owner's undo voids the repair records
 * it sees; a copy another machine made before the two synced and that
 * comes in later is taken back by the next pass, with a topic `undo` of
 * the weakest authority (`model`), since the topic fold reads only the
 * topics stream and never the exemption. Both kinds go to the `topics` stream in the
 * topic's own partition, with the product's authority; a release before
 * this change skips both kinds, as it skips every kind its topic fold
 * does not know.
 */

import { compareCodeUnits } from "../../store/compare.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import { foldSettings, settingValue } from "../../store/fold-settings.ts";
import { SETTING_TOPIC_QUIET_DAYS } from "../../store/constants.ts";
import { recordProjectOf } from "../../brain/record-origin.ts";
import {
  TOPIC_CREATE_KIND,
  TOPIC_DORMANT_KIND,
  TOPIC_PERSONAL_SCOPE,
  TOPIC_PROJECT_KIND,
  TOPIC_STATUS_KIND,
  TOPIC_UNDO_KIND,
} from "../../topics/constants.ts";
import { foldTopics, topicOfRecord } from "../../topics/fold.ts";
import { isTopicRecordKind } from "../../topics/records.ts";
import { PRODUCT_AUTHORITY, REPAIR_UNDO_KIND, repairOf } from "../../store/repair-records.ts";
import type { PlannedRecord, RepairRule, Violation } from "../types.ts";

export const TOPICS_BY_PROJECT_RULE = "topics-by-project";

const DAY_MS = 86_400_000;
/** The quiet period when no setting names one. */
const DEFAULT_QUIET_DAYS = 30;

/** The target of a topic's project. */
export function topicProjectTarget(topic: string): string {
  return `topic-project:${topic}`;
}

/** The target of a topic's dormancy. */
export function topicDormantTarget(topic: string): string {
  return `topic-dormant:${topic}`;
}

function obj(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The project a held record names: a note's or a decision's body, a signal's frontmatter. */
function recordProject(record: StoreRecord): string | null {
  if (record.kind === "log-event") return recordProjectOf(obj(record.body["body"])["project"]);
  if (record.kind === "signal") return recordProjectOf(obj(record.body["frontmatter"])["project"]);
  return null;
}

function quietDaysOf(records: ReadonlyArray<StoreRecord>): number {
  const value = settingValue(
    foldSettings(records.filter((r) => r.kind.startsWith("setting-"))),
    SETTING_TOPIC_QUIET_DAYS,
  );
  return typeof value === "number" && value > 0 ? value : DEFAULT_QUIET_DAYS;
}

/** The target a repair record names in its provenance, or `null`. */
function repairTarget(record: StoreRecord): string | null {
  const target = obj(record.body["repair"])["target"];
  return typeof target === "string" && target !== "" ? target : null;
}

export const topicsByProjectRule: RepairRule = {
  id: TOPICS_BY_PROJECT_RULE,
  since: "2.6.3",
  scope: "both-stores",
  kind: "mechanical-safe",
  cost: "background",
  writes: { kinds: [TOPIC_PROJECT_KIND, TOPIC_DORMANT_KIND, TOPIC_UNDO_KIND], local: [] },
  after: [],
  // A topic goes quiet with time alone: an unchanged store is looked at
  // again a day after the last pass, so the quiet period is never missed
  // by more than a day.
  recheckMs: DAY_MS,
  reads: [
    { stream: "topics", kinds: ["*"] },
    // Only the notes a topic holds: a log of years holds far more.
    { stream: "log", kinds: ["log-event"], held: true },
    { stream: "events", kinds: ["signal", REPAIR_UNDO_KIND] },
    { stream: "settings", kinds: ["setting-set", "setting-unset", "setting-entry"] },
  ],
  olderReaders:
    "topic-project and topic-dormant are kinds a topic fold before this change skips, as it " +
    "skips every kind it does not know; their product authority is none of the format's, so a " +
    "register that read them would reject them as malformed",
  summary:
    "Topics join the project their records name, and a topic quiet past the quiet period reads as dormant",
  detect(state) {
    const store = state.store;
    if (store === null) return [];
    // The fold reads only topic records; the notes it is handed would be
    // sorted and skipped, at the cost of a copy of every held note.
    const topicRecords = store.records.filter(
      (r) =>
        isTopicRecordKind(r.kind) || r.kind === TOPIC_PROJECT_KIND || r.kind === TOPIC_DORMANT_KIND,
    );
    const fold = foldTopics(topicRecords, { privateIds: store.privateIds });
    // A shared topic's project rests on shared records alone: the shared
    // notes its shared records hold, so a machine without the private
    // partition decides alike and nothing private shapes a shared record.
    const sharedFold = foldTopics(topicRecords.filter((r) => !store.privateIds.has(r.id)));
    type Tally = { projects: Map<string, number>; held: number };
    const count = (tallies: Map<string, Tally>, topic: string, project: string | null): void => {
      const tally = tallies.get(topic) ?? { projects: new Map(), held: 0 };
      tally.held += 1;
      if (project !== null) tally.projects.set(project, (tally.projects.get(project) ?? 0) + 1);
      tallies.set(topic, tally);
    };
    // The projects the records each topic holds name: every record (for a
    // private topic) and the shared ones (for a shared topic).
    const allTallies = new Map<string, Tally>();
    const sharedTallies = new Map<string, Tally>();
    for (const record of store.records) {
      if (record.kind !== "log-event" && record.kind !== "signal") continue;
      const project = recordProject(record);
      const topic = topicOfRecord(fold, record);
      if (topic !== null) count(allTallies, topic, project);
      if (store.privateIds.has(record.id)) continue;
      const shared = topicOfRecord(sharedFold, record);
      if (shared !== null) count(sharedTallies, shared, project);
    }
    // Topics whose create or status the owner wrote: never repaired over.
    // A shared topic counts the owner's shared records only, as below.
    const ownerCreate = new Set<string>();
    const ownerStatus = new Set<string>();
    const sharedOwnerStatus = new Set<string>();
    for (const r of topicRecords) {
      if (r.topic === null || r.body["authority"] !== "human" || fold.voided.has(r.id)) continue;
      if (r.kind === TOPIC_CREATE_KIND) ownerCreate.add(r.topic);
      if (r.kind === TOPIC_STATUS_KIND) {
        ownerStatus.add(r.topic);
        if (!store.privateIds.has(r.id)) sharedOwnerStatus.add(r.topic);
      }
    }
    const quietMs = quietDaysOf(store.records) * DAY_MS;
    const out: Violation[] = [];
    for (const full of [...fold.topics.values()].toSorted((a, b) => compareCodeUnits(a.id, b.id))) {
      // A shared topic is judged from its shared records alone: whether it
      // was merged away, its scope, its activity and so the day it went
      // quiet. A private record attached to it (an assignment, a merge, a
      // status) then neither reaches the shared repair record nor makes
      // this machine decide otherwise than one without the private partition.
      const topic = full.private ? full : sharedFold.topics.get(full.id);
      if (topic === undefined || topic.mergedInto !== null) continue;
      const owned = full.private ? ownerStatus : sharedOwnerStatus;
      const partition = full.private ? "private" : "shared";
      if (topic.scope === TOPIC_PERSONAL_SCOPE && !ownerCreate.has(topic.id)) {
        const tally = (full.private ? allTallies : sharedTallies).get(topic.id);
        if (tally !== undefined && tally.projects.size === 1) {
          const [project, naming] = [...tally.projects][0]!;
          const target = topicProjectTarget(topic.id);
          if (naming >= Math.min(2, tally.held) && !store.exempt(TOPICS_BY_PROJECT_RULE, target)) {
            out.push({ target, partition, detail: { topic: topic.id, project } });
          }
        }
      }
      if (
        topic.status === "active" &&
        !owned.has(topic.id) &&
        topic.updatedAt < state.now - quietMs
      ) {
        const target = topicDormantTarget(topic.id);
        if (!store.exempt(TOPICS_BY_PROJECT_RULE, target)) {
          out.push({
            target,
            partition,
            detail: {
              topic: topic.id,
              quiet_since: new Date(topic.updatedAt).toISOString().slice(0, 10),
              // The newest activity this pass saw: a record newer than it
              // wakes the topic, also one attached before the mark lands.
              seen: topic.updatedClock,
            },
          });
        }
      }
    }
    // A repair of a target the owner exempted that still stands: a copy
    // another machine made before the owner's undo reached it.
    for (const r of topicRecords) {
      if (r.kind !== TOPIC_PROJECT_KIND && r.kind !== TOPIC_DORMANT_KIND) continue;
      if (r.topic === null || fold.voided.has(r.id)) continue;
      const repair = repairOf(r);
      const target = repairTarget(r);
      if (repair === null || repair.rule !== TOPICS_BY_PROJECT_RULE || target === null) continue;
      if (!store.exempt(TOPICS_BY_PROJECT_RULE, target)) continue;
      out.push({
        target,
        partition: store.privateIds.has(r.id) ? "private" : "shared",
        detail: { topic: r.topic, undo: r.id },
      });
    }
    return out;
  },
  plan(violations) {
    const records: PlannedRecord[] = violations.map((v) => {
      const topic = String(v.detail["topic"]);
      const undo = v.detail["undo"];
      if (typeof undo === "string") {
        return {
          target: v.target,
          partition: v.partition ?? "shared",
          stream: "topics",
          topic,
          kind: TOPIC_UNDO_KIND,
          body: { authority: "model", record: undo },
        };
      }
      const project = v.detail["project"];
      return {
        target: v.target,
        partition: v.partition ?? "shared",
        stream: "topics",
        topic,
        kind: typeof project === "string" ? TOPIC_PROJECT_KIND : TOPIC_DORMANT_KIND,
        body: {
          authority: PRODUCT_AUTHORITY,
          ...(typeof project === "string"
            ? { project }
            : {
                quiet_since: String(v.detail["quiet_since"]),
                ...(typeof v.detail["seen"] === "string" ? { seen: v.detail["seen"] } : {}),
              }),
        },
      };
    });
    return { records, moves: [], work: [] };
  },
};
