/**
 * The changes of a board write, each checked and planned against the
 * working copy of the fold (design D8 layer 4 and its outcome rules; spec
 * `pulse-board` "Every change answers one outcome" to "A checkpoint
 * declared again writes nothing", "Refusals come in a fixed order").
 *
 * A change is checked in this order: its values (`invalid`: the change
 * text an agent writes (design D15), the limits of `text-shape.ts`, then,
 * once the item is known, the item rules on the item as the change leaves
 * it), its number (`invalid` when the spelling
 * names several items, else `unknown-number`), its group
 * (`other-project`), its state (`closed`, `not-closed`), and last who
 * ends a notice (`owner-ends-notice`). A change that
 * passes answers `recorded`, `updated` or `already_recorded`, with the
 * record bodies it adds (without `authority`, which the handler adds).
 *
 * The rules of a notice (change pulse-notices, design D4) stand in
 * `notice-rules.ts` and are applied here at their places: the deadline of
 * a raised notice among the value checks, the kind and deadline rules of
 * an edit and of a restating raise with the item rules, the end of a
 * notice after the state. The rules of `replaces` (design D9.1) are in `replace-plan.ts`.
 */

import {
  PULSE_ITEM_KINDS,
  PULSE_LINES_SESSION_KIND,
  PULSE_RAISE_KIND,
  PULSE_TRANSITION_KIND,
  PULSE_WAITING,
  type PulseOutcome,
  type PulseRefusalReason,
  type PulseTransitionOp,
} from "./constants.ts";
import type { PulseDiffOp } from "./types.ts";
import type {
  ChangePlan,
  ChangeRefusal,
  PlanContext,
  PlannedRecord,
  PulseChangeInput,
} from "./change-context.ts";
import type { PulseFold, FoldedItem, ItemFields } from "./fold.ts";
import {
  buildSpellingIndex,
  listSpellingItems,
  parseSpelling,
  resolveSpelling,
} from "./resolver.ts";
import { isUlid } from "../store-engine/index.ts";
import { PULSE_STRINGS } from "./i18n.ts";
import { itemRuleProblem } from "./records.ts";
import {
  noticeDeadlineProblem,
  noticeEndRefusal,
  noticeKindProblem,
  raisedNoticeProblem,
} from "./notice-rules.ts";
import { planCheckpoint } from "./checkpoint-plan.ts";
import { boardTokens } from "./tokens.ts";
import { callerProjectLetters, otherProjectRefusal } from "./owner-command.ts";
import { planReplaces, replacesProblem } from "./replace-plan.ts";
import { enumProblem, itemValueProblem, ITEM_FIELDS, optionalProblem } from "./change-values.ts";
import {
  changeTextProblem,
  linesProblem,
  spokenTextProblem,
  textProblem,
  type LinesInput,
  type ShapeProblem,
} from "./text-shape.ts";

/**
 * The types a change's plan is written in live in `change-context.ts`,
 * below the plan modules, and are named here unchanged.
 */
export type {
  ChangePlan,
  ChangeRefusal,
  PlanContext,
  PlannedRecord,
  PulseChangeInput,
} from "./change-context.ts";

/**
 * The `text` of the record a change of an item writes (design D15): an
 * agent's `change_text`, trimmed and checked by the rule, against the
 * tokens of the items on the board the change is planned against (change
 * pulse-spoken-text); with it the required `spoken_text` (change
 * pulse-spoken-ear), under the rule of a spoken text; for the owner's
 * command, which takes no text, the fixed sentence of `op` in the board
 * language, and no spoken one.
 */
function changeTextOf(
  ctx: PlanContext,
  change: PulseChangeInput,
  op: PulseDiffOp,
  refuse: Refuse,
):
  | { readonly text: string; readonly spoken: string | null; readonly fixed: boolean }
  | {
      readonly refusal: ChangeRefusal;
    } {
  // Whether the sentence is the product's template, decided here where
  // the text is chosen, never from the authority elsewhere (change
  // pulse-spoken-ear): the owner's command takes the fixed sentence of
  // the op, an agent's write takes its own.
  const fixed = ctx.authority !== "agent";
  if (fixed) return { text: fixedSentence(op), spoken: null, fixed };
  const problem = changeTextProblem(change["change_text"], boardTokens(ctx.view));
  if (problem !== null) return invalid(refuse, problem);
  const spoken = spokenTextProblem(change["spoken_text"], boardTokens(ctx.view), "spoken_text");
  if (spoken !== null) return invalid(refuse, spoken);
  return {
    text: (change["change_text"] as string).trim(),
    spoken: change["spoken_text"] === undefined ? null : (change["spoken_text"] as string).trim(),
    fixed: false,
  };
}

