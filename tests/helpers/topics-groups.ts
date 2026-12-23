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
};

/** The types of the door by the file that declares each. */
export const TOPICS_TYPES: Readonly<Record<string, ReadonlyArray<string>>> = {
  "./actions.ts": ["TopicActionContext", "TopicActionInput", "TopicShowPage"],
  "./constants.ts": ["TopicItemKind", "TopicLogClass", "TopicShownStatus", "TopicStatus"],
  "./decide-auto.ts": ["PrepareClosedQuestionsOptions", "TopicPassOperations"],
  "./decide-questions.ts": ["TopicPlanningOperations", "TopicWorkOperations"],
  "./decision-titles.ts": ["DecisionTitles"],
  "./fold.ts": ["TopicFold", "TopicItem", "TopicState"],
  "./note-topic.ts": ["NoteTopicOutcome", "NoteTopicPlan"],
  "./open.ts": [
    "TopicsActionsGroup",
    "TopicsGroupName",
    "TopicsGroups",
    "TopicsGroupsOf",
    "TopicsHandle",
    "TopicsNoteGroup",
    "TopicsQuestionsGroup",
    "TopicsReviewGroup",
    "TopicsStepGroup",
    "TopicsTitlesGroup",
    "TopicsWorkGroup",
  ],
  "./read.ts": ["TopicRead"],
  "./topic-names.ts": ["TopicRuleView"],
  "./verdicts.ts": ["TopicReviewOperations"],
  "./write.ts": ["TopicRefusalCode"],
  "./writer-state.ts": ["AnyStoreHandle", "ViewWriterState", "ViewWriterWriteOptions"],
};
