/**
 * The decision model handle: every operation of the module in groups
 * loaded on demand.
 *
 * `openDecisionModel()` is synchronous, reads nothing and holds no state.
 * Each group is loaded through literal dynamic imports of its own files,
 * so loading the door loads only the door and this opener. A member is the
 * function, class or value its file declares, unchanged: every operation
 * that touches a vault, an environment or a provider receives it as a
 * parameter. Each member belongs to one group; `rerank` is a read group
 * that repeats what the search rerank reads.
 */

/** The config group: the resolved configuration and the mode of a use. */
export interface DecisionModelConfigGroup extends Pick<
  typeof import("./config.ts"),
  "decisionModelModeFor" | "decisionThresholdsPathFor" | "resolveDecisionModelConfig"
> {}

/** The contract group: the provider error, the use names and the token source. */
export interface DecisionModelContractGroup extends Pick<
  typeof import("./contract.ts"),
  "DecisionProviderError" | "decisionTokenImpactSource" | "isDecisionModelUse"
> {}

/** The run group: one decision request with its state and its time floor. */
export interface DecisionModelRunGroup
  extends
    Pick<typeof import("./request-floor.ts"), "mayStartRequest">,
    Pick<typeof import("./run.ts"), "runDecision">,
    Pick<
      typeof import("./state.ts"),
      | "buildCandidateState"
      | "clip"
      | "decisionTextLeavesMachine"
      | "estimateTokens"
      | "mayLeaveMachine"
    > {}

/** The provider group: the provider adapter of a resolved configuration. */
export interface DecisionModelProviderGroup extends Pick<
  typeof import("./provider.ts"),
  "makeDecisionProvider"
> {}

/** The questions group: the question sets of the tuned uses. */
export interface DecisionModelQuestionsGroup extends Pick<
  typeof import("./questions.ts"),
  | "BUILTIN_USE_THRESHOLDS"
  | "DEDUP_QUESTIONS"
  | "EXTRACT_PREFILTER_DROP_BELOW"
  | "EXTRACT_PREFILTER_QUESTIONS"
  | "LABELS_QUESTIONS"
  | "PAIR_VERDICT_LIMITS"
  | "PRIMARY_THRESHOLD_NAME"
  | "PULSE_ASK_LIMITS"
  | "PULSE_ASK_QUESTIONS"
  | "RECALL_INJECT_ANY_MIN"
  | "RECALL_INJECT_NOTE_MIN"
  | "RECALL_INJECT_QUESTIONS"
  | "RERANK_QUESTIONS"
  | "TENSION_QUESTIONS"
> {}

/** The topicQuestions group: the question sets of the topic uses. */
export interface DecisionModelTopicQuestionsGroup extends Pick<
  typeof import("./questions-topics.ts"),
  | "EVENT_KIND_OPTIONS"
  | "EVENT_KIND_QUESTIONS"
  | "HEAD_SELECT_QUESTIONS"
  | "HUMAN_READABLE_QUESTIONS"
  | "MILESTONE_DONE_QUESTIONS"
  | "NEIGHBOUR_RELEVANT_QUESTIONS"
  | "QUESTION_RESOLVED_QUESTIONS"
  | "TOPIC_DECISION_LIMITS"
  | "TOPIC_NEW_QUESTIONS"
  | "TOPIC_ROUTE_QUESTIONS"
  | "TOPIC_SAME_QUESTIONS"
  | "TOPIC_USE_QUESTION_VERSION"
> {}

/** The operations group: the closed topic operations. */
export interface DecisionModelOperationsGroup extends Pick<
  typeof import("./questions-topics.ts"),
  "CLOSED_OPERATIONS" | "THRESHOLD_NAME" | "isClosedOperation" | "operationOfUse" | "useOfOperation"
> {}

/** The skillQuestions group: the question sets of the skill attachment. */
export interface DecisionModelSkillQuestionsGroup extends Pick<
  typeof import("./questions-skills.ts"),
  | "SKILLS_FINAL_MIN"
  | "SKILLS_NEEDS_ANY_MIN"
  | "SKILLS_QUESTIONS"
  | "SKILLS_SHORTLIST_MAX"
  | "SKILLS_STAGE1_CLIP_CHARS"
  | "SKILLS_STAGE2_CLIP_CHARS"
  | "SKILLS_STAGE2_MAX_FINALISTS"
  | "SKILLS_STAGE2_MIN_REMAINING_MS"
  | "SKILLS_TURN_CLIP_CHARS"
