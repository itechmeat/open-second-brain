/**
 * The owner's mark of a notice as seen (change pulse-notices, design D5;
 * spec `pulse-board` "The owner's mark ends one notice with human
 * authority", "A mark that cannot end a notice writes nothing").
 *
 * `pulseMarkSeen` is what the page's `POST /seen` reaches through the
 * watch service. It takes the path of the owner's terminal command:
 *
 *  1. the configuration must still name the store the service serves
 *     (`settingsWriteTo`, the check the order writer makes), else
 *     `not-on-store` and nothing is written to either store;
 *  2. the board write of `handler.ts` on that store's own handle, with
 *     the caller the terminal command has (no project, no session, human
 *     authority) and the mark as its one input: the lock, the whole read,
 *     the clock, the one append, the renumbers and archives that are due,
 *     the snapshot refresh and the wake are that write's own;
 *  3. inside the lock the mark is planned by `planSeen` (`seen-plan.ts`),
 *     and its outcome comes back beside the write's own refusals.
 *
 * The mark is no action of the tool or of the verb: neither `brain_pulse`
 * nor `o2b brain pulse` can carry one, since `pulseWrite` never sets it.
 */

import type { StoreHandle } from "../store/store-open.ts";
import { writeBoard } from "./handler.ts";
import { settingsWriteTo } from "./project-order.ts";
import type { PulseSeenMark } from "./seen-plan.ts";
import { requirePulseViewOperations, type PulseViewOperations } from "./view-operations.ts";

export type { PulseSeenMark } from "./seen-plan.ts";

/** Who makes the mark: the owner, through the service of this machine. */
export interface PulseSeenContext {
  /** The machine config the store the service serves is checked against. */
  readonly configPath?: string;
  /** The name stamped on the close record. */
  readonly agent: string;
  /** The view operations the board refresh renders and refreshes the page through. */
  readonly view: PulseViewOperations;
}

/**
 * What a mark did.
 *
 *  - `seen`: one close with human authority was appended;
 *  - `ended`: the notice was done, withdrawn or archived before, and
 *    nothing was written;
 *  - `changed`: the item's newest change is not the one the mark names;
 *  - `not-notice`: the item is of another kind, whatever its state;
 *  - `unknown`: no item has the id;
 *  - `not-on-store`: the configuration names another store than the one
 *    given; `incomplete-read`: the board cannot be read whole; `busy`: the
 *    board's lock stayed busy. Each with the reason, for a log.
 *
 * Nothing but `seen` writes a record.
 */
export type PulseSeenAnswer =
  | { readonly kind: "seen" | "ended" | "changed" | "not-notice" | "unknown" }
  | {
      readonly kind: "not-on-store" | "incomplete-read" | "busy";
      readonly message: string;
    };

/**
 * Mark the notice `mark` names as seen on `store`. Throws when the write
 * fails for a reason that is none of the answers above (the append
 * failed, the mark was not planned).
 */
export function pulseMarkSeen(
  store: StoreHandle,
  ctx: PulseSeenContext,
  mark: PulseSeenMark,
): PulseSeenAnswer {
  requirePulseViewOperations(ctx.view, "pulseMarkSeen");
  if (!settingsWriteTo(store, ctx)) {
    return {
      kind: "not-on-store",
      message: "the configuration names another brain store than the one the mark was sent to",
    };
  }
  const done = writeBoard(
    {
      caller: { project: null, session: null, agent: ctx.agent, authority: "human" },
      ...(ctx.configPath !== undefined ? { configPath: ctx.configPath } : {}),
      view: ctx.view,
    },
    {},
    store,
    mark,
  );
  if (done.answer.status === "refused") {
    const { reason, message } = done.answer;
    if (reason === "busy" || reason === "incomplete-read" || reason === "not-on-store") {
      return { kind: reason, message };
    }
    throw new Error(`the mark was refused (${reason}): ${message}`);
  }
  if (done.seen === null || done.seen === "not-owner") {
    throw new Error("the mark was not planned with the owner's authority");
  }
  return { kind: done.seen };
}
