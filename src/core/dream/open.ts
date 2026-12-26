/**
 * The dream handle: every operation of the module in groups loaded on
 * demand.
 *
 * `openDream()` is synchronous, reads nothing and holds no state. Each
 * group is loaded through literal dynamic imports of its own files, so
 * loading the door loads only the door and this opener. A member is the
 * function, class or value its file declares, unchanged: every operation
 * takes its configuration, its machine and the operations of other modules
 * as parameters. Each member belongs to one group, but for those
 * that the server of an agent session takes in its own group too.
 */

/** The pass group: the pass itself, live or dry, and its gate overrides. */
export interface DreamPassGroup
  extends
    Pick<
      typeof import("./dream.ts"),
      "dream" | "requireDreamPass" | "shouldGateRetireFromConfirmed"
    >,
    Pick<
      typeof import("./dream-gates.ts"),
      "DreamGateOverrideError" | "parseDreamGateOverrides" | "validateDreamGateOverrides"
    > {}

/** The operations group: the composers of what a pass, a scan and a status take from other modules. */
export interface DreamOperationsGroup extends Pick<
  typeof import("./pass-operations.ts"),
  | "loadDreamOperations"
  | "loadDreamScanOperations"
  | "loadDreamStatusOperations"
  | "loadRestoreOperations"
> {}

/** The scan group: the scan of signals and rules. */
export interface DreamScanGroup extends Pick<
  typeof import("./dream-scan.ts"),
  "requireDreamScanOperations" | "scanBrain"
> {}

/** The step group: one step of a pass run alone. */
export interface DreamStepGroup extends Pick<
  typeof import("./dream-step.ts"),
  "DreamStepNotRunnableError" | "runDreamStep"
> {}

/** The staged group: the staged bundles and the refusal of a brain that is behind. */
export interface DreamStagedGroup
  extends
    Pick<
      typeof import("./dream-stage.ts"),
      | "DreamRetriageError"
      | "applyDreamBundle"
      | "discardDreamBundle"
      | "listDreamBundles"
      | "retriageDreamBundle"
      | "stageDream"
      | "validateDreamBundle"
    >,
    Pick<typeof import("./replay/behind.ts"), "DreamReplayBehindError"> {}

/** The owner group: the gate, the role and its status. */
export interface DreamOwnerGroup
  extends
    Pick<
      typeof import("./owner/gate.ts"),
      | "DreamNotOwnerError"
      | "assertDreamOwner"
      | "isDreamStop"
      | "maintainDreamOwner"
      | "openDreamOwnerStore"
    >,
    Pick<
      typeof import("./owner/owner.ts"),
      | "DreamOwnerCoverageUnreadableError"
      | "claimDreamOwner"
      | "readDreamOwner"
      | "releaseDreamOwner"
      | "takeDreamOwner"
      | "withDreamPassLock"
    >,
    Pick<
      typeof import("./owner/status.ts"),
      "configuredAgentName" | "describeDreamOwnerStatus" | "dreamOwnerStatus"
    > {}

/** The owner step of a session start: the hand-over of a pending transfer, and nothing else of the role. */
export interface DreamOwnerStepGroup extends Pick<
  typeof import("./owner/gate.ts"),
  "maintainDreamOwner"
> {}

/** The registry of the shared queue alone, for the host file that registers the operations of the board. */
export interface DreamRegistryGroup extends Pick<
  typeof import("./queue/operations.ts"),
  "registerDreamWorkOperation"
> {}

/** The creation group: the claim made with a new store. */
export interface DreamCreationGroup extends Pick<
  typeof import("./owner/create.ts"),
  "claimDreamOwnerOnCreate"
> {}

