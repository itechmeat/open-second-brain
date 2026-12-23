/**
 * The groups of the topics handle: the files each group loads with the
 * members each file declares, and the types the door forwards. The door
 * test and the load test hold the opener to these tables.
 */

/** Every member is a binding of one of the module's own files. */
export const TOPICS_GROUPS: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  actions: {
    "./actions.ts": ["TopicActionError", "runTopicAction"],
    "./verdicts.ts": ["loadTopicReviewOperations"],
    "./write.ts": ["TopicWriteError", "topicRefusalCode"],
  },
  note: { "./note-topic.ts": ["NoteTopicError", "attachNoteToTopic", "planNoteTopic"] },
  review: {
    "./review.ts": ["readTopicReview", "renderTopicReview"],
    "./verdicts.ts": ["loadTopicReviewOperations"],
  },
  questions: {
    "./decide-auto.ts": ["decideBudgetWithin", "loadTopicPassOperations", "prepareClosedQuestions"],
  },
  work: { "./decide-operations.ts": ["registerTopicWork"] },
  titles: {
    "./decision-titles.ts": ["isDecisionPageInput", "pageReadComplete", "privateDecisionTitlesOf"],
  },
  step: { "./dream-topic-step.ts": ["topicDreamPassStep"] },
  fold: { "./fold.ts": ["foldTopics"] },
  pages: {
    "./candidates.ts": ["topicCandidates"],
    "./decision-titles.ts": ["decisionEventTitle", "decisionTitlesOfCatchUp"],
    "./held-decisions.ts": ["isDecisionEvent", "withHeldDecisions"],
    "./held-records.ts": ["heldRecordCounts", "heldRecordIds"],
    "./records.ts": ["isTopicRecordKind", "topicBodyRejection"],
    "./topic-names.ts": [
      "projectHubNames",
      "renderedTopics",
      "topicArchivePath",
      "topicFolders",
      "topicPagePath",
    ],
  },
  show: { "./actions.ts": ["runTopicShow"] },
  reads: { "./read.ts": ["readTopics", "readTopicsOf"] },
  writes: {
    "./records.ts": ["topicBodyRejection"],
    "./write.ts": ["topicsUnreadable", "writeTopicEvents"],
  },
  viewWriter: {
    "./writer-state.ts": [
      "VIEW_WRITER_KINDS",
      "appendSetting",
      "assertClockShape",
      "claimSeen",
      "claimSettled",
      "foldViewWriter",
      "pendingTarget",
      "readViewWriter",
      "releaseIfRequested",
      "renderLockTarget",
    ],
  },
};

/** The types of the door by the file that declares each. */
export const TOPICS_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./actions.ts": ["TopicActionContext", "TopicActionInput", "TopicShowPage"],
  "./constants.ts": [
    "TopicItemKind",
    "TopicLogClass",
    "TopicMilestoneDoneKind",
    "TopicShownStatus",
    "TopicStatus",
    "TopicStream",
  ],
  "./decide-auto.ts": ["PrepareClosedQuestionsOptions", "TopicPassOperations"],
  "./decide-questions.ts": ["TopicPlanningOperations", "TopicWorkOperations"],
  "./decision-titles.ts": ["DecisionTitles"],
  "./fold.ts": ["TopicFold", "TopicItem", "TopicState"],
  "./note-topic.ts": ["NoteTopicOutcome", "NoteTopicPlan"],
  "./open.ts": [
    "TopicsActionsGroup",
    "TopicsFoldGroup",
    "TopicsGroupName",
    "TopicsGroups",
    "TopicsGroupsOf",
    "TopicsHandle",
    "TopicsNoteGroup",
    "TopicsPagesGroup",
    "TopicsQuestionsGroup",
    "TopicsReadsGroup",
    "TopicsReviewGroup",
    "TopicsShowGroup",
    "TopicsStepGroup",
    "TopicsTitlesGroup",
    "TopicsViewWriterGroup",
    "TopicsWorkGroup",
    "TopicsWritesGroup",
  ],
  "./read.ts": ["TopicRead"],
  "./topic-names.ts": ["TopicRuleView"],
  "./verdicts.ts": ["TopicReviewOperations"],
  "./write.ts": ["TopicRefusalCode"],
  "./writer-state.ts": ["AnyStoreHandle", "ViewWriterState", "ViewWriterWriteOptions"],
};