/** The record body fields of a change text and its spoken one, when one was given. */
const spokenField = (spoken: string | null): Record<string, unknown> =>
  spoken === null ? {} : { spoken_text: spoken };

/**
 * The body field that marks the sentence as the product's template when
 * it is one (change pulse-spoken-ear): the fold reads it, so a reader
 * never judges a sentence by its words or by the authority.
 */
const fixedField = (text: { readonly fixed: boolean }): Record<string, unknown> =>
  text.fixed ? { fixed: true } : {};

/** The op of an item's recent changes each action other than a raise makes (design D15). */
const ITEM_CHANGE_OPS: Readonly<Record<string, PulseDiffOp>> = {
  edit: "edited",
  close: "closed",
  withdraw: "withdrawn",
  reopen: "reopened",
  answer: "answered",
};

/** The fixed sentence of `op` (design D15). */
const fixedSentence = (op: PulseDiffOp): string => PULSE_STRINGS.changeSentence[op];

type Refuse = (
  reason: PulseRefusalReason,
  message: string,
  field?: string | null,
  ownerCommand?: string,
) => { readonly refusal: ChangeRefusal };

/** A value problem as a refusal. */
const invalid = (refuse: Refuse, problem: ShapeProblem) =>
  refuse("invalid", problem.message, problem.field);

/**
 * Resolve a change's `number` to the one item it addresses. With `item`
 * (an item's immutable id, the listed choice of design D2) the spelling
 * must name that item, among others or alone, and the change addresses it.
 * An agent's answer names its item by the id alone (design D2, D6).
 */
function resolveItem(
  view: PulseFold,
  change: PulseChangeInput,
  refuse: Refuse,
): { readonly item: FoldedItem } | { readonly refusal: ChangeRefusal } {
  if (change["number"] === undefined && change["item"] !== undefined) {
    const id = change["item"];
    const named = isUlid(id) ? view.items.get(id) : undefined;
    if (named === undefined)
      return refuse("unknown-number", `no item has the id ${String(id)}`, "item");
    return { item: named };
  }
  const text = typeof change["number"] === "string" ? change["number"] : null;
  if (text === null || parseSpelling(text) === null)
    return refuse(
      "invalid",
      "number must be an item token such as o2b4, or a number such as 12, 2.1 or 1@dev-b",
      "number",
    );
  const chosen = change["item"];
  if (chosen !== undefined && !isUlid(chosen))
    return refuse("invalid", "item must be the immutable id of an item", "item");
  // One resolver for the hook, the tool and the verb (design D5.3): the
  // spelling is mapped to items over the whole board, archived ones
  // included, before the caller's project is compared below.
  const found = resolveSpelling(text, buildSpellingIndex(view));
  if (found.kind === "unknown")
    return refuse("unknown-number", `no item has the number ${text}`, "number");
  if (chosen !== undefined) {
    const entry = found.items.find((e) => e.item === chosen);
    if (entry === undefined)
      return refuse(
        "invalid",
        `item ${String(chosen)} is not an item ${text} names: ${listSpellingItems(found.items)}`,
        "item",
      );
    return { item: view.items.get(entry.item)! };
  }
  if (found.kind === "several") {
    const refused = refuse(
      "invalid",
      `${text} names more than one item: ${listSpellingItems(found.items)}. ` +
        "Ask the owner which one is meant",
      "number",
    );
    return { refusal: { ...refused.refusal, candidates: found.items.map((e) => e.item) } };
  }
  return { item: view.items.get(found.items[0]!.item)! };
}

const isClosed = (item: FoldedItem): boolean => item.state === "done" || item.state === "withdrawn";

/**
 * Why an ended item takes no edit, close or withdrawal: how it ended,
 * and the two ways on. A bare "reopen it" sent agents to reopen what the
 * owner had ended when they only had news of the same subject.
 */
function endedMessage(view: PulseFold, item: FoldedItem): string {
  const successor = item.replacedBy === null ? undefined : view.items.get(item.replacedBy);
  const how =
    successor !== undefined
      ? `was replaced by ${successor.number}`
      : `is ${item.state}${item.close?.authority === "human" ? ", ended by the owner" : ""}`;
  return (
    `item ${item.number} ${how}. When something new happened, raise a new item; when its ` +
    "question is open again, reopen this one with a reason."
  );
}

