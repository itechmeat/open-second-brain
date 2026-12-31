/**
 * A notice replaces the open notices of its subject (change
 * pulse-notices, design D9.1; spec `pulse-board` "A notice replaces the
 * open notices of its subject", "A refusal of a replacement writes
 * nothing", "A new notice is answered with a hint to replace").
 *
 * A `raise` and an `edit` take `replaces`, a list of one to ten item
 * tokens: the item the change raises or edits is the successor, each
 * named item a predecessor. This module holds the rules of the list:
 *
 *  - {@link replacesProblem}: the shape of the list (a value check of
 *    the change, `invalid` naming `replaces`);
 *  - {@link planReplaces}: each predecessor resolved against the board as
 *    the write read it, before the batch's own changes. A predecessor is
 *    an item of the successor's project, of kind notice, open and not
 *    answered, never the successor, never named twice in one batch. The
 *    refusals use the reasons those cases have today (`unknown-number`,
 *    the ambiguity answer, `other-project`), `invalid` for a predecessor
 *    that is no notice or that holds an answer, and `closed` for one
 *    another item replaced, naming it, or one an earlier change of the
 *    batch ended. One that ended before the write without a successor (the
 *    owner's mark) refuses nothing: once every token was checked it is
 *    left out and named in the result (`already_ended`);
 *  - {@link replacesHint}: the fixed sentence the answer carries when a
 *    new notice meets other open notices of its project (design D9.3).
 *
 * The successor's own record (`pulse-raise` or `pulse-transition`
 * `edited`) carries `replaces` as the whole replacement; the fold applies
 * the claim in merged record order (`replace-fold.ts`). Imports the
 * resolver and types only.
 */

import {
  buildSpellingIndex,
  listSpellingItems,
  parseSpelling,
  resolveSpelling,
} from "./resolver.ts";
import type { FoldedItem, PulseFold } from "./fold.ts";
import type { ChangeRefusal, PlanContext } from "./change-context.ts";
import type { PulseRefusalReason } from "./constants.ts";
import { callerProjectLetters, otherProjectRefusal } from "./owner-command.ts";
import type { ShapeProblem } from "./text-shape.ts";

/** The most predecessors one change names. */
export const PULSE_REPLACES_MAX = 10;

const TOKENS_MESSAGE = "replaces must hold 1 to 10 item tokens";

/** Whether `value` is a spelling an item is named by: a token, a 2.2.0 number, a former spelling. */
const isSpelling = (value: unknown): boolean =>
  typeof value === "string" && parseSpelling(value) !== null;

/**
 * Why the `replaces` a change gives is refused as a value: absent is
 * fine (`null`); anything else is a list of one to ten item tokens.
 */
export function replacesProblem(value: unknown): ShapeProblem | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > PULSE_REPLACES_MAX)
    return { field: "replaces", message: TOKENS_MESSAGE };
  if (!value.every(isSpelling))
    return { field: "replaces", message: "replaces must hold item tokens such as o2b4" };
  return null;
}

/** The refusal of one change, as `outcomes.ts` builds it. */
type Refuse = (
  reason: PulseRefusalReason,
  message: string,
  field?: string | null,
  ownerCommand?: string,
) => { readonly refusal: ChangeRefusal };

/** What a `replaces` list comes to. */
export type ReplacePlan =
  | { readonly refusal: ChangeRefusal }
  | {
      readonly refusal: null;
      readonly predecessors: ReadonlyArray<FoldedItem>;
      /** The named notices that had ended without a successor: left out of the record. */
      readonly alreadyEnded: ReadonlyArray<FoldedItem>;
    };

/** Whether `item` ended and no other item replaced it. */
const endedAlone = (item: FoldedItem): boolean =>
  (item.state === "done" || item.state === "withdrawn") && item.replacedBy === null;

/**
 * Resolve the `replaces` of `change` against the board as the write read
 * it (`ctx.board`, else the working copy). `successor` is the item the
 * change raises or edits: its id (`null` for a new item) and its project.
 * `ctx.replaced`, when given, holds the ids replaced by the earlier
 * changes of the batch, or named by them after they had ended.
 */
