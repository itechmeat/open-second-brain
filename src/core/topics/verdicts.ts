/**
 * Stored model verdicts for the topic and agent-context uses (design
 * D10, "Verdicts stored once"): the `verdict` field a record written in
 * `enforce` carries, and the in-memory {@link TopicVerdicts} the decide
 * pass hands to the planner.
 *
 * A verdict that decided a store record names the use, the answering
 * model, the provider preset, the question version that was asked, the
 * mode (`enforce`) and the confidence the use acted on. Folds never call
 * a model: they read stored verdicts only, and the field is
 * informational there (it never changes precedence).
 *
 * The store records the dream-time uses write in `enforce`, applied
 * under the planning lock (`planUnderLock`), behind the same fence as
 * every other write of the pass (design D10, D20):
 *
 *  - `event_kind` derives one item record per held record - the item id
 *    equal to the record id, which makes a second pass write nothing -
 *    with `authority: "model"`, the `verdict` and the `source` (the
 *    record the item came from);
 *  - `question_resolved` writes a `question-resolved` proposal
 *    (`authority: "model"`), which the fold shows as "looks answered";
 *  - `milestone_done` writes a `milestone-done` proposal, never with
 *    `evidence`, which the fold shows as "looks done, confirm" and
 *    which leaves the milestone open.
 *
 * A verdict whose subject no longer matches the fold read under the
 * lock is ignored and nothing is written for it; a history note
 * that already has a stored verdict gets no second one. Every record
 * lands in `private` when its subject record, its topic or the item it
 * proposes for is private (a completion or resolution counts for the
 * item's privacy, as the fold reads it); on a machine without `private`
 * it is skipped and counted, as `planUnderLock` already does for its
 * other writes. A proposal for an item a merged topic shows is written
 * under the item's owner, where the fold looks for it.
 *
 * The counts grow as each record lands, so a write that fails part way
 * leaves the report with what landed before it.
 */

import type { DecisionModelTopicQuestionsGroup, TopicUse } from "../decision-model/index.ts";

/**
 * The `verdict` field of a store record a dream-time use wrote in
 * `enforce`. Identifiers and numbers only - never text.
 */
export type { TopicVerdictBody } from "../dream/index.ts";
import type {
  DreamQueueGroup,
  DreamWorkItem,
  DreamWorkState,
  TopicVerdictBody,
} from "../dream/index.ts";
import { MissingOperationError, requireOperationFacts } from "../paths/index.ts";
import type { StorePartition, StoreStream } from "../store-engine/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { foldSettings, settingValue, type SettingsFold } from "../store/fold-settings.ts";
import { configuredStore } from "../store/read/store-entities.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreInspection } from "../store-engine/index.ts";
import type { TopicCandidate } from "./candidates.ts";
import { TOPIC_DECISION_KIND, TOPIC_LOG_KIND, TOPIC_QUESTION_KIND } from "./constants.ts";
import type { TopicFold } from "./fold.ts";
import { TOPIC_TEXT_MAX } from "./records.ts";

/** What the standing verdicts are read with. */
export interface TopicVerdictOperations
  extends
    Pick<DreamQueueGroup, "DREAM_WORK_LIFE_OVER_NOTE">,
    Pick<DecisionModelTopicQuestionsGroup, "TOPIC_USE_QUESTION_VERSION"> {}

/** What the topic review reads from the dream; its caller hands it over (`loadTopicReviewOperations`). */
export interface TopicReviewOperations extends Pick<DreamQueueGroup, "readDreamWorkAt"> {}

/** Load what the topic review reads from the queue, before the review reads anything. */
export async function loadTopicReviewOperations(): Promise<TopicReviewOperations> {
  const { openDream } = await import("../dream/index.ts");
  const { readDreamWorkAt } = await openDream().queue();
  return { readDreamWorkAt };
}

export const TOPIC_REVIEW_MEMBERS = Object.freeze([
  "readDreamWorkAt",
] as const satisfies ReadonlyArray<keyof TopicReviewOperations>);

/**
 * The key of a create group: its leader, the first of its member record
 * ids in record order. A group keeps its leader while other records join
 * or leave it (a topic created elsewhere takes some, new records come), so
 * an approval or a veto stands through those changes; it ends only when
 * the leader itself leaves the pool.
 */
