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
 * (`other-project`), its state (`closed`, `not-closed`). A change that
 * passes answers `recorded`, `updated` or `already_recorded`, with the
 * record bodies it adds (without `authority`, which the handler adds).
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import {
  PULSE_CHECKPOINT_DECLARED_KIND,
  PULSE_OUTSIDE_GROUP,
  PULSE_OUTSIDE_LETTERS,
  PULSE_ITEM_KINDS,
  PULSE_LINES_SESSION_KIND,
  PULSE_RAISE_KIND,
  PULSE_TRANSITION_KIND,
  PULSE_WAITING,
  type PulseAuthority,
  type PulseOutcome,
  type PulseRefusalReason,
  type PulseTransitionOp,
  type PulseV2RecordKind,
} from "./constants.ts";
import type { PulseFold, FoldedItem, ItemFields } from "./fold.ts";
import type { PulseDiffOp } from "./types.ts";
import {
  buildSpellingIndex,
  listSpellingItems,
  parseSpelling,
  resolveSpelling,
} from "./resolver.ts";
import { isUlid } from "../store/ulid.ts";
import { pulseLanguage } from "./i18n.ts";
import { itemRuleProblem } from "./records.ts";
import {
  changeTextProblem,
  linesProblem,
  textProblem,
  type LinesInput,
  type ShapeProblem,
} from "./text-shape.ts";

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
    };

/** Who changes, and the means a plan needs. */
export interface PlanContext {
  readonly view: PulseFold;
  readonly group: string | null;
  readonly authority: PulseAuthority;
  readonly session: string | null;
  /** A fresh `ref` for a close. */
  readonly mint: () => string;
  /** The board language: the row of phrases a change text is checked against, and its fixed sentences. */
  readonly language: string;
}

/**
 * The `text` of the record a change of an item writes (design D15): an
 * agent's `change_text`, trimmed and checked by the rule; for the owner's
 * command, which takes no text, the fixed sentence of `op` in the board
 * language.
 */
function changeTextOf(
  ctx: PlanContext,
  change: PulseChangeInput,
  op: PulseDiffOp,
  refuse: Refuse,
): { readonly text: string } | { readonly refusal: ChangeRefusal } {
  if (ctx.authority !== "agent") return { text: fixedSentence(ctx.language, op) };
  const problem = changeTextProblem(change["change_text"], ctx.language);
  if (problem !== null) return invalid(refuse, problem);
  return { text: (change["change_text"] as string).trim() };
}

/** The op of an item's recent changes each action other than a raise makes (design D15). */
const ITEM_CHANGE_OPS: Readonly<Record<string, PulseDiffOp>> = {
  edit: "edited",
  close: "closed",
  withdraw: "withdrawn",
  reopen: "reopened",
  answer: "answered",
};

/** The fixed sentence of `op` in the board language `language` (design D15). */
const fixedSentence = (language: string, op: PulseDiffOp): string =>
  pulseLanguage(language).strings.changeSentence[op];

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
      "number must be an item token such as osb4, or a number such as 12, 2.1 or 1@dev-b",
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
        records: [transition(ctx, same.id, "edited", { fields, text: text.text })],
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
        kind: PULSE_RAISE_KIND,
        body: { ...restated, key, session: ctx.session, text: text.text },
      },
    ],
  };
}

/**
 * A change of an item as the record kind beside 2.2.0 (design D12.1),
 * whatever release raised the item: a `pulse-transition` naming the
 * item's id (a 2.2.0 item's `ref`) and its op, with the session stamp of
 * an agent that has one, which keeps the session's block of work lines
 * on the board (design D11.2).
 */
function transition(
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

/** The fields of `next` that differ from `current`. */
function changedFields(current: ItemFields, next: Partial<ItemFields>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of ITEM_FIELDS) {
    if (field in next && next[field] !== current[field]) out[field] = next[field];
  }
  return out;
}

/**
 * The group a checkpoint's `project` names (design D4): a group's key,
 * else a project's letters, `q` naming outside projects; `null` for none.
 */
function namedGroup(view: PulseFold, named: unknown): string | null {
  if (typeof named !== "string") return null;
  const key = scopedRuleKey(named);
  if (key !== null && view.groups.has(key)) return key;
  if (named === PULSE_OUTSIDE_LETTERS) return PULSE_OUTSIDE_GROUP;
  return [...view.projects.values()].find((p) => p.letters === named)?.key ?? null;
}

function planCheckpoint(ctx: PlanContext, change: PulseChangeInput, refuse: Refuse): ChangePlan {
  const problem = textProblem("label", change["label"]);
  if (problem !== null) return invalid(refuse, problem);
  let group = ctx.group;
  if (change["project"] !== undefined) {
    group = namedGroup(ctx.view, change["project"]);
    if (group === null) {
      return refuse(
        "invalid",
        `the pulse board has no group ${String(change["project"])}`,
        "project",
      );
    }
  }
  if (group === null) return refuse("invalid", "a checkpoint needs a group", "project");
  const label = change["label"] as string;
  const named = ctx.view.groups.get(group);
  const pending = (named?.items ?? []).some((i) => isClosed(i) && i.close?.checkpoint === label);
  if (!pending) return { refusal: null, outcome: "already_recorded", number: null, records: [] };
  // The record names the group by its project's id (design D12): a 2.2.0
  // group no write from its folder has adopted yet has none.
  if (named === undefined || named.id === null)
    return refuse(
      "invalid",
      `the group ${group} was written by an earlier version and no write from its folder has ` +
        "adopted it yet, so a checkpoint cannot name it",
      "project",
    );
  return {
    refusal: null,
    outcome: "recorded",
    number: null,
    // The session stamp of an agent that has one: a declaration is its
    // session's board write, which keeps its block (design D11.2).
    records: [
      {
        kind: PULSE_CHECKPOINT_DECLARED_KIND,
        body: {
          project_id: named.id,
          label,
          ...(ctx.session !== null ? { session: ctx.session } : {}),
        },
      },
    ],
  };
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
  const ok = (outcome: PulseOutcome, records: PlannedRecord[] = []): ChangePlan => ({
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
  const after = { ...item.stored, ...next };
  const rule = itemRuleProblem(after.kind, after.waiting, after.meanwhile);
  if (rule !== null && Object.keys(next).length > 0) return invalid(refuse, rule);

  // The owner's answer relayed by id is recorded whatever the caller's
  // project (design D6); doing the work and closing stay with the item's.
  if (ctx.authority === "agent" && !relayed && item.project !== ctx.group) {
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
      return ok("recorded", [transition(ctx, item.id, "edited", { fields, text: text.text })]);
    }
    case "close":
    case "withdraw": {
      const state = change.action === "close" ? "done" : "withdrawn";
      if (item.state === state) return ok("already_recorded");
      if (isClosed(item) && ctx.authority === "agent") {
        return refuse("closed", `item ${shown} is ${item.state}; reopen it with a reason first`);
      }
      return ok("recorded", [
        transition(ctx, item.id, state === "done" ? "closed" : "withdrawn", {
          text: text.text,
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
        transition(ctx, item.id, "answered", { answer: change["text"], text: text.text }),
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
  if (same) return { refusal: null, outcome: "already_recorded", records: [] };
  return {
    refusal: null,
    outcome: "recorded",
    records: [
      {
        kind: PULSE_LINES_SESSION_KIND,
        body: { project_id: projectId, session: ctx.session, ...next },
      },
    ],
  };
}
