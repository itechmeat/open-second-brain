/**
 * The changes of a board write, each checked and planned against the
 * working copy of the fold (design D8 layer 4 and its outcome rules; spec
 * `pulse-board` "Every change answers one outcome" to "A checkpoint
 * declared again writes nothing", "Refusals come in a fixed order").
 *
 * A change is checked in this order: its values (`invalid`: the limits of
 * `text-shape.ts`, then, once the item is known, the item rules on the
 * item as the change leaves it), its number (`unknown-number`), its group
 * (`other-project`), its state (`closed`, `not-closed`). A change that
 * passes answers `recorded`, `updated` or `already_recorded`, with the
 * record bodies it adds (without `authority`, which the handler adds).
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import {
  PULSE_ANSWER_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_ITEM_KINDS,
  PULSE_LINES_KIND,
  PULSE_REOPEN_KIND,
  PULSE_STATE_KIND,
  PULSE_WAITING,
  type PulseAuthority,
  type PulseOutcome,
  type PulseRecordKind,
  type PulseRefusalReason,
} from "./constants.ts";
import type { PulseFold, FoldedItem, ItemFields } from "./fold.ts";
import { lookupPulseNumber, parsePulseNumber } from "./numbers.ts";
import { EMPTY_LINES } from "./read.ts";
import { itemRuleProblem } from "./records.ts";
import { linesProblem, textProblem, type LinesInput, type ShapeProblem } from "./text-shape.ts";

/** One change of a write, as the tool or the verb gives it. */
export type PulseChangeInput = Readonly<Record<string, unknown>> & { readonly action: string };

/** One record body a change adds, without `authority`. */
export interface PlannedRecord {
  readonly kind: PulseRecordKind;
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
      /** Set for a new item: the records name the next number of this call. */
      readonly raises?: true;
    };

/** Who changes, and the means a plan needs. */
export interface PlanContext {
  readonly view: PulseFold;
  readonly group: string | null;
  readonly authority: PulseAuthority;
  readonly session: string | null;
  /** A fresh `ref` for a close. */
  readonly mint: () => string;
}

const ITEM_FIELDS = ["kind", "summary", "details", "waiting", "meanwhile", "deadline"] as const;

type Refuse = (
  reason: PulseRefusalReason,
  message: string,
  field?: string | null,
) => { readonly refusal: ChangeRefusal };

/** A value problem as a refusal. */
const invalid = (refuse: Refuse, problem: ShapeProblem) =>
  refuse("invalid", problem.message, problem.field);

/** The first problem of the given optional text fields, or `null`. */
function optionalProblem(
  change: PulseChangeInput,
  checks: ReadonlyArray<readonly [string, Parameters<typeof textProblem>[0], boolean]>,
): ShapeProblem | null {
  for (const [field, kind, nullable] of checks) {
    const value = change[field];
    if (value === undefined || (nullable && value === null)) continue;
    const problem = textProblem(kind, value, field);
    if (problem !== null) return problem;
  }
  return null;
}

function enumProblem(
  change: PulseChangeInput,
  field: string,
  list: ReadonlyArray<string>,
  nullable: boolean,
) {
  const value = change[field];
  if (value === undefined || (nullable && value === null)) return null;
  return typeof value === "string" && list.includes(value)
    ? null
    : { field, message: `${field} must be one of ${list.join(", ")}` };
}

/** Resolve a change's `number` to the one item it addresses. */
function resolveItem(
  view: PulseFold,
  change: PulseChangeInput,
  refuse: Refuse,
): { readonly item: FoldedItem } | { readonly refusal: ChangeRefusal } {
  const text = change["number"];
  const parsed = typeof text === "string" ? parsePulseNumber(text) : null;
  if (parsed === null)
    return refuse("invalid", "number must be an item number such as 12, 2.1 or 1@dev-b", "number");
  const found = lookupPulseNumber(view, parsed);
  if (found.ambiguous) {
    return refuse(
      "invalid",
      `${parsed.text} names more than one item; read them by number and ask the owner`,
      "number",
    );
  }
  const item = found.holder === null ? undefined : view.items.get(found.holder);
  if (item === undefined)
    return refuse("unknown-number", `no item has the number ${parsed.text}`, "number");
  return { item };
}

const isClosed = (item: FoldedItem): boolean => item.state === "done" || item.state === "withdrawn";