export function topicGroupKey(memberIds: ReadonlyArray<string>): string {
  return memberIds[0] ?? "";
}

/** The key 2.0.1 gave a group (its sorted member ids): an answer stored under it still counts. */
export function legacyTopicGroupKey(memberIds: ReadonlyArray<string>): string {
  return [...memberIds].toSorted().join(",");
}

/**
 * A vetoed group is asked again once it holds this many times the members
 * it had when vetoed: unrelated small changes never reopen a veto.
 */
export const TOPIC_VETO_REGROWTH = 1.5;

/** Whether a group of `members` records grew enough past a veto given at `vetoedAt` records. */
export function grewPastVeto(vetoedAt: number | undefined, members: number): boolean {
  return vetoedAt !== undefined && members >= Math.ceil(vetoedAt * TOPIC_VETO_REGROWTH);
}

/**
 * One model answer that `enforce` accepted, keyed by its subject. Built
 * by the decide pass before the dream pass (design D10, D20): the
 * planner reads it under the planning lock and applies a verdict only
 * when its subject still matches the fold read there; anything stale is
 * ignored and the deterministic rule applies.
 */
export interface TopicVerdicts {
  /**
   * Record id to the topic the model chose (`null` = none) for
   * `topic_route`. `privateInput` here and below: a private input other
   * than the subject and its topic reached the question (an offered
   * topic, a private head field, a side text with a `<private>` region),
   * so the record the verdict decides is written to `private`.
   */
  readonly routes: ReadonlyMap<
    string,
    {
      readonly topic: string | null;
      readonly privateInput: boolean;
      readonly verdict: TopicVerdictBody;
    }
  >;
  /** Record id to the derived kind, its holding topic and verdict for `event_kind`. */
  readonly kinds: ReadonlyMap<
    string,
    {
      readonly kind: string;
      readonly topic: string;
      readonly privateInput: boolean;
      readonly verdict: TopicVerdictBody;
    }
  >;
  /**
   * Group key ({@link topicGroupKey}) to the `topic_new` verdict: the
   * model asked about the group and `enforce` acted. `veto` is true when
   * p(yes) fell below the threshold (the group is not created this
   * pass); false when the model let it through (the create carries the
   * verdict).
   */
  readonly vetoes: ReadonlyMap<
    string,
    {
      readonly verdict: TopicVerdictBody;
      readonly veto: boolean;
      /** How many members the group had when the answer was given. */
      readonly members?: number;
    }
  >;
  /**
   * Model merge verdicts for `topic_same` (the dream report lists
   * them): `option` is the chosen key - `same` adds the pair to the
   * proposals, `different` annotates a Jaccard proposal and lists it
   * last.
   */
  /**
   * Group key to the wording of its topic (change `dream-launched-agent`,
   * design D6): the title and goal the launched agent wrote, with its
   * author and the item. A group is created only with an approval and a
   * wording.
   */
  readonly wordings: ReadonlyMap<
    string,
    {
      readonly title: string;
      readonly goal: string;
      readonly agent: string;
      readonly model: string;
      readonly item: string;
    }
  >;
  readonly sameTopics: ReadonlyArray<{
    readonly a: string;
    readonly b: string;
    readonly option: string;
    readonly verdict: TopicVerdictBody;
  }>;
  /**
   * Record id to the question it answers, for `question_resolved`: the
   * question by its id and its owner, the topic that recorded it (a
   * merged topic can show two questions with one id).
   */
  readonly resolutions: ReadonlyMap<
    string,
    {
      readonly topic: string;
      readonly question: string;
      readonly owner: string;
      readonly privateInput: boolean;
      readonly verdict: TopicVerdictBody;
    }
  >;
  /**
   * Model completion proposals for `milestone_done` (written as
   * proposals), by id and owner; `privateInput` also covers a private
   * evidence record the question carried.
   */
  readonly completions: ReadonlyArray<{
    readonly topic: string;
    readonly milestone: string;
    readonly owner: string;
    readonly privateInput: boolean;
    readonly verdict: TopicVerdictBody;
  }>;
  /** Note record id to the hide verdict for `human_readable`. */
  readonly hidden: ReadonlyMap<string, TopicVerdictBody>;
  /**
   * Note record id to the keep verdict for `human_readable`: stored as
   * `keep: true` so the note is settled and never asked about again.
   */
  readonly kept: ReadonlyMap<string, TopicVerdictBody>;
  /**
   * Records whose routing question waited past its life unanswered
   * (`TOPIC_ROUTE_LIFE`): never asked about again, free to group.
   */
  readonly expiredRoutes?: ReadonlySet<string>;
}