/** Plan one change at `index` against the working copy. */
export function planChange(ctx: PlanContext, change: PulseChangeInput, index: number): ChangePlan {
  const number = typeof change["number"] === "string" ? (change["number"] as string) : null;
  const refuse: Refuse = (reason, message, field = null, ownerCommand) => ({
    refusal: {
      index,
      action: change.action,
      number,
      reason,
      field,
      message,
      ...(ownerCommand !== undefined ? { owner_command: ownerCommand } : {}),
    },
  });
  switch (change.action) {
    case "raise":
      return planRaise(ctx, change, refuse);
    case "checkpoint":
      return planCheckpoint(ctx, change, index);
    case "edit":
    case "close":
    case "withdraw":
    case "reopen":
    case "answer":
      return planItemChange(ctx, change, refuse);
    default:
      return refuse("invalid", `unknown action ${change.action}`, "action");
  }
}

function planRaise(ctx: PlanContext, change: PulseChangeInput, refuse: Refuse): ChangePlan {
  if (ctx.group === null) return refuse("invalid", "a raise needs the caller's project", "action");
  const text = changeTextOf(ctx, change, "raised", refuse);
  if ("refusal" in text) return text;
  const kindProblem = enumProblem(change, "kind", PULSE_ITEM_KINDS, false);
  if (kindProblem !== null || change["kind"] === undefined) {
    return invalid(refuse, kindProblem ?? { field: "kind", message: "kind is required" });
  }
  const problem =
    textProblem("summary", change["summary"]) ??
    optionalProblem(change, [
      ["details", "details", true],
      ["meanwhile", "meanwhile", true],
      ["deadline", "date", true],
      ["key", "key", true],
    ]) ??
    enumProblem(change, "waiting", PULSE_WAITING, true) ??
    replacesProblem(change["replaces"]);
  if (problem !== null) return invalid(refuse, problem);
  const restated: ItemFields = {
    kind: change["kind"] as ItemFields["kind"],
    summary: change["summary"] as string,
    details: (change["details"] as string | null | undefined) ?? null,
    waiting: (change["waiting"] as ItemFields["waiting"] | undefined) ?? null,
    meanwhile: (change["meanwhile"] as string | null | undefined) ?? null,
    deadline: (change["deadline"] as string | null | undefined) ?? null,
  };
  // A notice carries no deadline: a rule of the values a raise gives (design D4 of change pulse-notices).
  const rule =
    itemRuleProblem(restated.kind, restated.waiting, restated.meanwhile) ??
    raisedNoticeProblem(restated);
  if (rule !== null) return invalid(refuse, rule);
  const key = (change["key"] as string | null | undefined) ?? null;
  const live = (ctx.group === null ? [] : (ctx.view.groups.get(ctx.group)?.items ?? [])).filter(
    (i) => i.state === "open" || i.state === "answered",
  );
  if (key !== null) {
    const same = live.find((i) => i.key === key);
    if (same !== undefined) {
      // Under the rules of an edit: a notice keeps its kind.
      const kept = noticeKindProblem(same.stored, restated);
      if (kept !== null) return invalid(refuse, kept);
      // Against the stored registers, like an edit; the item is the successor of its `replaces`.
      const fields = changedFields(same.stored, restated);
      const plan = planReplaces(ctx, change, refuse, { id: same.id, project: same.project });
      if (plan.refusal !== null) return plan;
      const replaced = plan.predecessors;
      if (Object.keys(fields).length === 0 && replaced.length === 0) {
        return {
          refusal: null,
          outcome: "already_recorded",
          number: same.number,
          records: [],
          ...endedField(plan.alreadyEnded),
        };
      }
      return {
        refusal: null,
        outcome: "updated",
        number: same.number,
        item: same.id,
        records: [
          transition(ctx, same.id, "edited", {
            fields,
            text: text.text,
            ...spokenField(text.spoken),
            ...fixedField(text),
            ...replacesField(replaced),
          }),
        ],
        ...(replaced.length > 0 ? { replaces: replaced } : {}),
        ...endedField(plan.alreadyEnded),
      };
    }
  } else {
    const same = live.find((i) => i.fields.summary === restated.summary);
    if (same !== undefined) {
      // Validate `replaces` against the existing item before deduplicating (finding 1),
      // and apply a valid replacement as an edit carrying `replaces` instead of silently skipping.
      const plan = planReplaces(ctx, change, refuse, { id: same.id, project: same.project });
      if (plan.refusal !== null) return plan;
      const replaced = plan.predecessors;
      if (replaced.length === 0) {
        return {
          refusal: null,
          outcome: "already_recorded",
          number: same.number,
          records: [],
          ...endedField(plan.alreadyEnded),
        };
      }
      return {
        refusal: null,
        outcome: "updated",
        number: same.number,
        item: same.id,
        records: [
          transition(ctx, same.id, "edited", {
            fields: {},
            text: text.text,
            ...spokenField(text.spoken),
            ...fixedField(text),
            ...replacesField(replaced),
          }),
        ],
        replaces: replaced,
        ...endedField(plan.alreadyEnded),
      };
    }
  }
  // A new item gets its id in the write, which names it in the records of the notices it ends.
  const plan = planReplaces(ctx, change, refuse, { id: null, project: ctx.group });
  if (plan.refusal !== null) return plan;
  return {
    refusal: null,
    outcome: "recorded",
    number: null,
    raises: true,
    records: [
      {
        kind: PULSE_RAISE_KIND,
        body: {
          ...restated,
          key,
          session: ctx.session,
          text: text.text,
          ...spokenField(text.spoken),
          ...fixedField(text),
          ...replacesField(plan.predecessors),
        },
      },
    ],
    ...(plan.predecessors.length > 0 ? { replaces: plan.predecessors } : {}),
    ...endedField(plan.alreadyEnded),
  };
}

