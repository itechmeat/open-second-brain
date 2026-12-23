/**
 * The topics handle: the operations over the topics of the configured
 * store, in groups loaded on demand.
 *
 * `openTopics()` is synchronous, reads nothing and holds no state. Every
 * group loads its own files at the point where a caller needs them, so
 * loading the door loads only the door, this opener and the vocabulary a
 * table reads.
 *
 * What the topics take from the dream and the decision model is loaded by
 * three members: `loadTopicPassOperations`, `loadTopicReviewOperations` and
 * `registerTopicWork`. A caller awaits one before it reads or writes
 * anything and passes the set to the operation; an operation called without
 * a member refuses by its name (`requireOperationFacts` of the paths door).
 */

/** The group `actions`: what the topic commands and tools run. */
export interface TopicsActionsGroup
  extends
    Pick<typeof import("./actions.ts"), "TopicActionError" | "runTopicAction">,
    Pick<typeof import("./verdicts.ts"), "loadTopicReviewOperations">,
    Pick<typeof import("./write.ts"), "TopicWriteError" | "topicRefusalCode"> {}

/** The group `note`: a note written into a topic it names. */
export interface TopicsNoteGroup extends Pick<
  typeof import("./note-topic.ts"),
  "NoteTopicError" | "attachNoteToTopic" | "planNoteTopic"
> {}

/** The group `review`: the topic section of the digest. */
export interface TopicsReviewGroup
  extends
    Pick<typeof import("./review.ts"), "readTopicReview" | "renderTopicReview">,
    Pick<typeof import("./verdicts.ts"), "loadTopicReviewOperations"> {}

/** The group `questions`: the closed questions a pass asks before it plans. */
export interface TopicsQuestionsGroup extends Pick<
  typeof import("./decide-auto.ts"),
  "decideBudgetWithin" | "loadTopicPassOperations" | "prepareClosedQuestions"
> {}

/** The group `step`: the topic step of the daily pass. */
export interface TopicsStepGroup extends Pick<
  typeof import("./dream-topic-step.ts"),
  "topicDreamPassStep"
> {}

/** The group `work`: the topic operations, registered where a surface reads the work queue. */
export interface TopicsWorkGroup extends Pick<
  typeof import("./decide-operations.ts"),
  "registerTopicWork"
> {}

/** The group `titles`: the titles of the private decision pages, as the doctor reads them. */
export interface TopicsTitlesGroup extends Pick<
  typeof import("./decision-titles.ts"),
  "isDecisionPageInput" | "pageReadComplete" | "privateDecisionTitlesOf"
> {}

/** The group `fold`: the fold of topic records, for a synchronous caller that reads them itself. */
export interface TopicsFoldGroup extends Pick<typeof import("./fold.ts"), "foldTopics"> {}

/** The group `reads`: the topics of a store, for a synchronous caller. */
export interface TopicsReadsGroup extends Pick<
  typeof import("./read.ts"),
  "readTopics" | "readTopicsOf"
> {}

/** The group `writes`: what a caller that completes a milestone writes and is refused with. */
export interface TopicsWritesGroup
  extends
    Pick<typeof import("./records.ts"), "topicBodyRejection">,
    Pick<typeof import("./write.ts"), "topicsUnreadable" | "writeTopicEvents"> {}

/** The group `pages`: what a rendered page reads of the topics, and the check of a record an edit makes. */
export interface TopicsPagesGroup
  extends
    Pick<typeof import("./candidates.ts"), "topicCandidates">,
    Pick<typeof import("./decision-titles.ts"), "decisionEventTitle" | "decisionTitlesOfCatchUp">,
    Pick<typeof import("./held-decisions.ts"), "isDecisionEvent" | "withHeldDecisions">,
    Pick<typeof import("./held-records.ts"), "heldRecordCounts" | "heldRecordIds">,
    Pick<typeof import("./records.ts"), "isTopicRecordKind" | "topicBodyRejection">,
    Pick<
      typeof import("./topic-names.ts"),
      "projectHubNames" | "renderedTopics" | "topicArchivePath" | "topicFolders" | "topicPagePath"
    > {}