/** The empty verdicts: every lane behaves exactly as without the feature. */
export function emptyTopicVerdicts(): TopicVerdicts {
  return {
    routes: new Map(),
    kinds: new Map(),
    vetoes: new Map(),
    wordings: new Map(),
    sameTopics: [],
    resolutions: new Map(),
    completions: [],
    hidden: new Map(),
    kept: new Map(),
  };
}

// ----- Verdicts that stand in the queue ---------------------------------------

/** The effect marker of an answer that decided nothing (design D5). */
export const ABSTAINED = "abstained";
/** Effect markers of decisions that write no record of their own (design D2). */
export const STANDING_MARK = Object.freeze({
  veto: "veto",
  /** An approved group that waits for its wording (change `dream-launched-agent`). */
  approved: "approved",
  none: "none",
  same: "same",
  different: "different",
});

/**
 * Verdicts that hold in every later pass with no record of their own
 * (design D2): read from finished items of the queue.
 */
export interface StandingVerdicts {
  /** Records a confident `none` route keeps free. */
  readonly none: ReadonlyMap<string, TopicVerdictBody>;
  /** Group keys a `topic-new` answer vetoed. */
  readonly vetoes: ReadonlyMap<string, TopicVerdictBody>;
  /** Group key to how many members the group had when it was vetoed. */
  readonly vetoSizes: ReadonlyMap<string, number>;
  /** Group keys a `topic-new` answer approved, whose topic waits for its wording. */
  readonly approvals: ReadonlyMap<string, TopicVerdictBody>;
  /** Pair hints from `topic-same` answers, the newest per pair. */
  readonly same: TopicVerdicts["sameTopics"];
  /**
   * Records whose routing question ended undecided: dropped at the end of
   * its life, or answered too unsure to decide (abstained).
   */
  readonly expired: ReadonlySet<string>;
}

export const NO_STANDING: StandingVerdicts = {
  none: new Map(),
  vetoes: new Map(),
  vetoSizes: new Map(),
  approvals: new Map(),
  same: [],
  expired: new Set(),
};

/** The verdict body of an answer value, asked with `version` of the question. */
export function verdictOfAnswer(
  use: TopicUse,
  value: { readonly provider: string; readonly model: string },
  confidence: number,
  version: number,
): TopicVerdictBody {
  return {
    use,
    model: value.model,
    provider: value.provider,
    version,
    mode: "enforce",
    confidence,
  };
}

/** The settled items of the queue, in the order they were settled. */
function settledItems(state: DreamWorkState): DreamWorkItem[] {
  return [...state.items.values()]
    .filter((item) => item.settled_seq !== null)
    .toSorted((a, b) => a.settled_seq! - b.settled_seq!);
}

/**
 * The standing verdicts of the queue's finished closed items: about each
 * subject the one settled last stands. They are read in the order they
 * were settled, not in the queue's order: an asking again sorts after
 * the bare asking of a later input, so the queue's order would let an
 * older verdict replace a newer one.
 */
