/**
 * The door of `core/topics`: the opener of the topics handle, the types of
 * its groups, the type inventory, and the vocabulary another module
 * reads while its file is loaded or in a synchronous call. Every other value is a member of a
 * group the handle loads on demand.
 */
export { openTopics } from "./open.ts";
export type {
  TopicsGroupName,
  TopicsGroups,
  TopicsGroupsOf,
  TopicsHandle,
  TopicsActionsGroup,
  TopicsNoteGroup,
  TopicsReviewGroup,
  TopicsQuestionsGroup,
  TopicsFoldGroup,
  TopicsReadsGroup,
  TopicsStepGroup,
  TopicsViewWriterGroup,
  TopicsWorkGroup,
  TopicsTitlesGroup,
  TopicsPagesGroup,
  TopicsShowGroup,
  TopicsWritesGroup,
} from "./open.ts";
export {
  TOPIC_ACTIONS,
  TOPIC_DORMANT_STATUS,
  TOPIC_EARNED_LOG_CLASSES,
  TOPIC_PAGE_BUDGET,
  TOPIC_PERSONAL_SCOPE,
  TOPIC_PROJECT_SCOPE_PREFIX,
  TOPIC_RECORD_ACTION_KINDS,
  TOPIC_STATUSES,
  TOPIC_TEXT_ORIGIN,
  VIEW_WRITER_CLAIM_KIND,
  VIEW_WRITER_REQUEST_KIND,
} from "./constants.ts";
export type { TopicActionContext, TopicActionInput, TopicShowPage } from "./actions.ts";
export type {
  TopicItemKind,
  TopicLogClass,
  TopicMilestoneDoneKind,
  TopicShownStatus,
  TopicStatus,
  TopicStream,
} from "./constants.ts";
export type { PrepareClosedQuestionsOptions, TopicPassOperations } from "./decide-auto.ts";
export type { TopicPlanningOperations, TopicWorkOperations } from "./decide-questions.ts";
export type { DecisionTitles } from "./decision-titles.ts";
export type { TopicFold, TopicItem, TopicState } from "./fold.ts";
export type { NoteTopicOutcome, NoteTopicPlan } from "./note-topic.ts";
export type { TopicRead } from "./read.ts";
export type { TopicRuleView } from "./topic-names.ts";
export type { TopicReviewOperations } from "./verdicts.ts";
export type { TopicRefusalCode } from "./write.ts";
export type { AnyStoreHandle, ViewWriterState, ViewWriterWriteOptions } from "./writer-state.ts";
