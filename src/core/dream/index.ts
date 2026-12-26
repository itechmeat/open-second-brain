/**
 * The door of `core/dream`: the opener of its handle, the types of the
 * groups and the type inventory. Every operation is a member of a group
 * the handle loads on demand.
 */
export { openDream } from "./open.ts";
export type {
  DreamGroupName,
  DreamGroups,
  DreamGroupsOf,
  DreamHandle,
  DreamPassGroup,
  DreamOperationsGroup,
  DreamScanGroup,
  DreamStepGroup,
  DreamStagedGroup,
  DreamOwnerGroup,
  DreamOwnerStepGroup,
  DreamRegistryGroup,
  DreamCreationGroup,
  DreamRunGroup,
  DreamDayLookGroup,
  DreamDayDueGroup,
  DreamDayStatusGroup,
  DreamForgetGroup,
  DreamQueueGroup,
  DreamQueueStatusGroup,
  DreamReplayStatusGroup,
  DreamAgentGroup,
  DreamDiagnosticsGroup,
  DreamExecutorGroup,
  DreamExecutorsGroup,
  DreamRestoreGroup,
} from "./open.ts";
export type { ChainCandidate, LowRecallSupersededInput } from "./decay.ts";
export type { PreferenceRecord } from "./dream-plan.ts";
export type { DreamRetriageEntry } from "./dream-stage.ts";
export type {
  DreamHealEnrichStepResult,
  DreamScanStepResult,
  DreamStepResult,
} from "./dream-step.ts";
export type {
  ClosedQuestionsRun,
  DreamBoardOutcome,
  DreamGateOverrides,
  DreamHost,
  DreamOperations,
  DreamOptions,
  DreamPassStep,
  DreamQueuePass,
  DreamRunSummary,
  TailStage,
} from "./dream-types.ts";
export type { DreamOwnerReleaseResult, DreamOwnerTakeResult } from "./owner/owner.ts";
export type { DreamOwnerStatus, DreamOwnerStatusReads } from "./owner/status.ts";
export type { DreamStatusOperations } from "./pass-operations.ts";
export type { DreamAgentHost, DreamDecisionReads, DreamPlace, DreamProcess } from "./place.ts";
export type { DreamAgentCommand } from "./queue/agent-config.ts";
export type {
  RestorableRule,
  RestoreFact,
  RestoreOperations,
  RestorePlan,
  RestoreRefusal,
  RestoreResult,
} from "./restore-plan.ts";
export type { DreamWorkStateName } from "./queue/constants.ts";
export type { DreamWorkAnswer, DreamWorkItem, DreamWorkState } from "./queue/fold.ts";
export type {
  BoardDreamReads,
  BoardSessionLogs,
  BoardSessionRead,
  DreamWorkAsk,
  DreamWorkContext,
  DreamWorkFunctions,
  DreamWorkInput,
  DreamWorkOperation,
  DreamWorkReads,
} from "./queue/operations.ts";
export type { AnswerInput, DreamQueue, ProduceSpec, TakenItem } from "./queue/queue.ts";
export type { DreamRunLease, DreamRunRecord } from "./queue/run-record.ts";
export type {
  CreatedTopic,
  MergeProposal,
  PlanSettings,
  QuietPrompt,
  RoutedRecord,
  SplitProposal,
  TopicCandidateKind,
  TopicJudgment,
  TopicPlanningError,
  TopicPlanningReport,
  TopicShortfall,
  TopicVerdictBody,
} from "./topic-plan-types.ts";
export type { DreamDayCheckOptions, DreamDayLook } from "./trigger/check.ts";
export type { DreamDayCheckResult } from "./trigger/due.ts";
export type {
  DreamOutcomeRecording,
  DreamWorkKept,
  RecordDreamOutcomeOptions,
} from "./trigger/outcome.ts";
export type { DreamTriggerRecord } from "./trigger/record.ts";