/** The run group: the claim of a run and the record of its outcome. */
export interface DreamRunGroup
  extends
    Pick<typeof import("./trigger/claim.ts"), "adoptClaim" | "releaseClaim">,
    Pick<
      typeof import("./trigger/outcome.ts"),
      | "busyLockPassIncomplete"
      | "holdDreamRunClaim"
      | "recordDreamOutcome"
      | "recordDreamOutcomeResult"
      | "requireDreamOutcome"
    >,
    Pick<
      typeof import("./trigger/record.ts"),
      "configuredTriggerStoreRoot" | "dreamTriggerClaimPath" | "dreamTriggerRecordPath"
    > {}

/** The dayLook group: the look of the day check and the two readers of its record. */
export interface DreamDayLookGroup extends Pick<
  typeof import("./trigger/check.ts"),
  "dreamDayLook" | "dreamDayRecordStamp" | "dreamOwnerCheckForgotten"
> {}

/** The dayDue group: the due step of the day check. */
export interface DreamDayDueGroup extends Pick<
  typeof import("./trigger/due.ts"),
  "runDueDreamDay"
> {}

/** The dayStatus group: the state of the day. */
export interface DreamDayStatusGroup extends Pick<
  typeof import("./trigger/status.ts"),
  "describeDreamDay" | "dreamDayStatus" | "dreamDayStatusJson"
> {}

/** The forget group: the remembered owner check, cleared. */
export interface DreamForgetGroup extends Pick<
  typeof import("./trigger/forget.ts"),
  "forgetDreamOwnerCheck"
> {}

/** The queue group: the work queue as a person, the topics and the board handle it. */
export interface DreamQueueGroup
  extends
    Pick<typeof import("./owner/owner.ts"), "readDreamOwner">,
    Pick<
      typeof import("./queue/constants.ts"),
      "DREAM_WORK_LIFE_OVER_NOTE" | "DREAM_WORK_STATES" | "askedAgainOccurrence"
    >,
    Pick<
      typeof import("./queue/operations.ts"),
      "dreamWorkOperation" | "registerDreamWorkOperation"
    >,
    Pick<
      typeof import("./queue/queue.ts"),
      | "DreamQueueIncompleteSnapshotError"
      | "DreamQueueItemError"
      | "DreamQueueUnboundError"
      | "approveWork"
      | "cancelWork"
      | "closeDuplicateWork"
      | "dreamQueueForPass"
      | "dreamQueueOn"
      | "dreamWorkItemBody"
      | "markAppliedByPlanning"
      | "produceWork"
      | "produceWorkBatch"
      | "readDreamWork"
      | "readDreamWorkAt"
      | "readDreamWorkLater"
      | "recheckAccepted"
      | "rejectWork"
      | "retryWork"
    >,
    Pick<typeof import("./queue/records.ts"), "dreamWorkInputHash"> {}

/** The queueStatus group: the state of the queue and of the agent. */
export interface DreamQueueStatusGroup extends Pick<
  typeof import("./queue/status-view.ts"),
  | "describeDreamAgent"
  | "describeQueueStatus"
  | "dreamAgentStatus"
  | "queueStatus"
  | "queueSummaryJson"
  | "waitingByOperation"
> {}

/** The replayStatus group: the state of the replay. */
export interface DreamReplayStatusGroup extends Pick<
  typeof import("./replay/status-view.ts"),
  "describeReplayStatus" | "replayStatus" | "replayStatusJson"
> {}

/** The agent group: the command of the dream agent, its check and its verification. */
export interface DreamAgentGroup
  extends
    Pick<typeof import("./queue/agent-check.ts"), "checkDreamAgent">,
    Pick<
      typeof import("./queue/agent-config.ts"),
      | "DREAM_AGENT_COMMAND_KEY"
      | "DREAM_AGENT_FALLBACKS_KEY"
      | "parseDreamAgentCommand"
      | "resolveDreamAgentConfig"
    >,
    Pick<typeof import("./queue/agent-presets.ts"), "dreamAgentPresetNames">,
    Pick<
      typeof import("./queue/agent-verified.ts"),
      "dreamAgentStateDir" | "dreamAgentVerification" | "readDreamAgentLastRun"
    > {}

