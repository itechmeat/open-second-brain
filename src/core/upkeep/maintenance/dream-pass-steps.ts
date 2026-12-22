/**
 * The production pass steps and heal-enrichment operation that host or
 * entry code hands to a live dream pass. The portable dream module imports
 * none of these later modules; the caller builds this record at its call
 * point.
 */

import { runHealEnrichment } from "../heal-run.ts";
import "./board-dream-work.ts";
import { boardDreamPassStep } from "../../board/dream-step.ts";
import type { BoardDreamInputs, BoardStoreSource } from "../../board/index.ts";
import { openReceiptBatch } from "../../commitments/decisions/receipts.ts";
import type { BoardHost } from "../../paths/index.ts";
import type { BoardPageStep, PulseViewOperations } from "../../pulse/view-operations.ts";
import { collectBetweenSteps } from "../../runtime/collect-garbage.ts";
import { topicDreamPassStep } from "../../topics/dream-topic-step.ts";
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import { openDream, type DreamHost } from "../../dream/index.ts";

/**
 * What the board takes part in a pass with: the host, the store of the one
 * configuration of the pass, and the functions of the pass, loaded here so
 * that an entry has them before its first write.
 */
export async function boardDreamInputs(
  boardHost: BoardHost,
  source: BoardStoreSource,
): Promise<BoardDreamInputs> {
  const {
    dreamQueueForPass,
    dreamWorkItemBody,
    produceWork,
    readDreamOwner,
    readDreamWork,
    recheckAccepted,
    withDreamPassLock,
  } = await openDream().groups("queue", "owner");
  return {
    boardHost,
    source,
    dream: {
      dreamQueueForPass,
      dreamWorkItemBody,
      produceWork,
      readDreamOwner,
      readDreamWork,
      recheckAccepted,
      withDreamPassLock,
    },
  };
}

/** The heal enrichment of a pass, for an entry that runs that step alone. */
export const passHealEnrichment: DreamHost["healEnrichment"] = (vault, options) =>
  runHealEnrichment(vault, options);

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 */
export function dreamPassHost(
  board: BoardDreamInputs,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
): DreamHost {
  return {
    passSteps: [
      topicDreamPassStep(),
      boardDreamPassStep(board),
      viewDreamPassStep(pulse, boardPage),
    ],
    healEnrichment: passHealEnrichment,
    boardHost: board.boardHost,
    openReceiptBatch,
    collectBetweenSteps,
    writeWarning: (line) => void process.stderr.write(line),
  };
}

/**
 * The host record of a live dream pass whose board page step is loaded when
 * the pass is about to start, for an entry that runs other work before it
 * (the maintenance lane): the step looks for the page of the store
 * `configPath` names at that moment.
 */
export function dreamPassHostAtStart(
  boardHost: BoardHost,
  source: BoardStoreSource,
  pulse: PulseViewOperations,
  configPath: string,
): () => Promise<DreamHost> {
  return async () =>
    dreamPassHost(
      await boardDreamInputs(boardHost, source),
      pulse,
      await pulse.boardPage.load(configPath),
    );
}
