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
 */

import type { DecisionResponse, TopicUse } from "../decision-model/index.ts";
import { TOPIC_USE_QUESTION_VERSION } from "../decision-model/questions-topics.ts";

/**
 * The `verdict` field of a store record a dream-time use wrote in
 * `enforce`. Identifiers and numbers only - never text.
 */
export type { TopicVerdictBody } from "../dream/topic-plan-types.ts";
import type { TopicVerdictBody } from "../dream/topic-plan-types.ts";
import type { DreamWorkState } from "../dream/queue/fold.ts";
import { MissingOperationError } from "../paths/index.ts";
import type { StorePartition } from "../store/constants.ts";
import type { StoreRecord } from "../store/envelope.ts";

/** What the topic review reads from the dream; its caller hands it over (`dream-operations.ts`). */
export interface TopicReviewOperations {
  readonly readDreamWorkAt: typeof import("../dream/queue/queue.ts").readDreamWorkAt;
  readonly DREAM_WORK_LIFE_OVER_NOTE: string;
}

export const TOPIC_REVIEW_MEMBERS = Object.freeze([
  "readDreamWorkAt",
  "DREAM_WORK_LIFE_OVER_NOTE",
] as const satisfies ReadonlyArray<keyof TopicReviewOperations>);

/** Refuse a call without one of the operations it needs, by the name of the missing one. */
export function requireTopicOperations(
  operations: unknown,
  members: ReadonlyArray<string>,
  consumer: string,
): void {
  for (const member of members) {
    if ((operations as Record<string, unknown> | null | undefined)?.[member] === undefined) {
      throw new MissingOperationError(
        `${consumer} requires the topic operation ${member} from the caller`,
      );
    }
  }
}

/**
 * Build the `verdict` field for a store record a dream-time use wrote in
 * `enforce`. `provider` is the preset name; `confidence` is the
 * probability of the option the use acted on.
 */
export function verdictBody(
  use: TopicUse,
  response: Pick<DecisionResponse, "model">,
  provider: string,
  confidence: number,
): TopicVerdictBody {
  return {
    use,
    model: response.model,
    provider,
    version: TOPIC_USE_QUESTION_VERSION[use],
    mode: "enforce",
    confidence,
  };
}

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

/** The verdict body of an answer value. */
export function verdictOfAnswer(
  use: TopicUse,
  value: { readonly provider: string; readonly model: string },
  confidence: number,
): TopicVerdictBody {
  return {
    use,
    model: value.model,
    provider: value.provider,
    version: TOPIC_USE_QUESTION_VERSION[use],
    mode: "enforce",
    confidence,
  };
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
  { DREAM_WORK_LIFE_OVER_NOTE }: Pick<TopicReviewOperations, "DREAM_WORK_LIFE_OVER_NOTE">,
): StandingVerdicts {
  const none = new Map<string, TopicVerdictBody>();
  const vetoes = new Map<string, TopicVerdictBody>();
  const vetoSizes = new Map<string, number>();
  const approvals = new Map<string, TopicVerdictBody>();
  const same = new Map<string, TopicVerdicts["sameTopics"][number]>();
  const expired = new Set<string>();
  const settled = [...state.items.values()]
    .filter((item) => item.settled_seq !== null)
    .toSorted((a, b) => a.settled_seq! - b.settled_seq!);
  for (const item of settled) {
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
        none.set(item.body.subject, verdictOfAnswer("topic_route", value as never, conf(value)));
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
      const verdict = verdictOfAnswer("topic_new", value as never, conf(value));
      if (mark === STANDING_MARK.veto) {
        vetoes.set(item.body.subject, verdict);
        const members = item.body.payload["members"];
        if (Array.isArray(members)) vetoSizes.set(item.body.subject, members.length);
      } else if (mark === STANDING_MARK.approved) approvals.set(item.body.subject, verdict);
    } else if (op === "topic-same") {
      if (mark !== STANDING_MARK.same && mark !== STANDING_MARK.different) continue;
      const [a, b] = item.body.subject.split("..") as [string, string];
      same.set(item.body.subject, {
        a,
        b,
        option: mark,
        verdict: {
          ...verdictOfAnswer("topic_same", value as never, conf(value)),
          version: Number(item.body.prompt_version),
        },
      });
    }
  }
  return { none, vetoes, vetoSizes, approvals, same: [...same.values()], expired };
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
  requireTopicOperations(operations, TOPIC_REVIEW_MEMBERS, "standingMergeHints");
  try {
    const work = operations.readDreamWorkAt(root, partitions);
    return work.unreadable.length > 0 ? null : standingVerdicts(work, operations).same;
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
