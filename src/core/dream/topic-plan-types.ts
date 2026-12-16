/**
 * The result shapes of topic planning, shared with the dream pass's input
 * and output contract. Pure type declarations, declared in the dream
 * module so the pass reads no later module for them.
 */

import type { DecisionModelUse } from "../decision-model/contract.ts";

export interface TopicVerdictBody {
  readonly use: DecisionModelUse;
  /** The model id that answered, as the provider reported it. */
  readonly model: string;
  /** The provider preset name that was asked. */
  readonly provider: string;
  /** The question version of the use that produced the answer. */
  readonly version: number;
  readonly mode: "enforce";
  /** The probability of the option the use acted on. */
  readonly confidence: number;
}

/** What a candidate record is: a note, a signal or a decision event. */
export type TopicCandidateKind = "note" | "signal" | "decision";

export interface PlanSettings {
  readonly minRecords: number;
  readonly minSessions: number;
  readonly quietDays: number;
  /** Notes and decision events a group needs before a new topic is asked about. */
  readonly minNotes: number;
  /** Sessions those notes and decisions come from. */
  readonly minNoteSessions: number;
  /** Distinct UTC days they were written on. */
  readonly minNoteDays: number;
}

export interface MergeProposal {
  readonly topics: readonly [string, string];
  readonly score: number;
  /** Set when the model judged this pair (`topic_same`, design D10): a Jaccard proposal it called `different` is listed last; a pair it called `same` is added. Never applied. */
  readonly verdict?: TopicVerdictBody;
  /** What the model judged the pair, with {@link verdict}. */
  readonly judged?: string;
}

export interface SplitProposal {
  readonly topic: string;
  readonly groups: ReadonlyArray<ReadonlyArray<string>>;
}

export interface QuietPrompt {
  readonly topic: string;
  readonly days: number;
}

/**
 * Why the records no topic holds got no topic this pass: the counts a
 * person needs to tell a threshold not yet reached from records held
 * back, without reading the store.
 */
export interface TopicShortfall {
  /** Records no topic holds, none ever held and no route took. */
  readonly free: number;
  /**
   * The group of those records closest to a topic (the fewest records and
   * sessions short of the thresholds, then the most records): its size,
   * sessions and kinds. Zero records when none is free.
   */
  readonly closest: {
    readonly records: number;
    readonly sessions: number;
    readonly kinds: Readonly<Record<TopicCandidateKind, number>>;
  };
  /**
   * Records no topic holds that an `assign`, `unassign` or `split` once
   * named (an undone topic, a record taken back): routed when a topic
   * fits, never grouped again.
   */
  readonly heldBack: number;
  /** Groups that qualified and a decision model vetoed (`topic_new`). */
  readonly vetoed: number;
  /** Groups that qualified and wait for an answer (`topic_new`). */
  readonly asked: number;
  /**
   * Groups with the records and sessions a topic needs that are below the
   * bar for opening one ({@link opensTopic}): too few notes and decisions,
   * spread over too few sessions or days, or none of them recent.
   */
  readonly belowBar: number;
}

export interface CreatedTopic {
  readonly topic: string;
  readonly title: string;
  readonly record: string;
  readonly members: number;
  readonly undo: string;
  /** Set when the model let the group through (`topic_new`, design D10). */
  readonly verdict?: TopicVerdictBody;
}

export interface RoutedRecord {
  readonly record: string;
  readonly topic: string;
  readonly assign: string;
  readonly undo: string;
  /** Set when a model verdict chose this route (`topic_route`, design D10). */
  readonly verdict?: TopicVerdictBody;
}

/** Where the closed questions are judged, as a pass reports it (design D2). */
export type TopicJudgment = "here" | "elsewhere" | "unbound";

export type TopicPlanningReport =
  | { readonly status: "no-writer" }
  /** A brain with a dream owner: only the owner's device plans topics. */
  | { readonly status: "not-owner"; readonly owner: string }
  | { readonly status: "not-writer"; readonly writer: string }
  | { readonly status: "released"; readonly to: string }
  | { readonly status: "waiting-for-claim" }
  | { readonly status: "raced" }
  | { readonly status: "incomplete-read"; readonly shards: ReadonlyArray<string> }
  /** The pass's deadline passed while it waited for the planning lock: nothing was written. */
  | { readonly status: "deferred" }
  | TopicPlanningError
  | {
      readonly status: "planned";
      /**
       * The records no topic holds that planning read (signals, notes,
       * decisions), and how many of them name no project (an attribute
       * only: such records group and route like any other).
       */
      readonly unheld: number;
      readonly unheldWithoutProject: number;
      /**
       * The same counts as a machine that holds only `shared` would read
       * them: the shared topics created, the shared records no topic holds
       * and how many of those name no project. A caller below local reach
       * is given these (`plan-outcome.ts`), never a count that includes a
       * private record.
       */
      readonly shared: {
        readonly created: number;
        readonly unheld: number;
        readonly unheldWithoutProject: number;
      };
      readonly created: ReadonlyArray<CreatedTopic>;
      readonly routed: ReadonlyArray<RoutedRecord>;
      readonly merges: ReadonlyArray<MergeProposal>;
      readonly splits: ReadonlyArray<SplitProposal>;
      readonly quiet: ReadonlyArray<QuietPrompt>;
      /**
       * Why the records no topic holds got no topic, when the pass made
       * none (`plan.ts`), with the thresholds the pass applied.
       */
      readonly shortfall: TopicShortfall | null;
      readonly thresholds: Pick<
        PlanSettings,
        "minRecords" | "minSessions" | "minNotes" | "minNoteSessions" | "minNoteDays" | "quietDays"
      >;
      /** Planned records skipped: private ones on a machine without `private`. */
      readonly skipped: number;
      /** Planned topics not created because their record would not be valid. */
      readonly invalid: number;
      /** Each of those: the scope it was planned for and why its record was refused. */
      readonly invalidCreates: ReadonlyArray<{ readonly scope: string; readonly reason: string }>;
      /** Item records derived from model verdicts (design D10). */
      readonly derived: number;
      /** `question-resolved` proposals from model verdicts. */
      readonly resolutions: number;
      /** `milestone-done` proposals from model verdicts. */
      readonly completions: number;
      /** `history-verdict` records that hide a note, from `human_readable` model verdicts. */
      readonly hidden: number;
      /** `history-verdict` records that keep a note, from `human_readable` model verdicts. */
      readonly kept: number;
      /** Accepted answers applied during this planning pass. */
      readonly applied: number;
      /** Answers applied that decided nothing (below their threshold). */
      readonly abstained: number;
      /** Answers not applied because their subject changed. */
      readonly stale: number;
      /** `here`: the owner's device judged; `unbound`: no owner, nothing decided. */
      readonly judgment: TopicJudgment;
    };

/**
 * A pass that failed. A write that failed after others landed keeps them
 * in `created` and `routed`, each with its undo command: they are in the
 * store, and the report must still name them.
 */
export interface TopicPlanningError {
  readonly status: "error";
  readonly error: string;
  readonly created: ReadonlyArray<CreatedTopic>;
  readonly routed: ReadonlyArray<RoutedRecord>;
  /** Item records derived from model verdicts before the failure. */
  readonly derived: number;
  /** `question-resolved` proposals written before the failure. */
  readonly resolutions: number;
  /** `milestone-done` proposals written before the failure. */
  readonly completions: number;
  /** `history-verdict` records that hide a note, written before the failure. */
  readonly hidden: number;
  /** `history-verdict` records that keep a note, written before the failure. */
  readonly kept: number;
  /** Accepted answers whose effects landed before this planning failure. */
  readonly applied: number;
}
