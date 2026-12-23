/**
 * The production pass steps and heal-enrichment operation that host or
 * entry code hands to a live dream pass. The portable dream module imports
 * none of these later modules; the caller builds this record at its call
 * point.
 */

import { runHealEnrichment } from "../heal-run.ts";
import {
  openBoard,
  type BoardDreamInputs,
  type BoardPassStepGroup,
  type BoardStoreSource,
} from "../../board/index.ts";
import { openReceiptBatch } from "../../commitments/decisions/receipts.ts";
import {
  MissingOperationError,
  requirePolicyOperations,
  type BoardHost,
} from "../../paths/index.ts";
import type { BoardPageStep } from "../../pulse/index.ts";
import { openRules } from "../../rules/index.ts";
import { openTopics, type TopicPlanningOperations } from "../../topics/index.ts";
import type {
  ViewBoardOperations,
  ViewDreamPorts,
  ViewDreamStepGroup,
  ViewPassHost,
  ViewPassSteps,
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
  // The caller registers the work of the board where it starts; without it
  // the queue would fold a board item with the traits of no operation.
  if (queue.dreamWorkOperation("board-same") === undefined)
    throw new MissingOperationError(
      "boardDreamInputs: the work operations of the board must be registered by the caller",
    );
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

/** The groups of the rules, the topics, the task board and the human view the steps of a dream pass run. */
export interface DreamPassGroups {
  readonly board: BoardPassStepGroup;
  readonly rules: ViewDreamPorts["rules"];
  readonly topics: ViewDreamPorts["topics"];
  readonly view: ViewDreamStepGroup;
}

/** Opens the groups {@link dreamPassHost} takes, at the start of a dream pass. */
export async function openDreamPassGroups(): Promise<DreamPassGroups> {
  const rules = await openRules().subjects();
  const topicGroups = await openTopics().groups("fold", "pages", "viewWriter");
  const { viewDreamPassStep } = await (await import("../../view/index.ts")).openView().dreamStep();
  const { boardDreamPassStep } = await openBoard().passStep();
  return {
    board: { boardDreamPassStep },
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

/** What a pass that writes takes of the store migration: the import before the render and the lane id repair. */
export interface DreamPassMigration
  extends Pick<ViewPassSteps, "importLateWrites">, Pick<DreamHost, "repairLaneEntryIds"> {}

/** A member of a record made before its pass: refused by name when a pass calls it, never left out. */
const withoutMigration = (member: keyof DreamPassMigration) => (): never => {
  throw new MissingOperationError(`a live dream pass requires ${member} from the caller`);
};

/** The migration members of a record no pass writes with. */
const NO_MIGRATION: DreamPassMigration = {
  importLateWrites: withoutMigration("importLateWrites"),
  repairLaneEntryIds: withoutMigration("repairLaneEntryIds"),
};

/**
 * The host record of a live dream pass: topic, board and view steps, heal
 * enrichment, the receipts, the collection between steps and the warnings.
 * `pulse` and `viewBoard` are what the pages of the two boards take, and
 * `viewHost` resolves the values of the host the view reads; `boardPage` is
 * the board page step as the entry loaded it (`PulseViewOperations.boardPage`),
 * or `null` when the store has no page; `opened` holds the groups of the rules,
 * the task board and the view the steps run, opened by the entry
 * ({@link openDreamPassGroups}), because a pass is synchronous. `topicStep` is
 * the topic step (`topicDreamPassStep` of the topics door), and
 * `collectBetweenSteps` the collection of the host between two steps.
 * `transition` is the import of late legacy writes before the render and the
 * repair of misfiled lane ids before the scan, or `null` for a record no pass
 * writes with. A member the view step lacks is refused by name here.
 */
export function dreamPassHost(
  board: BoardDreamInputs,
  pulse: ViewPulseOperations,
  viewBoard: ViewBoardOperations,
  viewHost: ViewPassHost,
  boardPage: BoardPageStep | null,
  opened: DreamPassGroups,
  topicStep: DreamPassStep,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
  transition: DreamPassMigration | null,
): DreamHost {
  requirePolicyOperations(
    transition ?? NO_MIGRATION,
    ["importLateWrites", "repairLaneEntryIds"],
    "the host record of a dream pass",
  );
  const { importLateWrites, repairLaneEntryIds } = transition ?? NO_MIGRATION;
  const view: ViewDreamPorts = {
    pulse,
    board: viewBoard,
    host: viewHost,
    steps: { importLateWrites, collectGarbage: collectBetweenSteps },
    rules: opened.rules,
    topics: opened.topics,
  };
  return {
    passSteps: [
      topicStep,
      opened.board.boardDreamPassStep(board),
      opened.view.viewDreamPassStep(view, boardPage),
    ],
    healEnrichment: runHealEnrichment,
    boardHost: board.boardHost,
    boardTopics: board.topics,
    openReceiptBatch,
    collectBetweenSteps,
    repairLaneEntryIds,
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
  board: BoardDreamInputs,
  pulse: ViewPulseOperations,
  viewBoard: ViewBoardOperations,
  viewHost: ViewPassHost,
  configPath: string,
  writes: boolean,
  topics: TopicPlanningOperations,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
  transition: () => Promise<DreamPassMigration>,
): Promise<DreamHost> {
  requirePolicyOperations({ transition }, ["transition"], "the host record of a dream pass");
  const { topicDreamPassStep } = await openTopics().step();
  return dreamPassHost(
    board,
    pulse,
    viewBoard,
    viewHost,
    writes ? await pulse.boardPage.load(configPath) : null,
    await openDreamPassGroups(),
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
  source: BoardStoreSource,
  pulse: ViewPulseOperations,
  viewBoard: ViewBoardOperations,
  viewHost: ViewPassHost,
  configPath: string,
  collectBetweenSteps: DreamHost["collectBetweenSteps"],
  transition: () => Promise<DreamPassMigration>,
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
      collectBetweenSteps,
      transition,
    );
  return {
    checked: (topics) => host(false, topics),
    load: (topics) => host(true, topics),
  };
}