/**
 * A change of an item as the record kind beside 2.2.0 (design D12.1),
 * whatever release raised the item: a `pulse-transition` naming the
 * item's id (a 2.2.0 item's `ref`) and its op, with the session stamp of
 * an agent that has one, which keeps the session's block of work lines
 * on the board (design D11.2).
 */
export function transition(
  ctx: PlanContext,
  item: string,
  op: PulseTransitionOp,
  fields: Readonly<Record<string, unknown>>,
): PlannedRecord {
  return {
    kind: PULSE_TRANSITION_KIND,
    body: { item, op, ...fields, ...(ctx.session !== null ? { session: ctx.session } : {}) },
  };
}

/**
 * The `sees` of an agent's close: the id of the latest owner answer of
 * the item in the working copy, or `null` when it holds none.
 */
const seesOf = (item: FoldedItem): string | null =>
  item.answers.findLast((a) => a.authority === "human")?.id ?? null;

/** The `replaces` field of a record when the change replaces notices, else nothing. */
const replacesField = (predecessors: ReadonlyArray<FoldedItem>): Record<string, unknown> =>
  predecessors.length > 0 ? { replaces: predecessors.map((p) => p.id) } : {};

/** The plan field of the notices `replaces` named that had already ended, when there are any. */
const endedField = (
  alreadyEnded: ReadonlyArray<FoldedItem>,
): { readonly alreadyEnded?: ReadonlyArray<FoldedItem> } =>
  alreadyEnded.length > 0 ? { alreadyEnded } : {};

/** The fields of `next` that differ from `current`. */
function changedFields(current: ItemFields, next: Partial<ItemFields>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of ITEM_FIELDS) {
    if (field in next && next[field] !== current[field]) out[field] = next[field];
  }
  return out;
}

/** The value checks live in the leaf module `change-values.ts`. */