> {}

/** The advisory group: the gates of an advisory use. */
export interface DecisionModelAdvisoryGroup
  extends
    Pick<
      typeof import("./advisory.ts"),
      "advisoryDecisionConfig" | "advisoryUseActive" | "pageEgressFacts"
    >,
    Pick<typeof import("./answers.ts"), "CHOICE_MAX_OPTIONS"> {}

/** The verdicts group: pair verdicts and their order. */
export interface DecisionModelVerdictsGroup extends Pick<
  typeof import("./pair-verdict.ts"),
  "orderByVerdicts" | "runPairVerdicts" | "verdictFields" | "verdictLine"
> {}

/** The answerable group: the answerable assessment of a search. */
export interface DecisionModelAnswerableGroup extends Pick<
  typeof import("./answerable.ts"),
  | "DECISION_ANSWERABLE_OFF_WARNING"
  | "answerableModeFor"
  | "assessDecisionAnswerable"
  | "decisionModelSearchEnvelope"
> {}

/** The asker group: the asker a composition opens per vault. */
export interface DecisionModelAskerGroup extends Pick<
  typeof import("./asker.ts"),
  "openDecisionAsker"
> {}

/** The egress group: what a record may share. */
export interface DecisionModelEgressGroup extends Pick<
  typeof import("./egress-guard.ts"),
  "mayShareRecord" | "shareableHeadFields"
> {}

/** The records group: the records of grades and extraction commits. */
export interface DecisionModelRecordsGroup extends Pick<
  typeof import("./record.ts"),
  "DECISION_MODEL_EXTRACT_COMMIT_KIND" | "listDecisionModelEvalGrades"
> {}

/** The reports group: the readers of the use reports. */
export interface DecisionModelReportsGroup
  extends
    Pick<typeof import("./reports/labels.ts"), "readLabels">,
    Pick<
      typeof import("./reports/recall-inject.ts"),
      "RECALL_INJECT_FAULT" | "RECALL_INJECT_FAULTS" | "isRecallInjectFault"
    > {}

/** The diagnostics group: the check, the report and the vault warnings. */
export interface DecisionModelDiagnosticsGroup extends Pick<
  typeof import("./diagnostics.ts"),
  | "buildDecisionModelCheck"
  | "buildDecisionModelReport"
  | "decisionModelCheckExitCode"
  | "measuredTuning"
  | "measuredTuningSummary"
  | "renderDecisionModelCheck"
  | "renderDecisionModelReport"
  | "renderEvalGradeLine"
  | "vaultDecisionModelWarnings"
> {}

/** The evaluation group: the preregistered evaluation of a use. */
export interface DecisionModelEvaluationGroup
  extends
    Pick<typeof import("./eval-spec.ts"), "decisionEvalSpecFor">,
    Pick<typeof import("./eval/grade.ts"), "runDecisionModelEval"> {}

/** The thresholds group: the stored thresholds and the applied one. */
export interface DecisionModelThresholdsGroup
  extends
    Pick<
      typeof import("./thresholds.ts"),
      "decisionThresholdsPath" | "parseThresholdsStore" | "writeThresholdEntry"
    >,
    Pick<typeof import("./use-thresholds.ts"), "appliedThreshold"> {}

/** The thresholdFit group: the threshold fit over labelled reports. */
export interface DecisionModelThresholdFitGroup extends Pick<
  typeof import("./thresholds-fit.ts"),
  "runThresholdFit"
> {}

/** The rerank group: what the rerank of a search reads. */
export interface DecisionModelRerankGroup
  extends
    Pick<typeof import("./contract.ts"), "DecisionProviderError">,
    Pick<typeof import("./questions.ts"), "RERANK_QUESTIONS">,
    Pick<typeof import("./run.ts"), "runDecision">,
    Pick<typeof import("./state.ts"), "buildCandidateState" | "clip" | "mayLeaveMachine"> {}