/** The diagnostics group: what the doctor reads of the owner, the queue, the replay, the day and the scan. */
export interface DreamDiagnosticsGroup
  extends
    Pick<typeof import("./dream-plan.ts"), "topicKey">,
    Pick<typeof import("./dream-scan.ts"), "requireDreamScanOperations" | "scanInboxForArchive">,
    Pick<typeof import("./dream-workrun.ts"), "WORKRUN_PHASE" | "scanDanglingWorkruns">,
    Pick<typeof import("./owner/constants.ts"), "DREAM_OWNER_COMMAND" | "DREAM_OWNER_HERE_COMMAND">,
    Pick<typeof import("./owner/status.ts"), "configuredAgentName" | "dreamOwnerStatus">,
    Pick<typeof import("./queue/agent-config.ts"), "resolveDreamAgentConfig">,
    Pick<
      typeof import("./queue/agent-verified.ts"),
      "dreamAgentStateDir" | "dreamAgentVerification" | "readDreamAgentLastRun"
    >,
    Pick<typeof import("./queue/constants.ts"), "DREAM_QUEUE_COMMAND" | "DREAM_WORK_BACKLOG_MS">,
    Pick<
      typeof import("./queue/status-view.ts"),
      "describeWaitingGroup" | "queueStatus" | "requireDecisionReads" | "waitingByOperation"
    >,
    Pick<
      typeof import("./replay/behind.ts"),
      "DREAM_REPLAY_COMMAND" | "daysBehind" | "readConfiguredReplay"
    >,
    Pick<typeof import("./replay/pass.ts"), "DreamReplayUnreadableError">,
    Pick<typeof import("./replay/plan.ts"), "policyDigest">,
    Pick<typeof import("./replay/records.ts"), "windowBounds">,
    Pick<typeof import("./replay/transfer.ts"), "replayWaitsForSync">,
    Pick<typeof import("./trigger/constants.ts"), "DREAM_AUTO_ENV">,
    Pick<typeof import("./trigger/status.ts"), "dreamDayStatus"> {}

/** The executor group: what the server of an agent session serves with; loading it registers the rollup work. */
export interface DreamExecutorGroup
  extends
    Pick<typeof import("./owner/gate.ts"), "openDreamOwnerStore">,
    Pick<typeof import("./owner/owner.ts"), "readDreamOwner">,
    Pick<typeof import("./queue/dream-session.ts"), "dreamSessionTask" | "registerAgentCheckWork">,
    Pick<
      typeof import("./queue/operations.ts"),
      "dreamWorkAsk" | "dreamWorkReads" | "dreamWorkServe"
    >,
    Pick<
      typeof import("./queue/queue.ts"),
      | "answerWork"
      | "answerWorkBatch"
      | "dreamQueueOn"
      | "readDreamWork"
      | "releaseRunWork"
      | "releaseWork"
      | "failWork"
      | "takeWork"
      | "takeWorkBatch"
    >,
    Pick<
      typeof import("./queue/run-record.ts"),
      | "appendDreamRunCallUnderLock"
      | "checkDreamRun"
      | "readDreamRunCalls"
      | "withAuthorizedDreamRun"
    >,
    Pick<
      typeof import("./queue/serve.ts"),
      "DREAM_WORK_SERVE_FAILED" | "isTakeCall" | "runAdmits" | "serveTake"
    > {}

/** The executors group: who answers the work of the queue before a live pass, loaded only where a model may be asked. */
export interface DreamExecutorsGroup
  extends
    Pick<typeof import("./owner/gate.ts"), "assertDreamOwner">,
    Pick<typeof import("./queue/agent-executor.ts"), "runAgentExecutor">,
    Pick<typeof import("./queue/constants.ts"), "RELEASE_EGRESS_REFUSED" | "RELEASE_SHADOW">,
    Pick<typeof import("./queue/decision-executor.ts"), "runDecisionExecutor"> {}

