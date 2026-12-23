/**
 * The production pass steps and heal-enrichment operation that host or
 * entry code hands to a live dream pass. The portable dream module imports
 * none of these later modules; the caller builds this record at its call
 * point.
 */

import { runHealEnrichment } from "../heal-run.ts";
import { boardDreamPassStep } from "../../board/dream-step.ts";
import { openReceiptBatch } from "../../commitments/decisions/receipts.ts";
import {
  MissingOperationError,
  requirePolicyOperations,
  type BoardHost,
} from "../../paths/index.ts";
import type { BoardPageStep, PulseViewOperations } from "../../pulse/view-operations.ts";
import { viewDreamPassStep, type TransitionImport } from "../../view/dream-view-step.ts";
import { openTopics, type TopicPlanningOperations } from "../../topics/index.ts";
import type { DreamHost, DreamPassStep } from "../../dream/index.ts";

/** What a pass that writes takes of the store migration: the import before the render and the lane id repair. */
export interface DreamPassMigration
  extends TransitionImport, Pick<DreamHost, "repairLaneEntryIds"> {}

/** The repair of a record made before its pass: refused by name, never left out. */
const withoutLaneRepair = (): never => {
  throw new MissingOperationError("a live dream pass requires repairLaneEntryIds from the caller");
};

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 * `topicStep` is the topic step (`topicDreamPassStep` of the topics door),
 * and `collectBetweenSteps` the collection of the host between two steps.
 * `transition` is the import of late legacy writes before the render with what
 * it takes of the rules module, and the repair of misfiled lane ids before the
 * scan, or `null` for a record no pass writes with.
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
  topicStep: DreamPassStep,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
  transition: DreamPassMigration | null,
): DreamHost {
  return {
    passSteps: [topicStep, boardDreamPassStep(), viewDreamPassStep(pulse, boardPage, transition)],
    healEnrichment: runHealEnrichment,
    boardHost,
    openReceiptBatch,
    collectBetweenSteps,
    repairLaneEntryIds: transition?.repairLaneEntryIds ?? withoutLaneRepair,
    writeWarning: (line) => void process.stderr.write(line),
  };
}

/** The host record of a pass an entry runs other work before, made with the operations of its topic step. */
export interface DreamHostAtStart {
  /** The record without a board page, for the check before that work. */
  readonly checked: (topics: TopicPlanningOperations) => Promise<DreamHost>;
  /** The record the pass runs with, its board page step loaded now. */
  readonly load: (topics: TopicPlanningOperations) => Promise<DreamHost>;
}

/**
 * The host of one pass: a pass that writes takes the step of the board page of `configPath` and
 * the import of late legacy writes too, both loaded before it starts.
 * `topics` is what the topic step plans with (`loadTopicPassOperations`).
 */
export async function dreamPassHostFor(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
  writes: boolean,
  topics: TopicPlanningOperations,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
  transition: () => Promise<DreamPassMigration>,
): Promise<DreamHost> {
  requirePolicyOperations({ transition }, ["transition"], "the host record of a dream pass");
  const { topicDreamPassStep } = await openTopics().step();
  return dreamPassHost(
    boardHost,
    pulse,
    writes ? await pulse.boardPage.load(configPath) : null,
    topicDreamPassStep(topics),
    collectBetweenSteps,
    writes ? await transition() : null,
  );
}

/**
 * The host record of a live dream pass whose board page step is loaded when
 * the pass is about to start, for an entry that runs other work before it
 * (the maintenance lane): the step looks for the page of the store
 * `configPath` names at that moment. The record without the page is
 * made before that work, so that what it lacks is refused there.
 */
export function dreamPassHostAtStart(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
  transition: () => Promise<DreamPassMigration>,
): DreamHostAtStart {
  const hostFor = (writes: boolean, topics: TopicPlanningOperations) =>
    dreamPassHostFor(boardHost, pulse, configPath, writes, topics, collectBetweenSteps, transition);
  return {
    checked: (topics) => hostFor(false, topics),
    load: (topics) => hostFor(true, topics),
  };
}
