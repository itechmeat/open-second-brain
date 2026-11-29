/**
 * The `capture` action of `runBoardAction` and its text (change
 * task-board, WP9; design D9.1, D6.4; lead rulings 1, 3 and 4 on the code
 * review of WP9). `captureItems` (`capture.ts`) does the work; this module
 * shapes its answer:
 *
 *  - one line per item: the outcome, the card's identity and state, its
 *    project, and the title last; a `created` or `accepted` card whose
 *    quote is relayed (`checked: false`, the agent's or the person's word,
 *    design D6.7) says "relayed, not checked"; an `on-board` answer whose
 *    receipt was not written says "not recorded; send again"; a refused
 *    item names its code;
 *  - a last line when the projected items were not read whole (`partial`,
 *    naming the sources), as every other answer of a read that is not
 *    whole says so.
 */

import { captureItems, type CaptureContext } from "./capture.ts";
import type { CaptureAnswer } from "./capture-check.ts";
import { COLUMN_INBOX } from "./constants.ts";
import type { BoardWriteChannel } from "./write.ts";

/** One line per item of a capture's answer, and the partial line when the read was not whole. */
export function renderCaptureText(answer: CaptureAnswer): string {
  if (answer.refused !== null) return answer.refused.message;
  const lines = answer.results.map((r) => {
    if (r.refusal !== null) return `refused ${r.refusal.code}: ${r.title}: ${r.refusal.message}`;
    if (r.notRecorded === true)
      return `${r.result} ${r.identity}: not recorded; send again: ${r.title}`;
    const where =
      r.project === null ? "no project" : `project ${r.project} (${r.projectVia ?? "explicit"})`;
    const state = r.state === null ? "" : ` ${r.state},`;
    const relayed = r.relayed === true ? ", relayed, not checked" : "";
    return `${r.result} ${r.identity}:${state} ${where}${relayed}: ${r.title}`;
  });
  const sources = answer.partial?.sources ?? [];
  if (sources.length > 0) {
    lines.push(
      `not read whole: ${sources.join(", ")}; a capture restating an item there may have made a card`,
    );
  }
  return lines.join("\n");
}

/** The answer of the `capture` action, in the shape `runBoardAction` gives every action. */
export interface CaptureActionAnswer {
  readonly changed: ReadonlyArray<{
    identity: string;
    before: string | null;
    after: string | null;
  }>;
  readonly answer: Readonly<Record<string, unknown>> | null;
  readonly text: string;
  readonly refusal: { code: string; message: string; names: ReadonlyArray<string> } | null;
}

/**
 * The `capture` action of `runBoardAction` (design D9.1): the request's
 * items, its own `project` field as given and its session. The caller has
 * checked the reach and the partition; `captureItems` checks them again.
 */
export function captureAction(
  vault: string | null,
  request: {
    readonly items?: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly project?: string;
    readonly session?: string;
  },
  context: Omit<CaptureContext, "project" | "channel"> & { readonly channel: BoardWriteChannel },
): CaptureActionAnswer {
  const channel = context.channel;
  if (channel === "queue" || channel === "rule") {
    throw new Error(`brain_board: capture is not written on the ${channel} channel`);
  }
  const session = request.session?.trim() || context.session || null;
  const answer = captureItems(vault, request.items ?? [], {
    ...context,
    channel,
    session,
    ...(request.project !== undefined ? { project: request.project } : {}),
  });
  if (answer.refused !== null) {
    const { code, message, field } = answer.refused;
    return {
      changed: [],
      answer: null,
      text: message,
      refusal: { code, message, names: field === null ? [] : [field] },
    };
  }
  const changed = answer.results
    .filter((r) => r.result === "created" || r.result === "accepted")
    .map((r) => ({
      identity: r.identity!,
      before: r.result === "created" ? null : COLUMN_INBOX,
      after: r.state,
    }));
  return {
    changed,
    answer: {
      results: answer.results,
      ...(answer.partial !== undefined ? { partial: answer.partial } : {}),
    },
    text: renderCaptureText(answer),
    refusal: null,
  };
}