/** The restore group: which rules the pass retired in error, and the run that brings them back. */
export interface DreamRestoreGroup extends Pick<
  typeof import("./restore-plan.ts"),
  "RestoreNeedsStoreError" | "acceptRestore" | "applyRestore" | "planRestore"
> {}

/** The groups by the name of their method. */
export interface DreamGroups {
  readonly pass: DreamPassGroup;
  readonly operations: DreamOperationsGroup;
  readonly scan: DreamScanGroup;
  readonly step: DreamStepGroup;
  readonly staged: DreamStagedGroup;
  readonly owner: DreamOwnerGroup;
  readonly ownerStep: DreamOwnerStepGroup;
  readonly registry: DreamRegistryGroup;
  readonly creation: DreamCreationGroup;
  readonly run: DreamRunGroup;
  readonly dayLook: DreamDayLookGroup;
  readonly dayDue: DreamDayDueGroup;
  readonly dayStatus: DreamDayStatusGroup;
  readonly forget: DreamForgetGroup;
  readonly queue: DreamQueueGroup;
  readonly queueStatus: DreamQueueStatusGroup;
  readonly replayStatus: DreamReplayStatusGroup;
  readonly agent: DreamAgentGroup;
  readonly diagnostics: DreamDiagnosticsGroup;
  readonly executor: DreamExecutorGroup;
  readonly executors: DreamExecutorsGroup;
  readonly restore: DreamRestoreGroup;
}

/** The name of one group. */
export type DreamGroupName = keyof DreamGroups;

/** The members of several groups in one object. */
export type DreamGroupsOf<K extends DreamGroupName> = {
  [G in K]: (members: DreamGroups[G]) => void;
}[K] extends (members: infer Members) => void
  ? Members
  : never;

/** The groups of the dream module, loaded on demand. */
export type DreamHandle = {
  readonly [K in DreamGroupName]: () => Promise<DreamGroups[K]>;
} & {
  /** Several groups in one object. */
  groups<K extends DreamGroupName>(...names: ReadonlyArray<K>): Promise<DreamGroupsOf<K>>;
};

