/**
 * Test adapters for the dream assembly operations that take host inputs:
 * each wrapper supplies the production host operation the caller would.
 */
import { testTopicOperations, testTopicStep } from "./topic-operations.ts";
import { testDreamHost } from "./dream-host.ts";
import { RUNNING_PROCESS } from "../../src/core/runtime/process-alive.ts";
import { AGENT_PROGRAMS } from "../../src/core/runtime/run-program.ts";
import { testPlace } from "./dream-place.ts";
import { VIEW_PASS_HOST } from "../../src/core/maintenance/pulse-operations.ts";
import { laneTaskPorts } from "./upkeep-ports.ts";
import * as check from "../../src/core/dream/trigger/check.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import { runDueDreamDay, type DreamDayCheckResult } from "../../src/core/dream/trigger/due.ts";
import type { DreamDayCheckOptions } from "../../src/core/dream/trigger/check.ts";
import * as lane from "../../src/core/upkeep/maintenance/lane-tasks.ts";
import * as decide from "../../src/core/topics/decide-auto.ts";
import * as executor from "../../src/core/dream/queue/agent-executor.ts";
import * as agentCheck from "../../src/core/dream/queue/agent-check.ts";
import * as step from "../../src/core/dream/dream-step.ts";
import { boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { testBoard } from "./board-dream.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import { collectBetweenSteps } from "../../src/core/runtime/collect-garbage.ts";
import { hostDetachedLauncher } from "../../src/core/maintenance/detached-launcher.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { o2bCommand } from "../../src/core/maintenance/o2b-command.ts";
import { loadedBoardPageStep } from "./board-page-step.ts";
import { runHealEnrichment } from "../../src/core/upkeep/heal-run.ts";
import type { DreamHealEnrichment } from "../../src/core/dream/dream-types.ts";
import {
  testDreamOperations,
  testDreamScanOperations,
  testDreamStatus,
} from "./dream-operations.ts";
import { searchMembers } from "./search-members.ts";
import { TRANSITION_IMPORT } from "./store-migration-operations.ts";
import { BOARD_FOLD } from "./board-topics.ts";

export const { DREAM_MODEL_BUDGET_MS, decideBudgetWithin } = decide;
export const { DREAM_AGENT_MIN_MS } = executor;

/** The operations the agent may take, with the decision reads supplied. */
export function agentOperations(
  place: Parameters<typeof executor.agentOperations>[0],
  env: Parameters<typeof executor.agentOperations>[1],
  protectToOwner: Parameters<typeof executor.agentOperations>[2],
  platformDirsEnv: Parameters<typeof executor.agentOperations>[3],
  decisions: Parameters<typeof executor.agentOperations>[4] = testDreamStatus.decisions,
): string[] {
  return executor.agentOperations(place, env, protectToOwner, platformDirsEnv, decisions);
}

export { DREAM_STEP, DREAM_STEP_RUNNABLE } from "../../src/core/paths/index.ts";
export { DreamStepNotRunnableError } from "../../src/core/dream/dream-step.ts";
export type { PrepareClosedQuestionsOptions } from "../../src/core/topics/decide-auto.ts";
export type {
  AgentExecutorOptions,
  AgentExecutorResult,
} from "../../src/core/dream/queue/agent-executor.ts";
export type { AgentCheckResult } from "../../src/core/dream/queue/agent-check.ts";
export type { DreamStepOptions } from "../../src/core/dream/dream-step.ts";
export type {
  LaneTaskBuildOptions,
  LaneTaskSet,
} from "../../src/core/upkeep/maintenance/lane-tasks.ts";
import { DREAM_GROUPS } from "./view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "./pulse-operations.ts";
export type { DreamDayCheckResult } from "../../src/core/dream/trigger/due.ts";

const workerLog = await openStoreMigration().workerLog();

/** The whole check, as a caller of the look runs it: the due step only when the look asks for it. */
export function dreamDayCheck(
  config: Parameters<typeof check.dreamDayLook>[0],
  options: Omit<DreamDayCheckOptions, "launcher" | "place" | "process"> &
    Partial<Pick<DreamDayCheckOptions, "launcher" | "place" | "process">> = {},
): DreamDayCheckResult {
  const look = check.dreamDayLook(config, {
    place: testPlace(config?.path),
    process: RUNNING_PROCESS,
    ...options,
    launcher: options.launcher ?? hostDetachedLauncher(),
  });
  return "due" in look ? runDueDreamDay(look.due, workerLog) : look.result;
}

export function buildLaneTasks(
  options: Omit<
    lane.LaneTaskBuildOptions,
    | "o2bCommand"
    | "boardHost"
    | "boardSource"
    | "dreamHost"
    | keyof ReturnType<typeof laneTaskPorts>
  > & {
    o2bCommand?: lane.LaneTaskBuildOptions["o2bCommand"];
    boardHost?: lane.LaneTaskBuildOptions["boardHost"];
    dreamHost?: lane.LaneTaskBuildOptions["dreamHost"];
  },
): lane.LaneTaskSet {
  return lane.buildLaneTasks(
    {
      ...laneTaskPorts(options.configPath),
      ...options,
      o2bCommand: options.o2bCommand ?? o2bCommand,
      boardHost: options.boardHost ?? BOARD_HOST,
      boardSource: boardStoreWith(options.configPath, BOARD_FOLD),
      dreamHost: options.dreamHost ?? {
        checked: async () =>
          dreamPassHost(
            testBoard(options.configPath),
            VIEW_PULSE,
            VIEW_BOARD,
            VIEW_PASS_HOST,
            null,
            DREAM_GROUPS,
            testTopicStep,
            collectBetweenSteps,
            TRANSITION_IMPORT,
          ),
        load: async () =>
          dreamPassHost(
            testBoard(options.configPath),
            VIEW_PULSE,
            VIEW_BOARD,
            VIEW_PASS_HOST,
            loadedBoardPageStep(),
            DREAM_GROUPS,
            testTopicStep,
            collectBetweenSteps,
            TRANSITION_IMPORT,
          ),
      },
    },
    searchMembers,
  );
}

export function prepareClosedQuestions(
  vault: string | null,
  options: Omit<
    decide.PrepareClosedQuestionsOptions,
    "o2bCommand" | "boardHost" | "agentHost" | "operations" | "topicOperations"
  > & {
    topicOperations?: decide.PrepareClosedQuestionsOptions["topicOperations"];
    operations?: decide.PrepareClosedQuestionsOptions["operations"];
    agentHost?: decide.PrepareClosedQuestionsOptions["agentHost"];
    o2bCommand?: decide.PrepareClosedQuestionsOptions["o2bCommand"];
    boardHost?: decide.PrepareClosedQuestionsOptions["boardHost"];
  },
): Promise<Awaited<ReturnType<typeof decide.prepareClosedQuestions>>> {
  return decide.prepareClosedQuestions(vault, {
    agentHost: AGENT_PROGRAMS,
    operations: testDreamOperations,
    topicOperations: testTopicOperations,
    ...options,
    o2bCommand: options.o2bCommand ?? o2bCommand,
    boardHost: options.boardHost ?? BOARD_HOST,
  });
}

const healEnrichment: DreamHealEnrichment = (vault, options) => runHealEnrichment(vault, options);

export function runDreamStep(
  vault: string,
  requested: string,
  options: Omit<step.DreamStepOptions, "healEnrichment" | "place"> & {
    place?: step.DreamStepOptions["place"];
    healEnrichment?: DreamHealEnrichment;
  } = {},
): ReturnType<typeof step.runDreamStep> {
  return step.runDreamStep(vault, requested, {
    operations: testDreamScanOperations,
    place: testPlace(),
    ...options,
    healEnrichment: options.healEnrichment ?? healEnrichment,
  });
}

export function runAgentExecutor(
  queue: Parameters<typeof executor.runAgentExecutor>[0],
  owner: Parameters<typeof executor.runAgentExecutor>[1],
  options: Omit<executor.AgentExecutorOptions, "o2bCommand" | "agentHost"> & {
    agentHost?: executor.AgentExecutorOptions["agentHost"];
    o2bCommand?: executor.AgentExecutorOptions["o2bCommand"];
  },
): ReturnType<typeof executor.runAgentExecutor> {
  return executor.runAgentExecutor(queue, owner, {
    agentHost: AGENT_PROGRAMS,
    ...options,
    o2bCommand: options.o2bCommand ?? o2bCommand,
  });
}

export function checkDreamAgent(
  command: Parameters<typeof agentCheck.checkDreamAgent>[0],
  options: Omit<
    Parameters<typeof agentCheck.checkDreamAgent>[1],
    "o2bCommand" | "protectToOwner" | "agentHost"
  > & {
    agentHost?: Parameters<typeof agentCheck.checkDreamAgent>[1]["agentHost"];
    protectToOwner?: Parameters<typeof agentCheck.checkDreamAgent>[1]["protectToOwner"];
    o2bCommand?: Parameters<typeof agentCheck.checkDreamAgent>[1]["o2bCommand"];
  },
): ReturnType<typeof agentCheck.checkDreamAgent> {
  return agentCheck.checkDreamAgent(command, {
    agentHost: AGENT_PROGRAMS,
    ...options,
    protectToOwner: options.protectToOwner ?? restrictToOwner,
    o2bCommand: options.o2bCommand ?? o2bCommand,
  });
}