/** The group `show`: one topic as stored, for the caller that renders its page. */
export interface TopicsShowGroup extends Pick<typeof import("./actions.ts"), "runTopicShow"> {}

/** The group `viewWriter`: which device holds the role of the view writer, and its records. */
export interface TopicsViewWriterGroup extends Pick<
  typeof import("./writer-state.ts"),
  | "VIEW_WRITER_KINDS"
  | "appendSetting"
  | "assertClockShape"
  | "claimSeen"
  | "claimSettled"
  | "foldViewWriter"
  | "pendingTarget"
  | "readViewWriter"
  | "releaseIfRequested"
  | "renderLockTarget"
> {}

/** The groups of the handle by name. */
export interface TopicsGroups {
  readonly actions: TopicsActionsGroup;
  readonly note: TopicsNoteGroup;
  readonly review: TopicsReviewGroup;
  readonly questions: TopicsQuestionsGroup;
  readonly step: TopicsStepGroup;
  readonly work: TopicsWorkGroup;
  readonly titles: TopicsTitlesGroup;
  readonly fold: TopicsFoldGroup;
  readonly pages: TopicsPagesGroup;
  readonly show: TopicsShowGroup;
  readonly reads: TopicsReadsGroup;
  readonly writes: TopicsWritesGroup;
  readonly viewWriter: TopicsViewWriterGroup;
}

/** The name of a group of the handle. */
export type TopicsGroupName = keyof TopicsGroups;

type Intersection<U> = (U extends unknown ? (u: U) => void : never) extends (i: infer I) => void
  ? I
  : never;

/** The members of several groups in one object. */
export type TopicsGroupsOf<K extends TopicsGroupName> = Intersection<TopicsGroups[K]>;

/** The topics handle: one loader per group, and the members of several groups at once. */
export interface TopicsHandle {
  actions(): Promise<TopicsActionsGroup>;
  note(): Promise<TopicsNoteGroup>;
  review(): Promise<TopicsReviewGroup>;
  questions(): Promise<TopicsQuestionsGroup>;
  step(): Promise<TopicsStepGroup>;
  work(): Promise<TopicsWorkGroup>;
  titles(): Promise<TopicsTitlesGroup>;
  fold(): Promise<TopicsFoldGroup>;
  pages(): Promise<TopicsPagesGroup>;
  show(): Promise<TopicsShowGroup>;
  reads(): Promise<TopicsReadsGroup>;
  writes(): Promise<TopicsWritesGroup>;
  viewWriter(): Promise<TopicsViewWriterGroup>;
  /** Load the named groups together and return their members in one object. */
  groups<K extends TopicsGroupName>(...names: ReadonlyArray<K>): Promise<TopicsGroupsOf<K>>;
}