/** The groups by the name of their method. */
export interface DecisionModelGroups {
  readonly config: DecisionModelConfigGroup;
  readonly contract: DecisionModelContractGroup;
  readonly run: DecisionModelRunGroup;
  readonly provider: DecisionModelProviderGroup;
  readonly questions: DecisionModelQuestionsGroup;
  readonly topicQuestions: DecisionModelTopicQuestionsGroup;
  readonly operations: DecisionModelOperationsGroup;
  readonly skillQuestions: DecisionModelSkillQuestionsGroup;
  readonly advisory: DecisionModelAdvisoryGroup;
  readonly verdicts: DecisionModelVerdictsGroup;
  readonly answerable: DecisionModelAnswerableGroup;
  readonly asker: DecisionModelAskerGroup;
  readonly egress: DecisionModelEgressGroup;
  readonly records: DecisionModelRecordsGroup;
  readonly reports: DecisionModelReportsGroup;
  readonly diagnostics: DecisionModelDiagnosticsGroup;
  readonly evaluation: DecisionModelEvaluationGroup;
  readonly thresholds: DecisionModelThresholdsGroup;
  readonly thresholdFit: DecisionModelThresholdFitGroup;
  readonly rerank: DecisionModelRerankGroup;
}

/** The name of one group. */
export type DecisionModelGroupName = keyof DecisionModelGroups;

/** The members of several groups in one object. */
export type DecisionModelGroupsOf<K extends DecisionModelGroupName> = {
  [G in K]: (members: DecisionModelGroups[G]) => void;
}[K] extends (members: infer Members) => void
  ? Members
  : never;

/** The groups of the decision model, loaded on demand. */
export type DecisionModelHandle = {
  readonly [K in DecisionModelGroupName]: () => Promise<DecisionModelGroups[K]>;
} & {
  /** Several groups in one object. */
  groups<K extends DecisionModelGroupName>(
    ...names: ReadonlyArray<K>
  ): Promise<DecisionModelGroupsOf<K>>;
};

