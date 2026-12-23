/**
 * The production pass steps and heal-enrichment operation that host or
 * entry code hands to a live dream pass. The portable dream module imports
 * none of these later modules; the caller builds this record at its call
 * point.
 */

import { runHealEnrichment } from "../heal-run.ts";
import { boardDreamPassStep } from "../../board/dream-step.ts";
import { openReceiptBatch } from "../../commitments/decisions/receipts.ts";
import type { BoardHost } from "../../paths/index.ts";
import type { BoardPageStep, PulseViewOperations } from "../../pulse/view-operations.ts";
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import { openTopics, type TopicPlanningOperations } from "../../topics/index.ts";
import type { DreamHost, DreamPassStep } from "../../dream/index.ts";

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 * `topicStep` is the topic step (`topicDreamPassStep` of the topics door),
 * and `collectBetweenSteps` the collection of the host between two steps.
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
  topicStep: DreamPassStep,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
): DreamHost {
  return {
    passSteps: [topicStep, boardDreamPassStep(), viewDreamPassStep(pulse, boardPage)],
    healEnrichment: runHealEnrichment,
    boardHost,
    openReceiptBatch,
    collectBetweenSteps,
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
 * The host of one pass: a pass that writes takes the step of the board page of `configPath` too.
 * `topics` is what the topic step plans with (`loadTopicPassOperations`).
 */
export async function dreamPassHostFor(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
  writes: boolean,
  topics: TopicPlanningOperations,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
): Promise<DreamHost> {
  const { topicDreamPassStep } = await openTopics().step();
  return dreamPassHost(
    boardHost,
    pulse,
    writes ? await pulse.boardPage.load(configPath) : null,
    topicDreamPassStep(topics),
    collectBetweenSteps,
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
): DreamHostAtStart {
  return {
    checked: (topics) =>
      dreamPassHostFor(boardHost, pulse, configPath, false, topics, collectBetweenSteps),
    load: (topics) =>
      dreamPassHostFor(boardHost, pulse, configPath, true, topics, collectBetweenSteps),
  };
}