export function standingVerdicts(
  state: DreamWorkState,
  { DREAM_WORK_LIFE_OVER_NOTE, TOPIC_USE_QUESTION_VERSION: versions }: TopicVerdictOperations,
): StandingVerdicts {
  const none = new Map<string, TopicVerdictBody>();
  const vetoes = new Map<string, TopicVerdictBody>();
  const vetoSizes = new Map<string, number>();
  const approvals = new Map<string, TopicVerdictBody>();
  const expired = new Set<string>();
  for (const item of settledItems(state)) {
    if (
      item.state === "closed" &&
      item.body.operation === "topic-route" &&
      item.closed?.note === DREAM_WORK_LIFE_OVER_NOTE
    ) {
      expired.add(item.body.subject);
      continue;
    }
    if (item.state !== "finished" || item.answer === null || item.applied === null) continue;
    const mark = item.applied.effects[0];
    const value = item.answer.value as Record<string, unknown>;
    const op = item.body.operation;
    if (op === "topic-route") {
      // A later answer for the record replaces an earlier one. An answer
      // too unsure to decide (abstained) ends the question as its life's
      // end does: the record is free to group, and is not asked again.
      if (mark === STANDING_MARK.none) {
        none.set(
          item.body.subject,
          verdictOfAnswer("topic_route", value as never, conf(value), versions.topic_route),
        );
        expired.delete(item.body.subject);
      } else if (mark === ABSTAINED) {
        expired.add(item.body.subject);
      } else {
        none.delete(item.body.subject);
        expired.delete(item.body.subject);
      }
    } else if (op === "topic-new") {
      vetoes.delete(item.body.subject);
      approvals.delete(item.body.subject);
      const verdict = verdictOfAnswer("topic_new", value as never, conf(value), versions.topic_new);
      if (mark === STANDING_MARK.veto) {
        vetoes.set(item.body.subject, verdict);
        const members = item.body.payload["members"];
        if (Array.isArray(members)) vetoSizes.set(item.body.subject, members.length);
      } else if (mark === STANDING_MARK.approved) approvals.set(item.body.subject, verdict);
    }
  }
  return { none, vetoes, vetoSizes, approvals, same: standingSame(state), expired };
}

/**
 * The pair hints of the finished `topic-same` answers, the one settled
 * last about each pair. The version is the item's own: the hint names the
 * question the model was asked.
 */
function standingSame(state: DreamWorkState): StandingVerdicts["same"] {
  const same = new Map<string, StandingVerdicts["same"][number]>();
  for (const item of settledItems(state)) {
    if (item.body.operation !== "topic-same" || item.state !== "finished") continue;
    if (item.answer === null || item.applied === null) continue;
    const mark = item.applied.effects[0];
    if (mark !== STANDING_MARK.same && mark !== STANDING_MARK.different) continue;
    const [a, b] = item.body.subject.split("..") as [string, string];
    const value = item.answer.value as Record<string, unknown>;
    const version = Number(item.body.prompt_version);
    same.set(item.body.subject, {
      a,
      b,
      option: mark,
      verdict: verdictOfAnswer("topic_same", value as never, conf(value), version),
    });
  }
  return [...same.values()];
}

function conf(value: Record<string, unknown>): number {
  const c = value["confidence"] ?? value["p"];
  return typeof c === "number" ? c : 0;
}

/**
 * The merge hints of `topic-same` answers that stand, read from the queue
 * of the store at `root` over `partitions` without writing anything (the
 * topic review, from the brief and from the topic tool). `null` when they
 * cannot be read in full.
 */
export function standingMergeHints(
  root: string,
  partitions: ReadonlySet<StorePartition>,
  operations: TopicReviewOperations,
): TopicVerdicts["sameTopics"] | null {
  requireOperationFacts(operations, TOPIC_REVIEW_MEMBERS, "standingMergeHints");
  try {
    const work = operations.readDreamWorkAt(root, partitions);
    return work.unreadable.length > 0 ? null : standingSame(work);
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return null;
  }
}

/** The standing verdicts as the planner reads them. */
export function standingAsVerdicts(standing: StandingVerdicts): TopicVerdicts {
  return {
    routes: new Map(
      [...standing.none].map(([record, verdict]) => [
        record,
        { topic: null, privateInput: false, verdict },
      ]),
    ),
    kinds: new Map(),
    vetoes: new Map<
      string,
      { readonly verdict: TopicVerdictBody; readonly veto: boolean; readonly members?: number }
    >([
      ...[...standing.approvals].map(([key, verdict]) => [key, { verdict, veto: false }] as const),
      ...[...standing.vetoes].map(([key, verdict]) => {
        const members = standing.vetoSizes.get(key);
        return [
          key,
          { verdict, veto: true, ...(members !== undefined ? { members } : {}) },
        ] as const;
      }),
    ]),
    wordings: new Map(),
    sameTopics: standing.same,
    resolutions: new Map(),
    completions: [],
    hidden: new Map(),
    kept: new Map(),
    expiredRoutes: standing.expired,
  };
}

/** The notes a stored `history-verdict` of `shared` already judges (kept or hidden). */
export function judgedHistoryNotes(shared: ReadonlyArray<StoreRecord>): Set<string> {
  const judged = new Set<string>();
  for (const record of shared) {
    if (record.kind === "history-verdict" && typeof record.body["record"] === "string") {
      judged.add(record.body["record"]);
    }
  }
  return judged;
}