function planItemChange(ctx: PlanContext, change: PulseChangeInput, refuse: Refuse): ChangePlan {
  // An agent records the owner's words only on an item it names by its
  // immutable id: the listed choice of a spelling that names several items
  // (design D2), or a reply the owner insists on from another project's
  // session (design D6).
  const relayed = change.action === "answer" && ctx.authority === "agent";
  if (relayed && change["item"] === undefined) {
    return refuse(
      "invalid",
      "item is required: an agent records the owner's answer on an item named by its immutable id",
      "item",
    );
  }
  const values = itemValueProblem(change);
  if (values !== null) return invalid(refuse, values);
  const text = changeTextOf(ctx, change, ITEM_CHANGE_OPS[change.action]!, refuse);
  if ("refusal" in text) return text;
  const resolved = resolveItem(ctx.view, change, refuse);
  if ("refusal" in resolved) return resolved;
  const item = resolved.item;
  const shown = item.number;
  type Accepted = Extract<ChangePlan, { readonly refusal: null }>;
  const ok = (outcome: PulseOutcome, records: PlannedRecord[] = []): Accepted => ({
    refusal: null,
    outcome,
    number: shown,
    records,
    item: item.id,
  });

  // The item rules on the item as the change leaves it.
  const next: Partial<ItemFields> = {};
  if (change.action === "edit") {
    for (const field of ITEM_FIELDS)
      if (change[field] !== undefined) Object.assign(next, { [field]: change[field] });
  } else if (change.action === "reopen") {
    for (const field of ["waiting", "meanwhile"] as const) {
      if (change[field] !== undefined && change[field] !== null)
        Object.assign(next, { [field]: change[field] });
    }
  }
  // With them the rules of a notice an edit can break: it keeps its kind,
  // and the item an edit leaves is no notice with a deadline the edit set.
  const after = { ...item.stored, ...next };
  const edits = change.action === "edit";
  const rule =
    (edits ? noticeKindProblem(item.stored, next) : null) ??
    itemRuleProblem(after.kind, after.waiting, after.meanwhile) ??
    (edits ? noticeDeadlineProblem(item.stored, next) : null);
  if (rule !== null && Object.keys(next).length > 0) return invalid(refuse, rule);

  // The owner's answer relayed by id is recorded whatever the caller's
  // project (design D6); doing the work and closing stay with the item's.
  if (ctx.authority === "agent" && !relayed && item.project !== ctx.group) {
    const other = otherProjectRefusal(
      shown,
      item.project,
      callerProjectLetters(ctx.view, ctx.group),
      item.archived,
    );
    return refuse("other-project", other.message, "number", other.owner_command);
  }

  switch (change.action) {
    case "edit": {
      // Compared with the stored registers: a value the shown shape
      // repaired (a `continuing` with no `meanwhile` shows `blocked`) is
      // still written when the owner asks for the shown one.
      const fields = changedFields(item.stored, next);
      // A retry that changes nothing is already recorded, even on a closed item (as before D9).
      if (Object.keys(fields).length === 0 && change["replaces"] === undefined)
        return ok("already_recorded");
      if (isClosed(item)) return refuse("closed", endedMessage(ctx.view, item));
      // The item is the successor of the `replaces` it carries (design D9.1); an edit that
      // replaces need not set a field.
      const plan = planReplaces(ctx, change, refuse, { id: item.id, project: item.project });
      if (plan.refusal !== null) return plan;
      const replaced = plan.predecessors;
      if (Object.keys(fields).length === 0 && replaced.length === 0)
        return { ...ok("already_recorded"), ...endedField(plan.alreadyEnded) };
      return {
        ...ok("recorded", [
          transition(ctx, item.id, "edited", {
            fields,
            text: text.text,
            ...spokenField(text.spoken),
            ...fixedField(text),
            ...replacesField(replaced),
          }),
        ]),
        ...(replaced.length > 0 ? { replaces: replaced } : {}),
        ...endedField(plan.alreadyEnded),
      };
    }
    case "close":
    case "withdraw": {
      const state = change.action === "close" ? "done" : "withdrawn";
      if (item.state === state) return ok("already_recorded");
      if (isClosed(item) && ctx.authority === "agent") {
        return refuse("closed", endedMessage(ctx.view, item));
      }
      // Judged last: only the owner ends a notice (design D4 of change pulse-notices).
      if (ctx.authority === "agent") {
        const ends = noticeEndRefusal(
          change.action as "close" | "withdraw",
          { kind: item.stored.kind, state: item.state, replaced: item.replaces.length > 0 },
          shown,
        );
        if (ends !== null)
          return refuse("owner-ends-notice", ends.message, null, ends.owner_command);
      }
      return ok("recorded", [
        transition(ctx, item.id, state === "done" ? "closed" : "withdrawn", {
          text: text.text,
          ...spokenField(text.spoken),
          ...fixedField(text),
          ref: ctx.mint(),
          round: item.round,
          answer: (change["answer"] as string | null | undefined) ?? null,
          keep_until: (change["keep_until"] as string | null | undefined) ?? null,
          checkpoint: (change["checkpoint"] as string | null | undefined) ?? null,
          // A human close is never judged by it; an agent's names the answer its device saw.
          sees: ctx.authority === "agent" ? seesOf(item) : null,
        }),
      ]);
    }
    case "reopen": {
      const reason = change["reason"] as string;
      if (!isClosed(item)) {
        if (item.reopenReason === reason) return ok("already_recorded");
        return refuse("not-closed", `item ${shown} is ${item.state}, not closed`);
      }
      return ok("recorded", [
        transition(ctx, item.id, "reopened", {
          text: text.text,
          ...spokenField(text.spoken),
          ...fixedField(text),
          closes: item.close!.ref,
          reason,
          waiting: (change["waiting"] as string | null | undefined) ?? null,
          meanwhile: (change["meanwhile"] as string | null | undefined) ?? null,
        }),
      ]);
    }
    default: {
      // answer: the owner's, on an open or answered round only.
      if (isClosed(item)) {
        return refuse(
          "closed",
          `item ${shown} is ${item.state}; reopen it with a reason first, then answer`,
        );
      }
      return ok("recorded", [
        transition(ctx, item.id, "answered", {
          answer: change["text"],
          text: text.text,
          ...spokenField(text.spoken),
          ...fixedField(text),
        }),
      ]);
    }
  }
}

