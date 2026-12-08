/**
 * The plan of the owner's mark of a notice as seen (change pulse-notices,
 * design D5; spec `pulse-board` "The owner's mark ends one notice with
 * human authority", "A mark that cannot end a notice writes nothing").
 *
 * The mark names one item by its immutable id, with the id of the newest
 * change the page showed for it. It is planned inside the locked board
 * write, against the working copy of the fold, so the check of the
 * newest change and the append are one step: an agent's correction that
 * landed before the lock was taken is seen here, and the mark then ends
 * nothing.
 *
 * The checks, in this order: the authority (the mark is the owner's, and
 * no other authority plans one); the item (an id no item has is
 * `unknown`); its kind (an item of another kind is `not-notice`, whatever
 * its state, so a mark never ends an ask); its state (a notice already
 * done, withdrawn or archived is `ended`: the mark succeeds and writes
 * nothing); the id of its newest change (another one than the mark names
 * is `changed`). A mark that passes plans one record: the close the
 * owner's terminal `done` writes, with the fixed sentence of the board
 * language as its text.
 *
 * Pure: it reads no store and no clock. A module of its own, so that the
 * handler imports the plan and `seen.ts` the handler with no cycle.
 */

import { isUlid } from "../store/ulid.ts";
import { pulseLanguage } from "./i18n.ts";
import { transition, type PlanContext, type PlannedRecord } from "./outcomes.ts";

/** The owner's mark: the item, and the newest change the page showed for it (`null`: none). */
export interface PulseSeenMark {
  readonly item: string;
  readonly seen: string | null;
}

/**
 * What a mark does: `seen` (one close is planned), `ended` (the notice
 * was ended before: nothing to write), or why it ends nothing.
 */
export type PulseSeenOutcome =
  | "seen"
  | "ended"
  | "changed"
  | "not-notice"
  | "unknown"
  /** The plan was asked for with another authority than the owner's. */
  | "not-owner";

/** The plan of a mark: its outcome, and for `seen` the record and the item it ends. */
export type SeenPlan =
  | {
      readonly outcome: "seen";
      readonly item: string;
      readonly records: ReadonlyArray<PlannedRecord>;
    }
  | { readonly outcome: Exclude<PulseSeenOutcome, "seen"> };

/** Plan the mark `mark` against the working copy of `ctx`. */
export function planSeen(ctx: PlanContext, mark: PulseSeenMark): SeenPlan {
  if (ctx.authority !== "human") return { outcome: "not-owner" };
  const item = isUlid(mark.item) ? ctx.view.items.get(mark.item) : undefined;
  if (item === undefined) return { outcome: "unknown" };
  // The kind before the state: a mark that names an ended ask is no success.
  if (item.stored.kind !== "notice") return { outcome: "not-notice" };
  if (item.archived || item.state === "done" || item.state === "withdrawn") {
    return { outcome: "ended" };
  }
  // The newest change the board holds for it must be the one the owner was shown.
  if ((item.diff.at(-1)?.id ?? null) !== mark.seen) return { outcome: "changed" };
  return {
    outcome: "seen",
    item: item.id,
    records: [
      // The shape of the owner's terminal close: kept seven days, judged by no `sees`.
      transition(ctx, item.id, "closed", {
        text: pulseLanguage(ctx.language).strings.seenSentence,
        // The semantic marker that a voice stays silent for, read by the
        // fold and never judged from the sentence (change pulse-silence).
        via: "seen",
        // The sentence is the product's template, not the owner's words.
        fixed: true,
        ref: ctx.mint(),
        round: item.round,
        answer: null,
        keep_until: null,
        checkpoint: null,
        sees: null,
      }),
    ],
  };
}
