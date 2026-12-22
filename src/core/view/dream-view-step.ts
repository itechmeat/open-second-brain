/**
 * The view-render step of a dream pass, handed to the pass as one entry of
 * its step list by host or entry code.
 */

import type { BoardPageStep } from "../pulse/view-operations.ts";
import { describeAutoView, runAutoViewPass } from "./auto-render.ts";
import { VIEW_DREAM_BUDGET_MS } from "./constants.ts";
import {
  isMissingOperation,
  requireBoardPageMembers,
  requireViewDreamPorts,
  type ViewDreamPorts,
} from "./ports.ts";
import type {
  DreamOptions,
  DreamPassStep,
  DreamRunSummary,
  TailStage,
} from "../dream/dream-types.ts";

/**
 * Render the human view at the end of a pass that wrote (design D7): the
 * view writer keeps its pages current, any other machine writes none and
 * its summary names the writer. Bounded by a time budget: pages it does
 * not reach are deferred to the next pass and counted. Fail-open, and
 * absent when the brain store is not in use here, so such a summary is
 * byte-identical to before.
 */
export function withViewPass(
  summary: DreamRunSummary,
  opts: DreamOptions,
  stage: TailStage | undefined,
  ports: ViewDreamPorts,
  boardPage: BoardPageStep | null,
): DreamRunSummary {
  requireViewDreamPorts(ports, "withViewPass");
  requireBoardPageMembers(boardPage, "withViewPass");
  if (opts.dryRun === true) return summary;
  // The later check of the rules about the person, before the render, so a
  // rule it holds back leaves About me on this very pass. Fail-open: a
  // check that cannot run leaves the pages as they were.
  try {
    // The pass's own clock, so a pass run for another instant stamps it.
    const at = opts.now ?? new Date();
    ports.rules.holdBackMisfiled({
      now: at,
      ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
    });
    ports.rules.writeRuleSummary(at, opts.configPath);
  } catch (err) {
    if (isMissingOperation(err)) throw err;
    // the next pass checks again
  }
  let started = false;
  const result = runAutoViewPass({
    trigger: "dream",
    pulse: ports.pulse,
    host: ports.host,
    steps: ports.steps,
    rules: ports.rules,
    boardPage,
    onStart: () => {
      started = true;
      stage?.start();
    },
    budgetMs: opts.viewBudgetMs ?? VIEW_DREAM_BUDGET_MS,
    ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
  });
  if (started) stage?.done();
  if (result === null) return summary;
  return {
    ...summary,
    view: {
      status: result.status,
      summary: describeAutoView(result),
      ...(result.status === "not-writer" ? { writer: result.writer } : {}),
      ...(result.status === "rendered"
        ? { deferred: result.pages.filter((p) => p.status === "deferred").length }
        : {}),
    },
  };
}

/**
 * The view step of the pass list (runs last, after the topic and board
 * steps), with the board page step the entry loaded: `null` when the store
 * has no page, or for a pass that renders no view. What the caller left out
 * is refused here, where the step is built, so a dream pass never ends half
 * done for it.
 */
export function viewDreamPassStep(
  ports: ViewDreamPorts,
  boardPage: BoardPageStep | null,
): DreamPassStep {
  requireViewDreamPorts(ports, "viewDreamPassStep");
  requireBoardPageMembers(boardPage, "viewDreamPassStep");
  return {
    name: "view",
    run: ({ summary, opts, stages }) => withViewPass(summary, opts, stages.view, ports, boardPage),
  };
}