/** The operations of the decision model. */
export function openDecisionModel(): DecisionModelHandle {
  const handle: DecisionModelHandle = {
    async config(): Promise<DecisionModelConfigGroup> {
      const config = await import("./config.ts");
      return {
        decisionModelModeFor: config.decisionModelModeFor,
        decisionThresholdsPathFor: config.decisionThresholdsPathFor,
        resolveDecisionModelConfig: config.resolveDecisionModelConfig,
      };
    },
    async contract(): Promise<DecisionModelContractGroup> {
      const contract = await import("./contract.ts");
      return {
        DecisionProviderError: contract.DecisionProviderError,
        decisionTokenImpactSource: contract.decisionTokenImpactSource,
        isDecisionModelUse: contract.isDecisionModelUse,
      };
    },
    async run(): Promise<DecisionModelRunGroup> {
      const [requestFloor, run, state] = await Promise.all([
        import("./request-floor.ts"),
        import("./run.ts"),
        import("./state.ts"),
      ]);
      return {
        mayStartRequest: requestFloor.mayStartRequest,
        runDecision: run.runDecision,
        buildCandidateState: state.buildCandidateState,
        clip: state.clip,
        decisionTextLeavesMachine: state.decisionTextLeavesMachine,
        estimateTokens: state.estimateTokens,
        mayLeaveMachine: state.mayLeaveMachine,
      };
    },
    async provider(): Promise<DecisionModelProviderGroup> {
      const provider = await import("./provider.ts");
      return {
        makeDecisionProvider: provider.makeDecisionProvider,
      };
    },
    async questions(): Promise<DecisionModelQuestionsGroup> {
      const questions = await import("./questions.ts");
      return {
        BUILTIN_USE_THRESHOLDS: questions.BUILTIN_USE_THRESHOLDS,
        DEDUP_QUESTIONS: questions.DEDUP_QUESTIONS,
        EXTRACT_PREFILTER_DROP_BELOW: questions.EXTRACT_PREFILTER_DROP_BELOW,
        EXTRACT_PREFILTER_QUESTIONS: questions.EXTRACT_PREFILTER_QUESTIONS,
        LABELS_QUESTIONS: questions.LABELS_QUESTIONS,
        PAIR_VERDICT_LIMITS: questions.PAIR_VERDICT_LIMITS,
        PRIMARY_THRESHOLD_NAME: questions.PRIMARY_THRESHOLD_NAME,
        PULSE_ASK_LIMITS: questions.PULSE_ASK_LIMITS,
        PULSE_ASK_QUESTIONS: questions.PULSE_ASK_QUESTIONS,
        RECALL_INJECT_ANY_MIN: questions.RECALL_INJECT_ANY_MIN,
        RECALL_INJECT_NOTE_MIN: questions.RECALL_INJECT_NOTE_MIN,
        RECALL_INJECT_QUESTIONS: questions.RECALL_INJECT_QUESTIONS,
        RERANK_QUESTIONS: questions.RERANK_QUESTIONS,
        TENSION_QUESTIONS: questions.TENSION_QUESTIONS,
      };
    },
    async topicQuestions(): Promise<DecisionModelTopicQuestionsGroup> {
      const questionsTopics = await import("./questions-topics.ts");
      return {
        EVENT_KIND_OPTIONS: questionsTopics.EVENT_KIND_OPTIONS,
        EVENT_KIND_QUESTIONS: questionsTopics.EVENT_KIND_QUESTIONS,
        HEAD_SELECT_QUESTIONS: questionsTopics.HEAD_SELECT_QUESTIONS,
        HUMAN_READABLE_QUESTIONS: questionsTopics.HUMAN_READABLE_QUESTIONS,
        MILESTONE_DONE_QUESTIONS: questionsTopics.MILESTONE_DONE_QUESTIONS,
        NEIGHBOUR_RELEVANT_QUESTIONS: questionsTopics.NEIGHBOUR_RELEVANT_QUESTIONS,
        QUESTION_RESOLVED_QUESTIONS: questionsTopics.QUESTION_RESOLVED_QUESTIONS,
        TOPIC_DECISION_LIMITS: questionsTopics.TOPIC_DECISION_LIMITS,
        TOPIC_NEW_QUESTIONS: questionsTopics.TOPIC_NEW_QUESTIONS,
        TOPIC_ROUTE_QUESTIONS: questionsTopics.TOPIC_ROUTE_QUESTIONS,
        TOPIC_SAME_QUESTIONS: questionsTopics.TOPIC_SAME_QUESTIONS,
        TOPIC_USE_QUESTION_VERSION: questionsTopics.TOPIC_USE_QUESTION_VERSION,
      };
    },
    async operations(): Promise<DecisionModelOperationsGroup> {
      const questionsTopics = await import("./questions-topics.ts");
      return {
        CLOSED_OPERATIONS: questionsTopics.CLOSED_OPERATIONS,
        THRESHOLD_NAME: questionsTopics.THRESHOLD_NAME,
        isClosedOperation: questionsTopics.isClosedOperation,
        operationOfUse: questionsTopics.operationOfUse,
        useOfOperation: questionsTopics.useOfOperation,
      };
    },
    async skillQuestions(): Promise<DecisionModelSkillQuestionsGroup> {
      const questionsSkills = await import("./questions-skills.ts");
      return {
        SKILLS_FINAL_MIN: questionsSkills.SKILLS_FINAL_MIN,
        SKILLS_NEEDS_ANY_MIN: questionsSkills.SKILLS_NEEDS_ANY_MIN,
        SKILLS_QUESTIONS: questionsSkills.SKILLS_QUESTIONS,
        SKILLS_SHORTLIST_MAX: questionsSkills.SKILLS_SHORTLIST_MAX,
        SKILLS_STAGE1_CLIP_CHARS: questionsSkills.SKILLS_STAGE1_CLIP_CHARS,
        SKILLS_STAGE2_CLIP_CHARS: questionsSkills.SKILLS_STAGE2_CLIP_CHARS,
        SKILLS_STAGE2_MAX_FINALISTS: questionsSkills.SKILLS_STAGE2_MAX_FINALISTS,
        SKILLS_STAGE2_MIN_REMAINING_MS: questionsSkills.SKILLS_STAGE2_MIN_REMAINING_MS,
        SKILLS_TURN_CLIP_CHARS: questionsSkills.SKILLS_TURN_CLIP_CHARS,
      };
    },
    async advisory(): Promise<DecisionModelAdvisoryGroup> {
      const [advisory, answers] = await Promise.all([
        import("./advisory.ts"),
        import("./answers.ts"),
      ]);
      return {
        advisoryDecisionConfig: advisory.advisoryDecisionConfig,
        advisoryUseActive: advisory.advisoryUseActive,
        pageEgressFacts: advisory.pageEgressFacts,
        CHOICE_MAX_OPTIONS: answers.CHOICE_MAX_OPTIONS,
      };
    },
    async verdicts(): Promise<DecisionModelVerdictsGroup> {
      const pairVerdict = await import("./pair-verdict.ts");
      return {
        orderByVerdicts: pairVerdict.orderByVerdicts,
        runPairVerdicts: pairVerdict.runPairVerdicts,
        verdictFields: pairVerdict.verdictFields,
        verdictLine: pairVerdict.verdictLine,
      };
    },
    async answerable(): Promise<DecisionModelAnswerableGroup> {
      const answerable = await import("./answerable.ts");
      return {
        DECISION_ANSWERABLE_OFF_WARNING: answerable.DECISION_ANSWERABLE_OFF_WARNING,
        answerableModeFor: answerable.answerableModeFor,
        assessDecisionAnswerable: answerable.assessDecisionAnswerable,
        decisionModelSearchEnvelope: answerable.decisionModelSearchEnvelope,
      };
    },
    async asker(): Promise<DecisionModelAskerGroup> {
      const asker = await import("./asker.ts");
      return {
        openDecisionAsker: asker.openDecisionAsker,
      };
    },
    async egress(): Promise<DecisionModelEgressGroup> {
      const egressGuard = await import("./egress-guard.ts");
      return {
        mayShareRecord: egressGuard.mayShareRecord,
        shareableHeadFields: egressGuard.shareableHeadFields,
      };
    },
    async records(): Promise<DecisionModelRecordsGroup> {
      const record = await import("./record.ts");
      return {
        DECISION_MODEL_EXTRACT_COMMIT_KIND: record.DECISION_MODEL_EXTRACT_COMMIT_KIND,
        listDecisionModelEvalGrades: record.listDecisionModelEvalGrades,
      };
    },
    async reports(): Promise<DecisionModelReportsGroup> {
      const [reportsLabels, reportsRecallInject] = await Promise.all([
        import("./reports/labels.ts"),
        import("./reports/recall-inject.ts"),
      ]);
      return {
        readLabels: reportsLabels.readLabels,
        RECALL_INJECT_FAULT: reportsRecallInject.RECALL_INJECT_FAULT,
        RECALL_INJECT_FAULTS: reportsRecallInject.RECALL_INJECT_FAULTS,
        isRecallInjectFault: reportsRecallInject.isRecallInjectFault,
      };
    },
    async diagnostics(): Promise<DecisionModelDiagnosticsGroup> {
      const diagnostics = await import("./diagnostics.ts");
      return {
        buildDecisionModelCheck: diagnostics.buildDecisionModelCheck,
        buildDecisionModelReport: diagnostics.buildDecisionModelReport,
        decisionModelCheckExitCode: diagnostics.decisionModelCheckExitCode,
        measuredTuning: diagnostics.measuredTuning,
        measuredTuningSummary: diagnostics.measuredTuningSummary,
        renderDecisionModelCheck: diagnostics.renderDecisionModelCheck,
        renderDecisionModelReport: diagnostics.renderDecisionModelReport,
        renderEvalGradeLine: diagnostics.renderEvalGradeLine,
        vaultDecisionModelWarnings: diagnostics.vaultDecisionModelWarnings,
      };
    },
    async evaluation(): Promise<DecisionModelEvaluationGroup> {
      const [evalSpec, evalGrade] = await Promise.all([
        import("./eval-spec.ts"),
        import("./eval/grade.ts"),
      ]);
      return {
        decisionEvalSpecFor: evalSpec.decisionEvalSpecFor,
        runDecisionModelEval: evalGrade.runDecisionModelEval,
      };
    },
    async thresholds(): Promise<DecisionModelThresholdsGroup> {
      const [thresholds, useThresholds] = await Promise.all([
        import("./thresholds.ts"),
        import("./use-thresholds.ts"),
      ]);
      return {
        decisionThresholdsPath: thresholds.decisionThresholdsPath,
        parseThresholdsStore: thresholds.parseThresholdsStore,
        writeThresholdEntry: thresholds.writeThresholdEntry,
        appliedThreshold: useThresholds.appliedThreshold,
      };
    },
    async thresholdFit(): Promise<DecisionModelThresholdFitGroup> {
      const thresholdsFit = await import("./thresholds-fit.ts");
      return {
        runThresholdFit: thresholdsFit.runThresholdFit,
      };
    },
    async rerank(): Promise<DecisionModelRerankGroup> {
      const [contract, questions, run, state] = await Promise.all([
        import("./contract.ts"),
        import("./questions.ts"),
        import("./run.ts"),
        import("./state.ts"),
      ]);
      return {
        DecisionProviderError: contract.DecisionProviderError,
        RERANK_QUESTIONS: questions.RERANK_QUESTIONS,
        runDecision: run.runDecision,
        buildCandidateState: state.buildCandidateState,
        clip: state.clip,
        mayLeaveMachine: state.mayLeaveMachine,
      };
    },
    async groups<K extends DecisionModelGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<DecisionModelGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as DecisionModelGroupsOf<K>;
    },
  };
  return handle;
}