/** Plan one change at `index` against the working copy. */
export function planChange(ctx: PlanContext, change: PulseChangeInput, index: number): ChangePlan {
  const number = typeof change["number"] === "string" ? (change["number"] as string) : null;
  const refuse: Refuse = (reason, message, field = null) => ({
    refusal: { index, action: change.action, number, reason, field, message },
  });
  switch (change.action) {
    case "raise":
      return planRaise(ctx, change, refuse);
    case "checkpoint":
      return planCheckpoint(ctx, change, refuse);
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
    enumProblem(change, "waiting", PULSE_WAITING, true);
  if (problem !== null) return invalid(refuse, problem);
  const restated: ItemFields = {
    kind: change["kind"] as ItemFields["kind"],
    summary: change["summary"] as string,
    details: (change["details"] as string | null | undefined) ?? null,
    waiting: (change["waiting"] as ItemFields["waiting"] | undefined) ?? null,
    meanwhile: (change["meanwhile"] as string | null | undefined) ?? null,
    deadline: (change["deadline"] as string | null | undefined) ?? null,
  };
  const rule = itemRuleProblem(restated.kind, restated.waiting, restated.meanwhile);
  if (rule !== null) return invalid(refuse, rule);
  const key = (change["key"] as string | null | undefined) ?? null;
  const live = (ctx.group === null ? [] : (ctx.view.groups.get(ctx.group)?.items ?? [])).filter(
    (i) => i.state === "open" || i.state === "answered",
  );
  if (key !== null) {
    const same = live.find((i) => i.key === key);
    if (same !== undefined) {
      // Against the stored registers, like an edit.
      const fields = changedFields(same.stored, restated);
      if (Object.keys(fields).length === 0) {
        return { refusal: null, outcome: "already_recorded", number: same.number, records: [] };
      }
      return {
        refusal: null,
        outcome: "updated",
        number: same.number,
        records: [{ kind: PULSE_EDIT_KIND, body: { item: same.id, fields } }],
      };
    }
  } else {
    const same = live.find((i) => i.fields.summary === restated.summary);
    if (same !== undefined)
      return { refusal: null, outcome: "already_recorded", number: same.number, records: [] };
  }
  return {
    refusal: null,
    outcome: "recorded",
    number: null,
    raises: true,
    records: [
      {
        kind: PULSE_ITEM_KIND,
        body: { project: ctx.group, ...restated, key, session: ctx.session },
      },
    ],
  };
}

/**
 * The `sees` of an agent's close: the id of the latest owner answer of
 * the item in the working copy, or `null` when it holds none.
 */
const seesOf = (item: FoldedItem): string | null =>
  item.answers.findLast((a) => a.authority === "human")?.id ?? null;

/** The fields of `next` that differ from `current`. */
function changedFields(current: ItemFields, next: Partial<ItemFields>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of ITEM_FIELDS) {
    if (field in next && next[field] !== current[field]) out[field] = next[field];
  }
  return out;
}

function planCheckpoint(ctx: PlanContext, change: PulseChangeInput, refuse: Refuse): ChangePlan {
  const problem = textProblem("label", change["label"]);
  if (problem !== null) return invalid(refuse, problem);
  let group = ctx.group;
  if (change["project"] !== undefined) {
    const key = typeof change["project"] === "string" ? scopedRuleKey(change["project"]) : null;
    if (key === null || !ctx.view.groups.has(key)) {
      return refuse(
        "invalid",
        `the pulse board has no group ${String(change["project"])}`,
        "project",
      );
    }
    group = key;
  }
  if (group === null) return refuse("invalid", "a checkpoint needs a group", "project");
  const label = change["label"] as string;
  const pending = (ctx.view.groups.get(group)?.items ?? []).some(
    (i) => isClosed(i) && i.close?.checkpoint === label,
  );
  return pending
    ? {
        refusal: null,
        outcome: "recorded",
        number: null,
        records: [{ kind: PULSE_CHECKPOINT_KIND, body: { project: group, label } }],
      }
    : { refusal: null, outcome: "already_recorded", number: null, records: [] };
}

/** The value checks of an action that names an item, before the item is known. */
function itemValueProblem(change: PulseChangeInput): ShapeProblem | null {
  switch (change.action) {
    case "edit": {
      const given = ITEM_FIELDS.filter((f) => change[f] !== undefined);
      if (given.length === 0)
        return { field: "number", message: "an edit needs at least one field to change" };
      if (change["summary"] === null)
        return { field: "summary", message: "summary cannot be cleared" };
      if (change["kind"] === null) return { field: "kind", message: "kind cannot be cleared" };
      return (
        enumProblem(change, "kind", PULSE_ITEM_KINDS, false) ??
        optionalProblem(change, [
          ["summary", "summary", false],
          ["details", "details", true],
          ["meanwhile", "meanwhile", true],
          ["deadline", "date", true],
        ]) ??
        enumProblem(change, "waiting", PULSE_WAITING, true)
      );
    }
    case "close":
    case "withdraw":
      return optionalProblem(change, [
        ["answer", "answer", true],
        ["keep_until", "date", true],
        ["checkpoint", "checkpoint", true],
      ]);
    case "reopen":
      return (
        textProblem("reason", change["reason"]) ??
        optionalProblem(change, [["meanwhile", "meanwhile", true]]) ??
        enumProblem(change, "waiting", PULSE_WAITING, true)
      );
    case "answer":
      return textProblem("answer", change["text"], "text");
    default:
      return null;
  }
}

