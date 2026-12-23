/**
 * Test adapters for the dream assembly operations that take host inputs:
 * each wrapper supplies the production host operation the caller would.
 */
import { laneTaskPorts } from "./upkeep-ports.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import * as check from "../../src/core/dream/trigger/check.ts";
import type { DreamDayCheckOptions } from "../../src/core/dream/trigger/check.ts";
import * as lane from "../../src/core/upkeep/maintenance/lane-tasks.ts";
import * as decide from "../../src/core/topics/decide-auto.ts";
import * as executor from "../../src/core/dream/queue/agent-executor.ts";
import * as agentCheck from "../../src/core/dream/queue/agent-check.ts";
import * as step from "../../src/core/dream/dream-step.ts";
import { dreamPassHost } from "../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { BOARD_HOST } from "../../src/core/install/board-host.ts";
import { hostDetachedLauncher } from "../../src/core/maintenance/detached-launcher.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { o2bCommand } from "../../src/core/maintenance/o2b-command.ts";
import { loadedBoardPageStep } from "./board-page-step.ts";
import { runHealEnrichment } from "../../src/core/upkeep/heal-run.ts";
import type { DreamHealEnrichment } from "../../src/core/dream/dream-types.ts";
import { searchMembers } from "./search-members.ts";
import { MIGRATION_HOST } from "./store-migration-operations.ts";

export const { DREAM_MODEL_BUDGET_MS, decideBudgetWithin } = decide;
export const { DREAM_AGENT_MIN_MS, agentOperations } = executor;
export const { DREAM_STEP, DREAM_STEP_RUNNABLE } = step;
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
export type { DreamDayCheckResult } from "../../src/core/dream/trigger/due.ts";

export function dreamDayCheck(
  config: Parameters<typeof check.dreamDayCheck>[0],
  options: Omit<DreamDayCheckOptions, "launcher"> & {
    launcher?: DreamDayCheckOptions["launcher"];
  } = {},
): ReturnType<typeof check.dreamDayCheck> {
  return check.dreamDayCheck(config, {
    ...options,
    launcher: options.launcher ?? hostDetachedLauncher(),
  });
}

export function buildLaneTasks(
  options: Omit<
    lane.LaneTaskBuildOptions,
    "o2bCommand" | "boardHost" | "dreamHost" | keyof ReturnType<typeof laneTaskPorts>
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
      dreamHost:
        options.dreamHost ??
        (async () =>
          dreamPassHost(
            BOARD_HOST,
            PULSE_VIEW_OPERATIONS,
            loadedBoardPageStep(),
            MIGRATION_HOST.preferenceText,
          )),
    },
    searchMembers,
  );
}

export function prepareClosedQuestions(
  vault: string | null,
  options: Omit<decide.PrepareClosedQuestionsOptions, "o2bCommand" | "boardHost"> & {
    o2bCommand?: decide.PrepareClosedQuestionsOptions["o2bCommand"];
    boardHost?: decide.PrepareClosedQuestionsOptions["boardHost"];
  },
): Promise<Awaited<ReturnType<typeof decide.prepareClosedQuestions>>> {
  return decide.prepareClosedQuestions(vault, {
    ...options,
    o2bCommand: options.o2bCommand ?? o2bCommand,
    boardHost: options.boardHost ?? BOARD_HOST,
  });
}

const healEnrichment: DreamHealEnrichment = (vault, options) => runHealEnrichment(vault, options);

export function runDreamStep(
  vault: string,
  requested: string,
  options: Omit<step.DreamStepOptions, "healEnrichment"> & {
    healEnrichment?: DreamHealEnrichment;
  } = {},
): ReturnType<typeof step.runDreamStep> {
  return step.runDreamStep(vault, requested, {
    ...options,
    healEnrichment: options.healEnrichment ?? healEnrichment,
  });
}

export function runAgentExecutor(
  queue: Parameters<typeof executor.runAgentExecutor>[0],
  owner: Parameters<typeof executor.runAgentExecutor>[1],
  options: Omit<executor.AgentExecutorOptions, "o2bCommand"> & {
    o2bCommand?: executor.AgentExecutorOptions["o2bCommand"];
  },
): ReturnType<typeof executor.runAgentExecutor> {
  return executor.runAgentExecutor(queue, owner, {
    ...options,
    o2bCommand: options.o2bCommand ?? o2bCommand,
  });
}

export function checkDreamAgent(
  command: Parameters<typeof agentCheck.checkDreamAgent>[0],
  options: Omit<
    Parameters<typeof agentCheck.checkDreamAgent>[1],
    "o2bCommand" | "protectToOwner"
  > & {
    protectToOwner?: Parameters<typeof agentCheck.checkDreamAgent>[1]["protectToOwner"];
    o2bCommand?: Parameters<typeof agentCheck.checkDreamAgent>[1]["o2bCommand"];
  },
): ReturnType<typeof agentCheck.checkDreamAgent> {
  return agentCheck.checkDreamAgent(command, {
    ...options,
    protectToOwner: options.protectToOwner ?? restrictToOwner,
    o2bCommand: options.o2bCommand ?? o2bCommand,
  });
}
