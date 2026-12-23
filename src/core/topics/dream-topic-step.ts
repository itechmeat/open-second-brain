/**
 * The topic-planning step of a dream pass, handed to the pass as one entry
 * of its step list by host or entry code.
 */

import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { describeTopicPlanning, runAutoTopicPlanning } from "./planning.ts";
import type {
  DreamOptions,
  DreamPassStep,
  DreamRunSummary,
  DreamQueuePass,
  TailStage,
} from "../dream/dream-types.ts";

/**
 * Plan topics before the render (design D9): on the dream owner's device
 * (on a brain with no owner, the view writer's), apply the answers of the
 * closed questions - routes, approved topics, derived items, proposals
 * and history verdicts (change `dream-closed-questions`, design D2); any
 * other machine plans nothing and its summary says where judgment runs.
 * Fail-open, and absent when the brain store is not in use here or on a
 * dry run.
 */
export function withTopicPass(
  summary: DreamRunSummary,
  opts: DreamOptions,
  stage?: TailStage,
  queue?: DreamQueuePass | null,
): DreamRunSummary {
  if (opts.dryRun === true) return summary;
  let started = false;
  let deadline: unknown;
  // The run's deadline holds here too, where the store is in use: a pass
  // whose deadline passed plans nothing and leaves topics to the next one.
  const safeguard = opts.safeguard;
  const runAt = opts.now;
  const report = runAutoTopicPlanning({
    ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
    // The run's own clock, when it has one: quiet topics and record times
    // follow the date the run is for.
    ...(runAt !== undefined ? { now: () => runAt.getTime() } : {}),
    ...(queue !== undefined && queue !== null ? { queue: queue.queue } : {}),
    // Asked once the store is known to be in use, before the read: the
    // stage opens there, so a machine without a store reports none.
    mayPlan: () => {
      if (!started) {
        started = true;
        stage?.start();
      }
      if (safeguard === undefined) return true;
      try {
        safeguard.checkpoint();
        return true;
      } catch (error) {
        // Planning leaves topics to the next pass, and the stream says the
        // pass stopped here, with the reason, rather than that it finished.
        deadline = error;
        return false;
      }
    },
  });
  if (deadline !== undefined) stage?.stopped(deadline);
  else if (started) stage?.done();
  if (report === null) return summary;
  // Topics created, records routed and model verdict records are writes
  // of this pass. A pass that failed midway counts what it wrote before
  // the failure.
  const wrote =
    (report.status === "planned" || report.status === "error") &&
    report.created.length +
      report.routed.length +
      report.derived +
      report.resolutions +
      report.completions +
      report.hidden +
      report.kept >
      0;
  const judgment =
    report.status === "planned"
      ? report.judgment
      : report.status === "not-owner"
        ? ("elsewhere" as const)
        : undefined;
  if (queue !== undefined && queue !== null && report.status === "planned") {
    queue.abstained += report.abstained;
  }
  if (
    queue !== undefined &&
    queue !== null &&
    (report.status === "planned" || report.status === "error")
  ) {
    queue.applied += report.applied;
  }
  return {
    ...summary,
    ...(wrote ? { changed: true } : {}),
    ...(judgment !== undefined ? { judgment } : {}),
    topics: { summary: describeTopicPlanning(report), report },
  };
}

/** The topic step of the pass list (runs first, before the board and the view). */
export function topicDreamPassStep(): DreamPassStep {
  return {
    name: "topics",
    run: ({ summary, opts, vault, stages, queue }) => {
      // A freeze or a migration that began since the pass did stops it here,
      // before a topic is planned.
      if (opts.dryRun !== true) {
        assertStoreNativeWrite({
          vault,
          ...(opts.configPath !== undefined ? { configPath: opts.configPath } : {}),
        });
      }
      return withTopicPass(summary, opts, stages.topics, queue);
    },
  };
}