/** The `append` closure of `planUnderLock`, with its stream argument. */
export type PlanAppend = (
  isPrivate: boolean,
  kind: string,
  topic: string | null,
  body: Record<string, unknown>,
  scope?: string | null,
  stream?: StoreStream,
) => string | null;

/** How many records of each use family the pass wrote, counted as each lands. */
export interface VerdictWriteCounts {
  /** Item records derived from `event_kind` verdicts. */
  derived: number;
  /** `question-resolved` proposals from `question_resolved` verdicts. */
  resolutions: number;
  /** `milestone-done` proposals from `milestone_done` verdicts. */
  completions: number;
  /** `history-verdict` records from `human_readable` verdicts that hide a note. */
  hidden: number;
  /** `history-verdict` records from `human_readable` verdicts that keep a note. */
  kept: number;
}

/** The `event_kind` option key to the record kind (and log class) it writes. */
const KIND_OF_OPTION: Record<string, { kind: string; logClass?: string }> = {
  decision: { kind: TOPIC_DECISION_KIND },
  open_question: { kind: TOPIC_QUESTION_KIND },
  correction: { kind: TOPIC_LOG_KIND, logClass: "correction" },
  blocker: { kind: TOPIC_LOG_KIND, logClass: "blocker" },
  reframing: { kind: TOPIC_LOG_KIND, logClass: "reframing" },
  rejected: { kind: TOPIC_LOG_KIND, logClass: "rejected" },
};

/** What these writes read of a plan (`TopicPlan` of `plan.ts`): the topic a record goes to. */
interface PlannedTopics {
  readonly routes: ReadonlyArray<{ readonly record: string; readonly topic: string }>;
}

/**
 * The canonical topic that holds `candidate`, or the plan's route this
 * pass, as the decide pass read it (`holderOf`, then the routes): a
 * record taken out of its topic (an explicit none) may be routed again.
 */
function holdingTopic(
  fold: TopicFold,
  plan: PlannedTopics,
  candidate: TopicCandidate,
): string | null {
  const assigned = fold.assignments.get(candidate.id);
  const held =
    assigned !== undefined
      ? assigned
      : candidate.topic === null
        ? null
        : (fold.canonical(candidate.topic) ?? null);
  if (held !== null) return held;
  return plan.routes.find((route) => route.record === candidate.id)?.topic ?? null;
}

/**
 * Write the records the verdicts decide, with the checks above, adding
 * each record that lands to `counts`.
 */