/** The operations of the dream module. */
export function openDream(): DreamHandle {
  const handle: DreamHandle = {
    async pass(): Promise<DreamPassGroup> {
      const [dream, dreamGates] = await Promise.all([
        import("./dream.ts"),
        import("./dream-gates.ts"),
      ]);
      return {
        dream: dream.dream,
        requireDreamPass: dream.requireDreamPass,
        shouldGateRetireFromConfirmed: dream.shouldGateRetireFromConfirmed,
        DreamGateOverrideError: dreamGates.DreamGateOverrideError,
        parseDreamGateOverrides: dreamGates.parseDreamGateOverrides,
        validateDreamGateOverrides: dreamGates.validateDreamGateOverrides,
      };
    },
    async operations(): Promise<DreamOperationsGroup> {
      const passOperations = await import("./pass-operations.ts");
      return {
        loadDreamOperations: passOperations.loadDreamOperations,
        loadDreamScanOperations: passOperations.loadDreamScanOperations,
        loadDreamStatusOperations: passOperations.loadDreamStatusOperations,
        loadRestoreOperations: passOperations.loadRestoreOperations,
      };
    },
    async scan(): Promise<DreamScanGroup> {
      const dreamScan = await import("./dream-scan.ts");
      return {
        requireDreamScanOperations: dreamScan.requireDreamScanOperations,
        scanBrain: dreamScan.scanBrain,
      };
    },
    async step(): Promise<DreamStepGroup> {
      const dreamStep = await import("./dream-step.ts");
      return {
        DreamStepNotRunnableError: dreamStep.DreamStepNotRunnableError,
        runDreamStep: dreamStep.runDreamStep,
      };
    },
    async staged(): Promise<DreamStagedGroup> {
      const [dreamStage, replayBehind] = await Promise.all([
        import("./dream-stage.ts"),
        import("./replay/behind.ts"),
      ]);
      return {
        DreamRetriageError: dreamStage.DreamRetriageError,
        applyDreamBundle: dreamStage.applyDreamBundle,
        discardDreamBundle: dreamStage.discardDreamBundle,
        listDreamBundles: dreamStage.listDreamBundles,
        retriageDreamBundle: dreamStage.retriageDreamBundle,
        stageDream: dreamStage.stageDream,
        validateDreamBundle: dreamStage.validateDreamBundle,
        DreamReplayBehindError: replayBehind.DreamReplayBehindError,
      };
    },
    async owner(): Promise<DreamOwnerGroup> {
      const [ownerGate, ownerOwner, ownerStatus] = await Promise.all([
        import("./owner/gate.ts"),
        import("./owner/owner.ts"),
        import("./owner/status.ts"),
      ]);
      return {
        DreamNotOwnerError: ownerGate.DreamNotOwnerError,
        assertDreamOwner: ownerGate.assertDreamOwner,
        isDreamStop: ownerGate.isDreamStop,
        maintainDreamOwner: ownerGate.maintainDreamOwner,
        openDreamOwnerStore: ownerGate.openDreamOwnerStore,
        DreamOwnerCoverageUnreadableError: ownerOwner.DreamOwnerCoverageUnreadableError,
        claimDreamOwner: ownerOwner.claimDreamOwner,
        readDreamOwner: ownerOwner.readDreamOwner,
        releaseDreamOwner: ownerOwner.releaseDreamOwner,
        takeDreamOwner: ownerOwner.takeDreamOwner,
        withDreamPassLock: ownerOwner.withDreamPassLock,
        configuredAgentName: ownerStatus.configuredAgentName,
        describeDreamOwnerStatus: ownerStatus.describeDreamOwnerStatus,
        dreamOwnerStatus: ownerStatus.dreamOwnerStatus,
      };
    },
    async ownerStep(): Promise<DreamOwnerStepGroup> {
      const ownerGate = await import("./owner/gate.ts");
      return {
        maintainDreamOwner: ownerGate.maintainDreamOwner,
      };
    },
    async registry(): Promise<DreamRegistryGroup> {
      const queueOperations = await import("./queue/operations.ts");
      return {
        registerDreamWorkOperation: queueOperations.registerDreamWorkOperation,
      };
    },
    async creation(): Promise<DreamCreationGroup> {
      const ownerCreate = await import("./owner/create.ts");
      return {
        claimDreamOwnerOnCreate: ownerCreate.claimDreamOwnerOnCreate,
      };
    },
    async run(): Promise<DreamRunGroup> {
      const [triggerClaim, triggerOutcome, triggerRecord] = await Promise.all([
        import("./trigger/claim.ts"),
        import("./trigger/outcome.ts"),
        import("./trigger/record.ts"),
      ]);
      return {
        adoptClaim: triggerClaim.adoptClaim,
        releaseClaim: triggerClaim.releaseClaim,
        busyLockPassIncomplete: triggerOutcome.busyLockPassIncomplete,
        holdDreamRunClaim: triggerOutcome.holdDreamRunClaim,
        recordDreamOutcome: triggerOutcome.recordDreamOutcome,
        recordDreamOutcomeResult: triggerOutcome.recordDreamOutcomeResult,
        requireDreamOutcome: triggerOutcome.requireDreamOutcome,
        configuredTriggerStoreRoot: triggerRecord.configuredTriggerStoreRoot,
        dreamTriggerClaimPath: triggerRecord.dreamTriggerClaimPath,
        dreamTriggerRecordPath: triggerRecord.dreamTriggerRecordPath,
      };
    },
    async dayLook(): Promise<DreamDayLookGroup> {
      const triggerCheck = await import("./trigger/check.ts");
      return {
        dreamDayLook: triggerCheck.dreamDayLook,
        dreamDayRecordStamp: triggerCheck.dreamDayRecordStamp,
        dreamOwnerCheckForgotten: triggerCheck.dreamOwnerCheckForgotten,
      };
    },
    async dayDue(): Promise<DreamDayDueGroup> {
      const triggerDue = await import("./trigger/due.ts");
      return {
        runDueDreamDay: triggerDue.runDueDreamDay,
      };
    },
    async dayStatus(): Promise<DreamDayStatusGroup> {
      const triggerStatus = await import("./trigger/status.ts");
      return {
        describeDreamDay: triggerStatus.describeDreamDay,
        dreamDayStatus: triggerStatus.dreamDayStatus,
        dreamDayStatusJson: triggerStatus.dreamDayStatusJson,
      };
    },
    async forget(): Promise<DreamForgetGroup> {
      const triggerForget = await import("./trigger/forget.ts");
      return {
        forgetDreamOwnerCheck: triggerForget.forgetDreamOwnerCheck,
      };
    },
    async queue(): Promise<DreamQueueGroup> {
      const [ownerOwner, queueConstants, queueOperations, queueQueue, queueRecords] =
        await Promise.all([
          import("./owner/owner.ts"),
          import("./queue/constants.ts"),
          import("./queue/operations.ts"),
          import("./queue/queue.ts"),
          import("./queue/records.ts"),
        ]);
      return {
        readDreamOwner: ownerOwner.readDreamOwner,
        DREAM_WORK_LIFE_OVER_NOTE: queueConstants.DREAM_WORK_LIFE_OVER_NOTE,
        DREAM_WORK_STATES: queueConstants.DREAM_WORK_STATES,
        askedAgainOccurrence: queueConstants.askedAgainOccurrence,
        dreamWorkOperation: queueOperations.dreamWorkOperation,
        registerDreamWorkOperation: queueOperations.registerDreamWorkOperation,
        DreamQueueIncompleteSnapshotError: queueQueue.DreamQueueIncompleteSnapshotError,
        DreamQueueItemError: queueQueue.DreamQueueItemError,
        DreamQueueUnboundError: queueQueue.DreamQueueUnboundError,
        approveWork: queueQueue.approveWork,
        cancelWork: queueQueue.cancelWork,
        closeDuplicateWork: queueQueue.closeDuplicateWork,
        dreamQueueForPass: queueQueue.dreamQueueForPass,
        dreamQueueOn: queueQueue.dreamQueueOn,
        dreamWorkItemBody: queueQueue.dreamWorkItemBody,
        markAppliedByPlanning: queueQueue.markAppliedByPlanning,
        produceWork: queueQueue.produceWork,
        produceWorkBatch: queueQueue.produceWorkBatch,
        readDreamWork: queueQueue.readDreamWork,
        readDreamWorkAt: queueQueue.readDreamWorkAt,
        readDreamWorkLater: queueQueue.readDreamWorkLater,
        recheckAccepted: queueQueue.recheckAccepted,
        rejectWork: queueQueue.rejectWork,
        retryWork: queueQueue.retryWork,
        dreamWorkInputHash: queueRecords.dreamWorkInputHash,
      };
    },
    async queueStatus(): Promise<DreamQueueStatusGroup> {
      const queueStatusView = await import("./queue/status-view.ts");
      return {
        describeDreamAgent: queueStatusView.describeDreamAgent,
        describeQueueStatus: queueStatusView.describeQueueStatus,
        dreamAgentStatus: queueStatusView.dreamAgentStatus,
        queueStatus: queueStatusView.queueStatus,
        queueSummaryJson: queueStatusView.queueSummaryJson,
        waitingByOperation: queueStatusView.waitingByOperation,
      };
    },
    async replayStatus(): Promise<DreamReplayStatusGroup> {
      const replayStatusView = await import("./replay/status-view.ts");
      return {
        describeReplayStatus: replayStatusView.describeReplayStatus,
        replayStatus: replayStatusView.replayStatus,
        replayStatusJson: replayStatusView.replayStatusJson,
      };
    },
    async agent(): Promise<DreamAgentGroup> {
      const [queueAgentCheck, queueAgentConfig, queueAgentPresets, queueAgentVerified] =
        await Promise.all([
          import("./queue/agent-check.ts"),
          import("./queue/agent-config.ts"),
          import("./queue/agent-presets.ts"),
          import("./queue/agent-verified.ts"),
        ]);
      return {
        checkDreamAgent: queueAgentCheck.checkDreamAgent,
        DREAM_AGENT_COMMAND_KEY: queueAgentConfig.DREAM_AGENT_COMMAND_KEY,
        DREAM_AGENT_FALLBACKS_KEY: queueAgentConfig.DREAM_AGENT_FALLBACKS_KEY,
        parseDreamAgentCommand: queueAgentConfig.parseDreamAgentCommand,
        resolveDreamAgentConfig: queueAgentConfig.resolveDreamAgentConfig,
        dreamAgentPresetNames: queueAgentPresets.dreamAgentPresetNames,
        dreamAgentStateDir: queueAgentVerified.dreamAgentStateDir,
        dreamAgentVerification: queueAgentVerified.dreamAgentVerification,
        readDreamAgentLastRun: queueAgentVerified.readDreamAgentLastRun,
      };
    },
    async diagnostics(): Promise<DreamDiagnosticsGroup> {
      const [
        dreamPlan,
        dreamScan,
        dreamWorkrun,
        ownerConstants,
        ownerStatus,
        queueAgentConfig,
        queueAgentVerified,
        queueConstants,
        queueStatusView,
        replayBehind,
        replayPass,
        replayPlan,
        replayRecords,
        replayTransfer,
        triggerConstants,
        triggerStatus,
      ] = await Promise.all([
        import("./dream-plan.ts"),
        import("./dream-scan.ts"),
        import("./dream-workrun.ts"),
        import("./owner/constants.ts"),
        import("./owner/status.ts"),
        import("./queue/agent-config.ts"),
        import("./queue/agent-verified.ts"),
        import("./queue/constants.ts"),
        import("./queue/status-view.ts"),
        import("./replay/behind.ts"),
        import("./replay/pass.ts"),
        import("./replay/plan.ts"),
        import("./replay/records.ts"),
        import("./replay/transfer.ts"),
        import("./trigger/constants.ts"),
        import("./trigger/status.ts"),
      ]);
      return {
        topicKey: dreamPlan.topicKey,
        requireDreamScanOperations: dreamScan.requireDreamScanOperations,
        scanInboxForArchive: dreamScan.scanInboxForArchive,
        WORKRUN_PHASE: dreamWorkrun.WORKRUN_PHASE,
        scanDanglingWorkruns: dreamWorkrun.scanDanglingWorkruns,
        DREAM_OWNER_COMMAND: ownerConstants.DREAM_OWNER_COMMAND,
        DREAM_OWNER_HERE_COMMAND: ownerConstants.DREAM_OWNER_HERE_COMMAND,
        configuredAgentName: ownerStatus.configuredAgentName,
        dreamOwnerStatus: ownerStatus.dreamOwnerStatus,
        resolveDreamAgentConfig: queueAgentConfig.resolveDreamAgentConfig,
        dreamAgentStateDir: queueAgentVerified.dreamAgentStateDir,
        dreamAgentVerification: queueAgentVerified.dreamAgentVerification,
        readDreamAgentLastRun: queueAgentVerified.readDreamAgentLastRun,
        DREAM_QUEUE_COMMAND: queueConstants.DREAM_QUEUE_COMMAND,
        DREAM_WORK_BACKLOG_MS: queueConstants.DREAM_WORK_BACKLOG_MS,
        describeWaitingGroup: queueStatusView.describeWaitingGroup,
        queueStatus: queueStatusView.queueStatus,
        requireDecisionReads: queueStatusView.requireDecisionReads,
        waitingByOperation: queueStatusView.waitingByOperation,
        DREAM_REPLAY_COMMAND: replayBehind.DREAM_REPLAY_COMMAND,
        daysBehind: replayBehind.daysBehind,
        readConfiguredReplay: replayBehind.readConfiguredReplay,
        DreamReplayUnreadableError: replayPass.DreamReplayUnreadableError,
        policyDigest: replayPlan.policyDigest,
        windowBounds: replayRecords.windowBounds,
        replayWaitsForSync: replayTransfer.replayWaitsForSync,
        DREAM_AUTO_ENV: triggerConstants.DREAM_AUTO_ENV,
        dreamDayStatus: triggerStatus.dreamDayStatus,
      };
    },
    async executor(): Promise<DreamExecutorGroup> {
      const [
        ownerGate,
        ownerOwner,
        ,
        queueDreamSession,
        queueOperations,
        queueQueue,
        queueRunRecord,
        queueServe,
      ] = await Promise.all([
        import("./owner/gate.ts"),
        import("./owner/owner.ts"),
        import("./queue/rollup-work.ts"),
        import("./queue/dream-session.ts"),
        import("./queue/operations.ts"),
        import("./queue/queue.ts"),
        import("./queue/run-record.ts"),
        import("./queue/serve.ts"),
      ]);
      return {
        openDreamOwnerStore: ownerGate.openDreamOwnerStore,
        readDreamOwner: ownerOwner.readDreamOwner,
        dreamSessionTask: queueDreamSession.dreamSessionTask,
        registerAgentCheckWork: queueDreamSession.registerAgentCheckWork,
        dreamWorkAsk: queueOperations.dreamWorkAsk,
        dreamWorkReads: queueOperations.dreamWorkReads,
        dreamWorkServe: queueOperations.dreamWorkServe,
        answerWork: queueQueue.answerWork,
        answerWorkBatch: queueQueue.answerWorkBatch,
        dreamQueueOn: queueQueue.dreamQueueOn,
        readDreamWork: queueQueue.readDreamWork,
        releaseRunWork: queueQueue.releaseRunWork,
        releaseWork: queueQueue.releaseWork,
        failWork: queueQueue.failWork,
        takeWork: queueQueue.takeWork,
        takeWorkBatch: queueQueue.takeWorkBatch,
        appendDreamRunCallUnderLock: queueRunRecord.appendDreamRunCallUnderLock,
        checkDreamRun: queueRunRecord.checkDreamRun,
        readDreamRunCalls: queueRunRecord.readDreamRunCalls,
        withAuthorizedDreamRun: queueRunRecord.withAuthorizedDreamRun,
        DREAM_WORK_SERVE_FAILED: queueServe.DREAM_WORK_SERVE_FAILED,
        isTakeCall: queueServe.isTakeCall,
        runAdmits: queueServe.runAdmits,
        serveTake: queueServe.serveTake,
      };
    },
    async executors(): Promise<DreamExecutorsGroup> {
      const [ownerGate, queueAgentExecutor, queueConstants, queueDecisionExecutor] =
        await Promise.all([
          import("./owner/gate.ts"),
          import("./queue/agent-executor.ts"),
          import("./queue/constants.ts"),
          import("./queue/decision-executor.ts"),
        ]);
      return {
        assertDreamOwner: ownerGate.assertDreamOwner,
        runAgentExecutor: queueAgentExecutor.runAgentExecutor,
        RELEASE_EGRESS_REFUSED: queueConstants.RELEASE_EGRESS_REFUSED,
        RELEASE_SHADOW: queueConstants.RELEASE_SHADOW,
        runDecisionExecutor: queueDecisionExecutor.runDecisionExecutor,
      };
    },
    async restore(): Promise<DreamRestoreGroup> {
      const restorePlan = await import("./restore-plan.ts");
      return {
        RestoreNeedsStoreError: restorePlan.RestoreNeedsStoreError,
        acceptRestore: restorePlan.acceptRestore,
        applyRestore: restorePlan.applyRestore,
        planRestore: restorePlan.planRestore,
      };
    },
    async groups<K extends DreamGroupName>(...names: ReadonlyArray<K>): Promise<DreamGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as DreamGroupsOf<K>;
    },
  };
  return handle;
}
