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
import { collectBetweenSteps } from "../../runtime/collect-garbage.ts";
import { topicDreamPassStep } from "../../topics/dream-topic-step.ts";
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import type { TopicPlanningOperations } from "../../topics/decide-questions.ts";
import type { DreamHost } from "../../dream/index.ts";

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 * `topics` is what the topic step plans with (`loadTopicPassOperations`).
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
  topics: TopicPlanningOperations,
): DreamHost {
  return {
    passSteps: [
      topicDreamPassStep(topics),
      boardDreamPassStep(),
      viewDreamPassStep(pulse, boardPage),
    ],
    healEnrichment: runHealEnrichment,
    boardHost,
    openReceiptBatch,
    collectBetweenSteps,
    writeWarning: (line) => void process.stderr.write(line),
  };
}

/** The host of one pass: a pass that writes takes the step of the board page of `configPath` too. */
export async function dreamPassHostFor(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
  writes: boolean,
  topics: TopicPlanningOperations,
): Promise<DreamHost> {
  return dreamPassHost(
    boardHost,
    pulse,
    writes ? await pulse.boardPage.load(configPath) : null,
    topics,
  );
}

/**
 * The host record of a live dream pass whose board page step is loaded when
 * the pass is about to start, for an entry that runs other work before it
 * (the maintenance lane): the step looks for the page of the store
 * `configPath` names at that moment.
 */
export function dreamPassHostAtStart(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
): () => Promise<DreamHost> {
  return async () => {
    const { loadTopicPassOperations } = await import("../../topics/dream-operations.ts");
    return dreamPassHostFor(boardHost, pulse, configPath, true, await loadTopicPassOperations());
  };
}