export function openTopics(): TopicsHandle {
  const handle: TopicsHandle = {
    async actions(): Promise<TopicsActionsGroup> {
      const [actions, verdicts, write] = await Promise.all([
        import("./actions.ts"),
        import("./verdicts.ts"),
        import("./write.ts"),
      ]);
      return {
        TopicActionError: actions.TopicActionError,
        runTopicAction: actions.runTopicAction,
        loadTopicReviewOperations: verdicts.loadTopicReviewOperations,
        TopicWriteError: write.TopicWriteError,
        topicRefusalCode: write.topicRefusalCode,
      };
    },
    async note(): Promise<TopicsNoteGroup> {
      const noteTopic = await import("./note-topic.ts");
      return {
        NoteTopicError: noteTopic.NoteTopicError,
        attachNoteToTopic: noteTopic.attachNoteToTopic,
        planNoteTopic: noteTopic.planNoteTopic,
      };
    },
    async review(): Promise<TopicsReviewGroup> {
      const [review, verdicts] = await Promise.all([
        import("./review.ts"),
        import("./verdicts.ts"),
      ]);
      return {
        loadTopicReviewOperations: verdicts.loadTopicReviewOperations,
        readTopicReview: review.readTopicReview,
        renderTopicReview: review.renderTopicReview,
      };
    },
    async questions(): Promise<TopicsQuestionsGroup> {
      const decideAuto = await import("./decide-auto.ts");
      return {
        decideBudgetWithin: decideAuto.decideBudgetWithin,
        loadTopicPassOperations: decideAuto.loadTopicPassOperations,
        prepareClosedQuestions: decideAuto.prepareClosedQuestions,
      };
    },
    async step(): Promise<TopicsStepGroup> {
      const dreamTopicStep = await import("./dream-topic-step.ts");
      return {
        topicDreamPassStep: dreamTopicStep.topicDreamPassStep,
      };
    },
    async work(): Promise<TopicsWorkGroup> {
      const decideOperations = await import("./decide-operations.ts");
      return {
        registerTopicWork: decideOperations.registerTopicWork,
      };
    },
    async titles(): Promise<TopicsTitlesGroup> {
      const decisionTitles = await import("./decision-titles.ts");
      return {
        isDecisionPageInput: decisionTitles.isDecisionPageInput,
        pageReadComplete: decisionTitles.pageReadComplete,
        privateDecisionTitlesOf: decisionTitles.privateDecisionTitlesOf,
      };
    },
    async fold(): Promise<TopicsFoldGroup> {
      const fold = await import("./fold.ts");
      return {
        foldTopics: fold.foldTopics,
      };
    },
    async pages(): Promise<TopicsPagesGroup> {
      const [candidates, decisionTitles, heldDecisions, heldRecords, records, topicNames] =
        await Promise.all([
          import("./candidates.ts"),
          import("./decision-titles.ts"),
          import("./held-decisions.ts"),
          import("./held-records.ts"),
          import("./records.ts"),
          import("./topic-names.ts"),
        ]);
      return {
        topicCandidates: candidates.topicCandidates,
        decisionEventTitle: decisionTitles.decisionEventTitle,
        decisionTitlesOfCatchUp: decisionTitles.decisionTitlesOfCatchUp,
        isDecisionEvent: heldDecisions.isDecisionEvent,
        withHeldDecisions: heldDecisions.withHeldDecisions,
        heldRecordCounts: heldRecords.heldRecordCounts,
        heldRecordIds: heldRecords.heldRecordIds,
        isTopicRecordKind: records.isTopicRecordKind,
        topicBodyRejection: records.topicBodyRejection,
        projectHubNames: topicNames.projectHubNames,
        renderedTopics: topicNames.renderedTopics,
        topicArchivePath: topicNames.topicArchivePath,
        topicFolders: topicNames.topicFolders,
        topicPagePath: topicNames.topicPagePath,
      };
    },
    async show(): Promise<TopicsShowGroup> {
      const actions = await import("./actions.ts");
      return {
        runTopicShow: actions.runTopicShow,
      };
    },
    async reads(): Promise<TopicsReadsGroup> {
      const read = await import("./read.ts");
      return {
        readTopics: read.readTopics,
        readTopicsOf: read.readTopicsOf,
      };
    },
    async writes(): Promise<TopicsWritesGroup> {
      const [records, write] = await Promise.all([import("./records.ts"), import("./write.ts")]);
      return {
        topicBodyRejection: records.topicBodyRejection,
        topicsUnreadable: write.topicsUnreadable,
        writeTopicEvents: write.writeTopicEvents,
      };
    },
    async viewWriter(): Promise<TopicsViewWriterGroup> {
      const writerState = await import("./writer-state.ts");
      return {
        VIEW_WRITER_KINDS: writerState.VIEW_WRITER_KINDS,
        appendSetting: writerState.appendSetting,
        assertClockShape: writerState.assertClockShape,
        claimSeen: writerState.claimSeen,
        claimSettled: writerState.claimSettled,
        foldViewWriter: writerState.foldViewWriter,
        pendingTarget: writerState.pendingTarget,
        readViewWriter: writerState.readViewWriter,
        releaseIfRequested: writerState.releaseIfRequested,
        renderLockTarget: writerState.renderLockTarget,
      };
    },
    async groups<K extends TopicsGroupName>(
      ...names: ReadonlyArray<K>
    ): Promise<TopicsGroupsOf<K>> {
      const loaded = await Promise.all(names.map((name) => handle[name]()));
      return Object.assign({}, ...loaded) as TopicsGroupsOf<K>;
    },
  };
  return handle;
}