/** A refusal of the work lines (`index` `null`). */
function linesRefusal(message: string, field: string | null): { readonly refusal: ChangeRefusal } {
  return {
    refusal: { index: null, action: null, number: null, reason: "invalid", field, message },
  };
}

/**
 * Plan the work lines of a write (design D11): `null` outcome when it
 * carries none. The lines are the writing session's block, kept by its
 * project and session stamp: a caller whose host gives no session
 * identity has them refused naming `session`; lines equal to the
 * session's own live block answer `already_recorded`. `projectId` is the
 * id the record names the caller's project by (its record already in the
 * working copy), `null` when it has none.
 *
 * The write carries its sentence, `lines.change_text` (change
 * pulse-spoken-text): one sentence under the rule of an item's change
 * text, required whenever the write changes the session's block, a write
 * that clears the lines included, and refused naming `lines.change_text`
 * when it is missing or bad. A sentence given with lines that change
 * nothing is checked all the same, and the write still answers
 * `already_recorded`. The sentence is the record's `text`.
 */
export function planLines(
  ctx: PlanContext,
  lines: LinesInput | undefined,
  projectId: string | null,
):
  | { readonly refusal: ChangeRefusal }
  | {
      readonly refusal: null;
      readonly outcome: PulseOutcome | null;
      readonly records: PlannedRecord[];
    } {
  if (lines === undefined) return { refusal: null, outcome: null, records: [] };
  const problem = linesProblem(lines);
  if (problem !== null) return linesRefusal(problem.message, problem.field);
  if (ctx.group === null || projectId === null)
    return linesRefusal("work lines need a group", "lines");
  if (ctx.session === null)
    return linesRefusal(
      "session is not known: this host gives the session no identity, so its work lines " +
        "cannot be kept apart from another session's; set OPEN_SECOND_BRAIN_SESSION_ID where " +
        "both the server and the hooks see it, or leave lines out (items are accepted)",
      "session",
    );
  const next = {
    now: (lines.now as string | null | undefined) ?? null,
    recent: (lines.recent as string[] | undefined) ?? [],
    next: (lines.next as string[] | undefined) ?? [],
  };
  const own = ctx.view.groups.get(ctx.group)?.sessions.find((b) => b.session === ctx.session);
  const current = own?.lines;
  const same =
    current !== undefined &&
    current.now === next.now &&
    JSON.stringify(current.recent) === JSON.stringify(next.recent) &&
    JSON.stringify(current.next) === JSON.stringify(next.next);
  const sentence = lines["change_text"];
  const text = changeTextProblem(sentence, boardTokens(ctx.view), "lines.change_text");
  const needsText = !(same && sentence === undefined);
  if (text !== null && needsText) return linesRefusal(text.message, text.field);
  // The spoken text goes with the change text: required with it, checked whenever given.
  const spoken =
    needsText || lines["spoken_text"] !== undefined
      ? spokenTextProblem(lines["spoken_text"], boardTokens(ctx.view), "lines.spoken_text")
      : null;
  if (spoken !== null) return linesRefusal(spoken.message, spoken.field);
  if (same) return { refusal: null, outcome: "already_recorded", records: [] };
  return {
    refusal: null,
    outcome: "recorded",
    records: [
      {
        kind: PULSE_LINES_SESSION_KIND,
        body: {
          project_id: projectId,
          session: ctx.session,
          ...next,
          text: (sentence as string).trim(),
          ...spokenField(
            lines["spoken_text"] === undefined ? null : (lines["spoken_text"] as string).trim(),
          ),
        },
      },
    ],
  };
}
