/**
 * The types a change's plan is written in (design D8 layer 4): the shape
 * of one change as the tool or the verb gives it, the record bodies and
 * refusals a plan names, and the context who changes plans against.
 *
 * A leaf: it imports only `constants.ts` and the type side of `fold.ts`,
 * so the plan modules and `outcomes.ts` can all import it without an
 * import cycle.
 */

import type {
  PulseAuthority,
  PulseOutcome,
  PulseRefusalReason,
  PulseV2RecordKind,
} from "./constants.ts";
import type { FoldedItem, PulseFold } from "./fold.ts";

/** One change of a write, as the tool or the verb gives it. */
export type PulseChangeInput = Readonly<Record<string, unknown>> & { readonly action: string };

/**
 * One record body a change adds, without `authority`. Its kind is one of
 * the kinds beside 2.2.0 only: an updated machine never writes a kind a
 * machine still on 2.2.0 folds (design D12.1).
 */
export interface PlannedRecord {
  readonly kind: PulseV2RecordKind;
  readonly body: Readonly<Record<string, unknown>>;
}

/** Why one change, or the lines (`index` `null`), was refused. */
export interface ChangeRefusal {
  readonly index: number | null;
  readonly action: string | null;
  readonly number: string | null;
  readonly reason: PulseRefusalReason;
  readonly field: string | null;
  readonly message: string;
  /**
   * The immutable ids of the items a spelling names when it names several
   * (design D2, D5.3), in record order: the change names the one meant by
   * its id with the spelling (the verb's `--item`). Absent otherwise.
   */
  readonly candidates?: ReadonlyArray<string>;
  /** Exact owner command that resolves this refusal (design D10.2 point 2); absent when none applies. */
  readonly owner_command?: string;
}

/** What one change does. */
export type ChangePlan =
  | { readonly refusal: ChangeRefusal }
  | {
      readonly refusal: null;
      readonly outcome: PulseOutcome;
      /** The number the result names: a raise's own, `null` for a checkpoint. */
      readonly number: string | null;
      readonly records: ReadonlyArray<PlannedRecord>;
      /** The id of the item the change names, when it names one already on the board. */
      readonly item?: string;
      /**
       * Set for a new item: its `pulse-raise` body lacks the item's id,
       * its project and its claim, which the write adds with the token.
       */
      readonly raises?: true;
      /** The notices the change replaces (design D9.1), ended by the fold from this record. */
      readonly replaces?: ReadonlyArray<FoldedItem>;
      /** The notices its `replaces` named that had ended without a successor; no record names them. */
      readonly alreadyEnded?: ReadonlyArray<FoldedItem>;
    };

/** Who changes, and the means a plan needs. */
export interface PlanContext {
  readonly view: PulseFold;
  readonly group: string | null;
  readonly authority: PulseAuthority;
  readonly session: string | null;
  /** A fresh `ref` for a close. */
  readonly mint: () => string;
  /** The board as the write read it, where a `replaces` is judged; absent: the working copy. */
  readonly board?: PulseFold;
  /** The ids the `replaces` of the earlier changes of the batch named (design D9.1). */
  readonly replaced?: ReadonlySet<string>;
}
