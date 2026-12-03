/**
 * The rules of a notice in the writer (change pulse-notices, design D4;
 * spec `pulse-board` "A deadline on a notice is refused where a change
 * sets it", "A notice keeps its kind", "Only the owner ends a notice",
 * "No agent withdraws a notice").
 *
 * A notice tells the owner of an outcome and asks nothing. So it carries
 * no deadline, it stays a notice, and only the owner ends it: an agent's
 * close is taken only once the owner reacted to it (the item's state is
 * `answered`), and no agent withdraws one. `planChange` (`outcomes.ts`)
 * applies each rule at its place in the order of refusals: the deadline
 * of a raise among the value checks, the kind and deadline rules of an
 * edit with the item rules, and the end of a notice last, after the
 * project and the state.
 *
 * The refusals of the end carry one sentence more since design D9.1: how
 * to merge a notice into a newer one with `replaces`.
 *
 * These are rules of the writer of this release. The fold rejects no
 * record for them, so a change a machine on an earlier release wrote is
 * folded as before and every machine shows the same board.
 *
 * A leaf: it imports types only.
 */

import type { PulseState } from "./constants.ts";
import type { ItemFields } from "./fold.ts";
import { ownerDoneCommand } from "./owner-command.ts";
import type { ShapeProblem } from "./text-shape.ts";

const NO_DEADLINE: ShapeProblem = { field: "deadline", message: "a notice carries no deadline" };

/** Why a raise of `fields` is refused for its deadline: a notice takes none. */
export function raisedNoticeProblem(
  fields: Pick<ItemFields, "kind" | "deadline">,
): ShapeProblem | null {
  return fields.kind === "notice" && fields.deadline !== null ? NO_DEADLINE : null;
}

/**
 * Why an edit, or a raise that restates an item by its key, is refused
 * for the kind it gives: a notice keeps its kind, or an agent could turn
 * one into a question and close it. An ask may still become a notice.
 */
export function noticeKindProblem(
  stored: Pick<ItemFields, "kind">,
  next: Partial<ItemFields>,
): ShapeProblem | null {
  return stored.kind === "notice" && next.kind !== undefined && next.kind !== "notice"
    ? {
        field: "kind",
        message: "a notice keeps its kind: raise what you need from the owner as a new item",
      }
    : null;
}

/**
 * Why an edit is refused for the deadline it leaves: the item it leaves
 * is a notice with a deadline, and the edit names `deadline` or `kind`
 * (it sets a deadline on a notice, or turns an item with a deadline into
 * a notice without clearing it). An edit of another field of a notice an
 * earlier release recorded with a deadline is accepted, and so is one
 * that clears the deadline.
 */
export function noticeDeadlineProblem(
  stored: ItemFields,
  next: Partial<ItemFields>,
): ShapeProblem | null {
  if (!("deadline" in next) && !("kind" in next)) return null;
  const after = { ...stored, ...next };
  return after.kind === "notice" && after.deadline !== null ? NO_DEADLINE : null;
}

/** The sentence that tells an agent how to replace a notice (design D9.1 point 6). */
const MERGE = "To replace it, raise or edit its successor with replaces.";

/**
 * Why an agent's close or withdrawal of the item shown as `token` is
 * refused `owner-ends-notice`, or `null` when it is taken. Judged on an
 * item that is open or answered, after every other refusal of the change:
 * a withdrawal of a notice is always refused, and a close unless the
 * owner reacted to it. An ask whose records carry `replaces` (`replaced`)
 * inherits the protection while it holds no answer of the owner (design
 * D9.1 point 7); editing it into a notice is the way out, and the notice
 * rules hold from then on.
 */
export function noticeEndRefusal(
  action: "close" | "withdraw",
  item: {
    readonly kind: ItemFields["kind"];
    readonly state: PulseState;
    readonly replaced?: boolean;
  },
  token: string,
): { readonly message: string; readonly owner_command: string } | null {
  const owner_command = ownerDoneCommand(token);
  if (item.replaced === true && item.kind !== "notice" && item.state !== "answered") {
    return {
      message:
        "This ask replaced a notice: only the owner ends it (mark it seen on the pulse page " +
        `after editing it into a notice, or end it from a terminal), or edit it into a notice. ` +
        `Owner command: ${owner_command}`,
      owner_command,
    };
  }
  if (item.kind !== "notice") return null;
  if (action === "withdraw") {
    return {
      message:
        `item ${token} is a notice, and no agent withdraws a notice: the owner marks it seen on ` +
        "the pulse page. Correct a wrong notice with edit, so the correction stays visible until " +
        `the owner has read it. ${MERGE} Owner command: ${owner_command}`,
      owner_command,
    };
  }
  if (item.state === "answered") return null;
  return {
    message:
      `item ${token} is a notice, and only the owner ends a notice: the owner marks it seen on ` +
      `the pulse page. Correct a wrong notice with edit. ${MERGE} When the owner replied to it by ` +
      "its token, record the owner's words with an answer change naming the item's id, then " +
      `close it. An answer is recorded only with the owner's own words. Owner command: ${owner_command}`,
    owner_command,
  };
}
