/**
 * The plan of a `checkpoint` change (design D4; spec `pulse-board` "A
 * checkpoint declared again writes nothing"), split out of `outcomes.ts`
 * so that module stays under its size: the group the change's `project`
 * names, whether a closed item of the group waits for the label, and the
 * one record a declaration adds.
 *
 * Imports types, the text shape and the key rule only.
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import {
  PULSE_CHECKPOINT_DECLARED_KIND,
  PULSE_OUTSIDE_GROUP,
  PULSE_OUTSIDE_LETTERS,
  type PulseRefusalReason,
} from "./constants.ts";
import type { FoldedItem } from "./fold.ts";
import type { ChangePlan, ChangeRefusal, PlanContext, PulseChangeInput } from "./change-context.ts";
import { textProblem } from "./text-shape.ts";

const isClosed = (item: FoldedItem): boolean => item.state === "done" || item.state === "withdrawn";

/**
 * The group a checkpoint's `project` names (design D4): a group's key,
 * else a project's letters, `q` naming outside projects; `null` for none.
 */
function namedGroup(view: PlanContext["view"], named: unknown): string | null {
  if (typeof named !== "string") return null;
  const key = scopedRuleKey(named);
  if (key !== null && view.groups.has(key)) return key;
  if (named === PULSE_OUTSIDE_LETTERS) return PULSE_OUTSIDE_GROUP;
  return [...view.projects.values()].find((p) => p.letters === named)?.key ?? null;
}

/** Plan a `checkpoint` change at `index` against the working copy. */
export function planCheckpoint(
  ctx: PlanContext,
  change: PulseChangeInput,
  index: number,
): ChangePlan {
  const refuse = (
    reason: PulseRefusalReason,
    message: string,
    field: string | null = null,
  ): { readonly refusal: ChangeRefusal } => ({
    refusal: {
      index,
      action: change.action,
      number: typeof change["number"] === "string" ? change["number"] : null,
      reason,
      field,
      message,
    },
  });
  const invalid = (problem: { readonly message: string; readonly field: string }) =>
    refuse("invalid", problem.message, problem.field);
  const problem = textProblem("label", change["label"]);
  if (problem !== null) return invalid(problem);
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