export function planReplaces(
  ctx: PlanContext,
  change: Readonly<Record<string, unknown>>,
  refuse: Refuse,
  successor: { readonly id: string | null; readonly project: string | null },
): ReplacePlan {
  const given = change["replaces"];
  if (given === undefined) return { refusal: null, predecessors: [], alreadyEnded: [] };
  const board = ctx.board ?? ctx.view;
  const index = buildSpellingIndex(board);
  const predecessors: FoldedItem[] = [];
  const alreadyEnded: FoldedItem[] = [];
  const seen = new Set<string>();
  for (const token of given as ReadonlyArray<unknown>) {
    const text = String(token);
    const found = resolveSpelling(text, index);
    if (found.kind === "unknown") {
      return refuse("unknown-number", `no item has the number ${text}`, "replaces");
    }
    if (found.kind === "several") {
      const named = refuse(
        "invalid",
        `${text} names more than one item: ${listSpellingItems(found.items)}. ` +
          "Ask the owner which one is meant",
        "replaces",
      );
      return { refusal: { ...named.refusal, candidates: found.items.map((e) => e.item) } };
    }
    const item = board.items.get(found.items[0]!.item)!;
    const current = ctx.view.items.get(item.id) ?? item;
    if (item.id === successor.id)
      return refuse("invalid", `replaces names the item itself: ${text}`, "replaces");
    if (seen.has(item.id) || (ctx.replaced?.has(item.id) ?? false))
      return refuse("invalid", `replaces names ${text} twice`, "replaces");
    if (item.project !== successor.project) {
      // A `replaces` entry has no insistence path (the `!` reply unlocks
      // nothing here), so its refusal says the `other-project` text
      // without that sentence and keeps the `move` command.
      const other = otherProjectRefusal(
        item.number,
        item.project,
        callerProjectLetters(ctx.view, ctx.group),
        item.archived,
        false,
      );
      return refuse("other-project", other.message, "replaces", other.owner_command);
    }
    if (item.fields.kind !== "notice")
      return refuse(
        "invalid",
        `Only a notice is replaced: ${text} is a ${item.fields.kind}.`,
        "replaces",
      );
    if (item.state === "answered" || current.state === "answered")
      return refuse(
        "invalid",
        `${text} holds an answer of the owner: act on it and close it, do not replace it.`,
        "replaces",
      );
    seen.add(item.id);
    if (endedAlone(item) && endedAlone(current)) {
      alreadyEnded.push(item);
      continue;
    }
    if (item.state !== "open" || current.state !== "open") {
      const closed = item.state !== "open" ? item : current;
      const by =
        closed.replacedBy === null ? null : (board.items.get(closed.replacedBy)?.number ?? null);
      return refuse(
        "closed",
        by === null
          ? `${text} was already ended.`
          : `${text} was replaced by ${by}. Read ${by} in full, then retry against current open notices.`,
        "replaces",
      );
    }
    predecessors.push(item);
  }
  return { refusal: null, predecessors, alreadyEnded };
}

/** Maximum tokens carried in `hint_tokens` (design D9.3 point 4). */
export const PULSE_HINT_TOKENS_MAX = 10;

/** The hint and its tokens returned on a qualifying write (design D9.3 point 4). */
export interface ReplacesHintResult {
  readonly text: string;
  readonly tokens: ReadonlyArray<string>;
}

/**
 * The hint of the answer (design D9.3 point 4): `count` other notices of
 * the project are open, and the new notice `token` may update, correct
 * or continue some of them.
 */
export function replacesHint(count: number, token: string): string {
  return (
    `${count} other notices of this project are open: read them with op read and tokens ` +
    `(hint_tokens). If ${token} updates, corrects or continues any of them, edit ${token} ` +
    "with replaces naming them and carry over every fact that still holds; otherwise leave " +
    "them separate."
  );
}

/**
 * The hint a write's answer carries (design D9.3 point 4), or `null`: the
 * batch raised a new notice (`newNotice`, its token), no change carried
 * `replaces`, and at least one other notice of the project open on the
 * board as the write read it (`board`) is still open after the batch
 * (`view`). `tokens` holds up to 10 tokens of those surviving notices,
 * newest change first.
 */
export function replacesHintDue(
  board: PulseFold,
  view: PulseFold,
  group: string | null,
  newNotice: string | null,
  carriedReplaces: boolean,
): ReplacesHintResult | null {
  if (newNotice === null || carriedReplaces || group === null) return null;
  const before = new Set(
    (board.groups.get(group)?.items ?? [])
      .filter((i) => i.state === "open" && i.fields.kind === "notice")
      .map((i) => i.id),
  );
  // `view.groups.get(group).items` is in `compareBoardSections` order: open
  // notices stand newest effective change first.
  const surviving = (view.groups.get(group)?.items ?? []).filter(
    (i) => i.state === "open" && i.fields.kind === "notice" && before.has(i.id),
  );
  if (surviving.length === 0) return null;
  return {
    text: replacesHint(surviving.length, newNotice),
    tokens: surviving.slice(0, PULSE_HINT_TOKENS_MAX).map((i) => i.number),
  };
}