function planItemChange(ctx: PlanContext, change: PulseChangeInput, refuse: Refuse): ChangePlan {
  if (change.action === "answer" && ctx.authority !== "human") {
    return refuse("invalid", "only the owner answers an item", "action");
  }
  const values = itemValueProblem(change);
  if (values !== null) return invalid(refuse, values);
  const resolved = resolveItem(ctx.view, change, refuse);
  if ("refusal" in resolved) return resolved;
  const item = resolved.item;
  const shown = item.number;
  const ok = (outcome: PulseOutcome, records: PlannedRecord[] = []): ChangePlan => ({
    refusal: null,
    outcome,
    number: shown,
    records,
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
  const after = { ...item.stored, ...next };
  const rule = itemRuleProblem(after.kind, after.waiting, after.meanwhile);
  if (rule !== null && Object.keys(next).length > 0) return invalid(refuse, rule);

  if (ctx.authority === "agent" && item.project !== ctx.group) {
    return refuse("other-project", `item ${shown} belongs to project ${item.project}`, "number");
  }

  switch (change.action) {
    case "edit": {
      // Compared with the stored registers: a value the shown shape
      // repaired (a `continuing` with no `meanwhile` shows `blocked`) is
      // still written when the owner asks for the shown one.
      const fields = changedFields(item.stored, next);
      if (Object.keys(fields).length === 0) return ok("already_recorded");
      if (isClosed(item))
        return refuse("closed", `item ${shown} is ${item.state}; reopen it with a reason first`);
      return ok("recorded", [{ kind: PULSE_EDIT_KIND, body: { item: item.id, fields } }]);
    }
    case "close":
    case "withdraw": {
      const state = change.action === "close" ? "done" : "withdrawn";
      if (item.state === state) return ok("already_recorded");
      if (isClosed(item) && ctx.authority === "agent") {
        return refuse("closed", `item ${shown} is ${item.state}; reopen it with a reason first`);
      }
      return ok("recorded", [
        {
          kind: PULSE_STATE_KIND,
          body: {
            ref: ctx.mint(),
            item: item.id,
            round: item.round,
            state,
            answer: (change["answer"] as string | null | undefined) ?? null,
            keep_until: (change["keep_until"] as string | null | undefined) ?? null,
            checkpoint: (change["checkpoint"] as string | null | undefined) ?? null,
            // A human close is never judged by it; an agent's names the answer its device saw.
            sees: ctx.authority === "agent" ? seesOf(item) : null,
          },
        },
      ]);
    }
    case "reopen": {
      const reason = change["reason"] as string;
      if (!isClosed(item)) {
        if (item.reopenReason === reason) return ok("already_recorded");
        return refuse("not-closed", `item ${shown} is ${item.state}, not closed`);
      }
      return ok("recorded", [
        {
          kind: PULSE_REOPEN_KIND,
          body: {
            item: item.id,
            closes: item.close!.ref,
            reason,
            waiting: (change["waiting"] as string | null | undefined) ?? null,
            meanwhile: (change["meanwhile"] as string | null | undefined) ?? null,
          },
        },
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
        { kind: PULSE_ANSWER_KIND, body: { item: item.id, text: change["text"] } },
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

/** Plan the work lines of a write: `null` outcome when it carries none. */
export function planLines(
  ctx: PlanContext,
  lines: LinesInput | undefined,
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
  if (ctx.group === null) return linesRefusal("work lines need a group", "lines");
  const next = {
    now: (lines.now as string | null | undefined) ?? null,
    recent: (lines.recent as string[] | undefined) ?? [],
    next: (lines.next as string[] | undefined) ?? [],
  };
  const current = ctx.view.groups.get(ctx.group)?.lines ?? EMPTY_LINES;
  const same =
    current.now === next.now &&
    JSON.stringify(current.recent) === JSON.stringify(next.recent) &&
    JSON.stringify(current.next) === JSON.stringify(next.next);
  if (same) return { refusal: null, outcome: "already_recorded", records: [] };
  return {
    refusal: null,
    outcome: "recorded",
    records: [{ kind: PULSE_LINES_KIND, body: { project: ctx.group, ...next } }],
  };
}
