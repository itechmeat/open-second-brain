/**
 * The topic-planning step of a dream pass, handed to the pass as one entry
 * of its step list by host or entry code.
 */

import { requireOperationFacts } from "../paths/index.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import {
  requireTopicPlanning,
  TOPIC_PLANNING_MEMBERS,
  type TopicPlanningOperations,
} from "./decide-questions.ts";
import { runAutoTopicPlanning } from "./planning.ts";
import type {
  DreamOptions,
  DreamPassStep,
  DreamQueuePass,
  DreamRunSummary,
  MergeProposal,
  TailStage,
  TopicPlanningReport,
  TopicShortfall,
} from "../dream/index.ts";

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
  operations: TopicPlanningOperations,
  stage?: TailStage,
  queue?: DreamQueuePass | null,
): DreamRunSummary {
  requireTopicPlanning({ place: opts.place, operations }, "the topic step of a dream pass");
  if (opts.dryRun === true) return summary;
  let started = false;
  let deadline: unknown;
  // The run's deadline holds here too, where the store is in use: a pass
  // whose deadline passed plans nothing and leaves topics to the next one.
  const safeguard = opts.safeguard;
  const runAt = opts.now;
  const report = runAutoTopicPlanning({
    place: opts.place,
    operations,
    configPath: opts.place.configPath,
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

/**
 * The topic step of the pass list (runs first, before the board and the
 * view). The pass is synchronous, so its caller loads `operations` first.
 * What they lack is refused by name here, so a caller that makes the step
 * before its other work writes nothing first.
 */
export function topicDreamPassStep(operations: TopicPlanningOperations): DreamPassStep {
  requireOperationFacts(
    operations,
    Object.keys(TOPIC_PLANNING_MEMBERS),
    "the topic step of a dream pass",
  );
  return {
    name: "topics",
    run: ({ summary, opts, vault, stages, queue }) => {
      // A freeze or a migration that began since the pass did stops it here,
      // before a topic is planned.
      if (opts.dryRun !== true) {
        assertStoreNativeWrite({ vault, configPath: opts.place.configPath });
      }
      return withTopicPass(summary, opts, operations, stages.topics, queue);
    },
  };
}

// ----- The line of the report ------------------------------------------------

/** One line for the dream report. */
export function describeTopicPlanning(report: TopicPlanningReport): string {
  switch (report.status) {
    case "no-writer":
      return "no machine plans topics yet (no view writer)";
    case "not-owner":
      return `this machine plans no topics; topic judgment runs on the dream owner's device ${report.owner}`;
    case "not-writer":
      return `this machine plans no topics; the view writer is ${report.writer}`;
    case "incomplete-read":
      return "topics were not planned: some shards could not be read";
    case "released":
      return `topics were not planned: the view writer role moved to ${report.to}`;
    case "waiting-for-claim":
      return "this machine just took the view writer role; it plans topics from its next pass";
    case "raced":
      return "topics were not planned: another pass wrote topic records meanwhile";
    case "deferred":
      return "topics were not planned: the pass ran out of time while it waited for the planning lock";
    case "error":
      return describeError(report);
    case "planned":
      return (
        `${report.created.length} topic(s) created, ${report.routed.length} record(s) routed, ` +
        `${report.merges.length} merge and ${report.splits.length} split proposal(s)` +
        `${modelMergeNote(report.merges)}, ${report.quiet.length} quiet topic(s)` +
        decidedNote(report) +
        invalidNote(report) +
        shortfallNote(report)
      );
  }
}

/**
 * The topics the pass planned but did not create because the fold would
 * refuse their record (a project name too long for a topic scope): their
 * records stay free, so without this a pass that made nothing for that
 * reason would name no cause.
 */
function invalidNote(report: Extract<TopicPlanningReport, { status: "planned" }>): string {
  if (report.invalidCreates.length === 0) return "";
  const named = report.invalidCreates
    .slice(0, SHORTFALLS_NAMED)
    .map((c) => `${c.scope.slice(0, 80)}${c.scope.length > 80 ? "..." : ""} (${c.reason})`);
  const rest = report.invalidCreates.length - named.length;
  return (
    `; ${plural(report.invalidCreates.length, "planned topic was", "planned topics were")} not ` +
    `created because the topic record would be refused: ${named.join("; ")}` +
    (rest > 0 ? `; and ${rest} more` : "")
  );
}

/** Projects a pass that created nothing names, at most. */
const SHORTFALLS_NAMED = 3;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "2 notes, 1 signal and 1 decision": the kinds a group holds. */
function kindsText(kinds: TopicShortfall["closest"]["kinds"]): string {
  const parts = [
    ...(kinds.note > 0 ? [plural(kinds.note, "note", "notes")] : []),
    ...(kinds.signal > 0 ? [plural(kinds.signal, "signal", "signals")] : []),
    ...(kinds.decision > 0 ? [plural(kinds.decision, "decision", "decisions")] : []),
  ];
  return parts.length <= 1
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** Why the records no topic holds got no topic. */
function shortfallText(
  s: TopicShortfall,
  thresholds: Extract<TopicPlanningReport, { status: "planned" }>["thresholds"],
): string {
  const reasons: string[] = [];
  if (s.free > 0) {
    const { records, sessions, kinds } = s.closest;
    const more = [
      ...(records < thresholds.minRecords
        ? [plural(thresholds.minRecords - records, "more record", "more records")]
        : []),
      ...(sessions < thresholds.minSessions
        ? [plural(thresholds.minSessions - sessions, "more session", "more sessions")]
        : []),
    ];
    reasons.push(
      `of the ${plural(s.free, "record", "records")} no topic holds, the group of related records closest to a topic ` +
        `has ${plural(records, "record", "records")} (${kindsText(kinds)}) from ` +
        `${plural(sessions, "session", "sessions")}` +
        (more.length > 0
          ? `, ${more.join(" and ")} short of a topic, which needs ${thresholds.minRecords} records ` +
            `from ${thresholds.minSessions} sessions (topics.new_min_records, topics.new_min_sessions)`
          : ""),
    );
  }
  if (s.belowBar > 0) {
    reasons.push(
      `${plural(s.belowBar, "group of related records is", "groups of related records are")} ` +
        `below the bar for a new topic, which needs ${thresholds.minNotes} notes or decisions ` +
        `from ${thresholds.minNoteSessions} sessions on ${thresholds.minNoteDays} days, the newest ` +
        `within ${thresholds.quietDays} days (topics.new_min_notes, topics.new_min_note_sessions, ` +
        "topics.new_min_note_days, topics.quiet_days); rule signals never count",
    );
  }
  if (s.asked > 0) {
    reasons.push(
      `${plural(s.asked, "group that qualified waits", "groups that qualified wait")} for the ` +
        "dream agent's approval and wording",
    );
  }
  if (s.vetoed > 0) {
    reasons.push(
      `a decision model vetoed ${plural(s.vetoed, "group", "groups")} that qualified, for this pass`,
    );
  }
  if (s.heldBack > 0) {
    reasons.push(
      `${plural(s.heldBack, "record", "records")} a topic once held (an undone topic or assignment) ` +
        "are routed to a fitting topic but never grouped again",
    );
  }
  return reasons.join("; ");
}

/**
 * Why a pass that created nothing made no topic of the records no topic
 * holds: the group of related records closest to a topic, with how many
 * more records or sessions a topic needs, the groups a decision model
 * vetoed, and the records held back because a topic held them once.
 */
function shortfallNote(report: Extract<TopicPlanningReport, { status: "planned" }>): string {
  if (report.created.length > 0 || report.shortfall === null) return "";
  const text = shortfallText(report.shortfall, report.thresholds);
  return text === "" ? "" : `; no topic was made: ${text}`;
}

/** ", N decided by a decision model" when records of the pass carry a verdict (design D10). */
function decidedNote(
  report: Extract<TopicPlanningReport, { status: "planned" } | { status: "error" }>,
): string {
  const decided =
    report.routed.filter((r) => r.verdict !== undefined).length +
    report.created.filter((c) => c.verdict !== undefined).length +
    report.derived +
    report.resolutions +
    report.completions +
    report.hidden +
    report.kept;
  return decided > 0 ? `, ${decided} decided by a decision model` : "";
}

/** A failed pass: its error, and what landed before it. */
function describeError(report: Extract<TopicPlanningReport, { status: "error" }>): string {
  const done = report.created.length + report.routed.length;
  const landed =
    done > 0
      ? ` (${report.created.length} topic(s) created and ${report.routed.length} record(s) routed before it)`
      : "";
  return `topics could not be planned: ${report.error}${landed}${decidedNote(report)}`;
}

/** The model-judged merge proposals, with their confidence (design D10). */
function modelMergeNote(merges: ReadonlyArray<MergeProposal>): string {
  const judged = merges.filter((m) => m.verdict !== undefined);
  if (judged.length === 0) return "";
  return (
    ` (of which ${judged.length} judged by a decision model, confidence ` +
    judged.map((m) => m.verdict!.confidence.toFixed(2)).join(", ") +
    ")"
  );
}
