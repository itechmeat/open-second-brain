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
import type { DreamHost } from "../../dream/index.ts";

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 */
export function dreamPassHost(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
): DreamHost {
  return {
    passSteps: [topicDreamPassStep(), boardDreamPassStep(), viewDreamPassStep(pulse, boardPage)],
    healEnrichment: (vault, options) => runHealEnrichment(vault, options),
    boardHost,
    openReceiptBatch,
    collectBetweenSteps,
    writeWarning: (line) => void process.stderr.write(line),
  };
}

/** The host record of a pass an entry runs other work before. */
export interface DreamHostAtStart {
  /** The record without a board page, for the check before that work. */
  readonly checked: DreamHost;
  /** The record the pass runs with, its board page step loaded now. */
  readonly load: () => Promise<DreamHost>;
}

/**
 * The host record of a live dream pass whose board page step is loaded when
 * the pass is about to start, for an entry that runs other work before it
 * (the maintenance lane): the step looks for the page of the store
 * `configPath` names at that moment. The record without the page is there
 * at once, so that what it lacks is refused before that work.
 */
export function dreamPassHostAtStart(
  boardHost: BoardHost,
  pulse: PulseViewOperations,
  configPath: string,
): DreamHostAtStart {
  return {
    checked: dreamPassHost(boardHost, pulse, null),
    load: async () => dreamPassHost(boardHost, pulse, await pulse.boardPage.load(configPath)),
  };
}
