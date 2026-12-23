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
import { viewDreamPassStep } from "../../view/dream-view-step.ts";
import { openTopics, type TopicPlanningOperations } from "../../topics/index.ts";
import { openDream, type DreamHost, type DreamPassStep } from "../../dream/index.ts";

/**
 * What the board takes part in a pass with: the host, the store of the one
 * configuration of the pass, and the functions of the pass, loaded here so
 * that an entry has them before its first write.
 */
export async function boardDreamInputs(
  boardHost: BoardHost,
  source: BoardStoreSource,
): Promise<BoardDreamInputs> {
  const queue = await openDream().groups("queue", "owner");
  const topics = await openTopics().groups("fold", "reads", "viewWriter");
  const {
    dreamQueueForPass,
    dreamWorkItemBody,
    produceWork,
    readDreamOwner,
    readDreamWork,
    recheckAccepted,
    withDreamPassLock,
  } = queue;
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
    topics: {
      foldTopics: topics.foldTopics,
      readTopicsOf: topics.readTopicsOf,
      readViewWriter: topics.readViewWriter,
    },
  };
}

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings. `boardPage` is the board page step as the entry loaded
 * it (`PulseViewOperations.boardPage`), or `null` when the store has no page.
 * `topicStep` is the topic step (`topicDreamPassStep` of the topics door).
 */
export function dreamPassHost(
  board: BoardDreamInputs,
  pulse: PulseViewOperations,
  boardPage: BoardPageStep | null,
  topicStep: DreamPassStep,
): DreamHost {
  return {
    passSteps: [topicStep, boardDreamPassStep(board), viewDreamPassStep(pulse, boardPage)],
    healEnrichment: runHealEnrichment,
    boardHost: board.boardHost,
    boardTopics: board.topics,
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
  board: BoardDreamInputs,
  pulse: PulseViewOperations,
  configPath: string,
  writes: boolean,
  topics: TopicPlanningOperations,
): Promise<DreamHost> {
  const { topicDreamPassStep } = await openTopics().step();
  return dreamPassHost(
    board,
    pulse,
    writes ? await pulse.boardPage.load(configPath) : null,
    topicDreamPassStep(topics),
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
  source: BoardStoreSource,
  pulse: PulseViewOperations,
  configPath: string,
): DreamHostAtStart {
  const host = async (writes: boolean, topics: TopicPlanningOperations): Promise<DreamHost> =>
    dreamPassHostFor(await boardDreamInputs(boardHost, source), pulse, configPath, writes, topics);
  return {
    checked: (topics) => host(false, topics),
    load: (topics) => host(true, topics),
  };
}