export function writeVerdictRecords(input: {
  readonly append: PlanAppend;
  readonly fold: TopicFold;
  readonly plan: PlannedTopics;
  readonly candidatesById: ReadonlyMap<string, TopicCandidate>;
  readonly verdicts: TopicVerdicts | undefined;
  readonly counts: VerdictWriteCounts;
  /** The notes a stored `history-verdict` already judges, read under the lock. */
  readonly judgedNotes: ReadonlySet<string>;
  /** Hears each record written: the closed question's operation, its subject and the record id. */
  readonly landed?: (operation: string, subject: string, id: string) => void;
}): void {
  const { append, fold, plan, candidatesById, verdicts, counts } = input;
  if (verdicts === undefined) return;

  // `event_kind`: one derived item per held record, the item id equal to
  // the record id (a second pass finds the item and writes nothing).
  for (const [recordId, entry] of verdicts.kinds) {
    const mapped = KIND_OF_OPTION[entry.kind];
    if (mapped === undefined) continue;
    const candidate = candidatesById.get(recordId);
    // A rule never becomes a topic item: only notes and decision events do.
    if (candidate === undefined || candidate.kind === "signal") continue;
    const topic = fold.topics.get(entry.topic);
    if (topic === undefined || topic.mergedInto !== null) continue;
    if (holdingTopic(fold, plan, candidate) !== entry.topic) continue;
    if (topic.items.some((item) => item.id === recordId)) continue;
    // The id still names the item a split moved to another topic.
    if (fold.movedAway(entry.topic, recordId)) continue;
    const body: Record<string, unknown> = {
      authority: "model",
      item: recordId,
      text: candidate.text.slice(0, TOPIC_TEXT_MAX),
      source: recordId,
      verdict: entry.verdict,
    };
    if (mapped.logClass !== undefined) body["class"] = mapped.logClass;
    const written = append(
      candidate.private || topic.private || entry.privateInput,
      mapped.kind,
      entry.topic,
      body,
    );
    if (written !== null) {
      counts.derived += 1;
      input.landed?.("event-kind", recordId, written);
    }
  }

  // `question_resolved`: one proposal per record, when the question is
  // still open and has no pending proposal. The fold read under the lock
  // does not see this batch's proposals: a question proposed here is
  // taken for the rest of the batch.
  const proposed = new Set<string>();
  for (const [recordId, entry] of verdicts.resolutions) {
    const candidate = candidatesById.get(recordId);
    if (candidate === undefined) continue;
    const topic = fold.topics.get(entry.topic);
    if (topic === undefined || topic.mergedInto !== null) continue;
    if (holdingTopic(fold, plan, candidate) !== entry.topic) continue;
    // By id and owner: a merged topic can show two questions with one id.
    const question = topic.items.find(
      (item) => item.id === entry.question && item.owner === entry.owner,
    );
    if (
      question === undefined ||
      question.kind !== "open-question" ||
      question.resolved !== undefined ||
      question.resolveProposed !== undefined ||
      proposed.has(`${question.owner}:${question.id}`)
    ) {
      continue;
    }
    const written = append(
      candidate.private || topic.private || question.private || entry.privateInput,
      "question-resolved",
      question.owner,
      {
        authority: "model",
        question: entry.question,
        source: recordId,
        verdict: entry.verdict,
      },
    );
    if (written !== null) {
      counts.resolutions += 1;
      proposed.add(`${question.owner}:${question.id}`);
      input.landed?.("question-resolved", recordId, written);
    }
  }

  // `milestone_done`: one proposal per milestone, never with evidence.
  for (const entry of verdicts.completions) {
    const topic = fold.topics.get(entry.topic);
    if (topic === undefined || topic.mergedInto !== null) continue;
    const milestone = topic.items.find(
      (item) => item.id === entry.milestone && item.owner === entry.owner,
    );
    if (
      milestone === undefined ||
      milestone.kind !== "milestone" ||
      milestone.done !== undefined ||
      milestone.doneProposed !== undefined
    ) {
      continue;
    }
    const written = append(
      topic.private || milestone.private || entry.privateInput,
      "milestone-done",
      milestone.owner,
      { authority: "model", milestone: entry.milestone, verdict: entry.verdict },
    );
    if (written !== null) {
      counts.completions += 1;
      input.landed?.("milestone-done", `${entry.owner}/${entry.milestone}`, written);
    }
  }

  // `human_readable`: one `history-verdict` per judged note, on the
  // `log` stream of `shared` - never a topic record, never private: the
  // history pages render from `shared` only. A kept note is stored too
  // (`keep: true`), so it is settled and never asked about again. A note
  // the read under the lock shows already judged (another pass applied
  // first) is skipped: its verdict stands.
  for (const [noteId, verdict] of verdicts.hidden) {
    if (input.judgedNotes.has(noteId)) continue;
    const written = append(
      false,
      "history-verdict",
      null,
      { authority: "model", record: noteId, keep: false, verdict },
      null,
      "log",
    );
    if (written !== null) {
      counts.hidden += 1;
      input.landed?.("human-readable", noteId, written);
    }
  }
  for (const [noteId, verdict] of verdicts.kept) {
    if (input.judgedNotes.has(noteId)) continue;
    const written = append(
      false,
      "history-verdict",
      null,
      { authority: "model", record: noteId, keep: true, verdict },
      null,
      "log",
    );
    if (written !== null) {
      counts.kept += 1;
      input.landed?.("human-readable", noteId, written);
    }
  }
}

// ----- The thresholds of the review ----------------------------------------------

/** The settings fold of `store` (its defaults when it has no `shared` partition). */
export function sharedSettingsOf(store: StoreInspection | null): SettingsFold {
  if (store === null || !store.partitions.has("shared")) return foldSettings([]);
  return foldSettings(readStreamRecords(store.root, "shared", { stream: "settings" }).records);
}

/** The value of `key` in the configured store's shared settings, else its default. */
export function sharedSetting(key: string, configPath?: string): unknown {
  return settingValue(sharedSettingsOf(configuredStore(configPath)), key);
}
