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
import type { BoardPageStep } from "../../pulse/index.ts";
import { collectBetweenSteps } from "../../runtime/collect-garbage.ts";
import { runAutoTransition } from "../../store-migration/auto-transition.ts";
import { openTopics, type TopicPlanningOperations } from "../../topics/index.ts";
import type {
  ViewBoardOperations,
  ViewDreamPorts,
  ViewDreamStepGroup,
  ViewPassHost,
  ViewPulseOperations,
} from "../../view/index.ts";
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
  const folds = await openTopics().groups("fold", "reads", "viewWriter");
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
      foldTopics: folds.foldTopics,
      readTopicsOf: folds.readTopicsOf,
      readViewWriter: folds.readViewWriter,
    },
  };
}

/** The groups of the rules, the topics and the human view the steps of a dream pass run. */
export interface DreamPassGroups {
  readonly rules: ViewDreamPorts["rules"];
  readonly topics: ViewDreamPorts["topics"];
  readonly view: ViewDreamStepGroup;
}

/** Opens the groups {@link dreamPassHost} takes, at the start of a dream pass. */
export async function openDreamPassGroups(): Promise<DreamPassGroups> {
  const rules = await (await import("../../rules/index.ts")).openRules().subjects();
  const topicGroups = await openTopics().groups("fold", "pages", "viewWriter");
  const { viewDreamPassStep } = await (await import("../../view/index.ts")).openView().dreamStep();
  return {
    // Named one by one: the censuses of what a tool reaches follow members, not a group.
    rules: {
      PERSON_FACETS: rules.PERSON_FACETS,
      foldRuleSubjects: rules.foldRuleSubjects,
      heldBackFromAboutMe: rules.heldBackFromAboutMe,
      holdBackMisfiled: rules.holdBackMisfiled,
      writeRuleSummary: rules.writeRuleSummary,
    },
    topics: {
      foldTopics: topicGroups.foldTopics,
      topicCandidates: topicGroups.topicCandidates,
      decisionEventTitle: topicGroups.decisionEventTitle,
      decisionTitlesOfCatchUp: topicGroups.decisionTitlesOfCatchUp,
      isDecisionEvent: topicGroups.isDecisionEvent,
      withHeldDecisions: topicGroups.withHeldDecisions,
      heldRecordCounts: topicGroups.heldRecordCounts,
      heldRecordIds: topicGroups.heldRecordIds,
      isTopicRecordKind: topicGroups.isTopicRecordKind,
      topicBodyRejection: topicGroups.topicBodyRejection,
      projectHubNames: topicGroups.projectHubNames,
      renderedTopics: topicGroups.renderedTopics,
      topicArchivePath: topicGroups.topicArchivePath,
      topicFolders: topicGroups.topicFolders,
      topicPagePath: topicGroups.topicPagePath,
      claimSettled: topicGroups.claimSettled,
      foldViewWriter: topicGroups.foldViewWriter,
      releaseIfRequested: topicGroups.releaseIfRequested,
      renderLockTarget: topicGroups.renderLockTarget,
    },
    view: { viewDreamPassStep },
  };
}

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings.
 * `pulse` and `viewBoard` are what the pages of the two boards take, and
 * `viewHost` resolves the values of the host the view reads; `boardPage` is
 * the board page step as the entry loaded it (`PulseViewOperations.boardPage`),
 * or `null` when the store has no page; `opened` holds the groups of the rules
 * and the view the steps run, opened by the entry ({@link openDreamPassGroups}),
 * because a pass is synchronous. `topicStep` is the topic step
 * (`topicDreamPassStep` of the topics door). A member the view step lacks is
 * refused by name here.
 */
export function dreamPassHost(
  board: BoardDreamInputs,
  pulse: ViewPulseOperations,
  viewBoard: ViewBoardOperations,
  viewHost: ViewPassHost,
  boardPage: BoardPageStep | null,
  opened: DreamPassGroups,
  topicStep: DreamPassStep,
): DreamHost {
  const view: ViewDreamPorts = {
    pulse,
    board: viewBoard,
    host: viewHost,
    steps: { importLateWrites: runAutoTransition, collectGarbage: collectBetweenSteps },
    rules: opened.rules,
    topics: opened.topics,
  };
  return {
    passSteps: [
      topicStep,
      boardDreamPassStep(board),
      opened.view.viewDreamPassStep(view, boardPage),
    ],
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
  pulse: ViewPulseOperations,
  viewBoard: ViewBoardOperations,
  viewHost: ViewPassHost,
  configPath: string,
  writes: boolean,
  topics: TopicPlanningOperations,
): Promise<DreamHost> {
  const { topicDreamPassStep } = await openTopics().step();
  return dreamPassHost(
    board,
    pulse,
    viewBoard,
    viewHost,
    writes ? await pulse.boardPage.load(configPath) : null,
    await openDreamPassGroups(),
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
  pulse: ViewPulseOperations,
  viewBoard: ViewBoardOperations,
  viewHost: ViewPassHost,
  configPath: string,
): DreamHostAtStart {
  const host = async (writes: boolean, topics: TopicPlanningOperations): Promise<DreamHost> =>
    dreamPassHostFor(
      await boardDreamInputs(boardHost, source),
      pulse,
      viewBoard,
      viewHost,
      configPath,
      writes,
      topics,
    );
  return {
    checked: (topics) => host(false, topics),
    load: (topics) => host(true, topics),
  };
}
