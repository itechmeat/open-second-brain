/**
 * The door of `core/project-history`: the opener of the project history
 * handle, the types of its groups and the type inventory. Every operation
 * is a member of a group the handle loads on demand.
 */
export { openProjectHistory } from "./open.ts";
export type {
  ProjectHistoryArchitectureGroup,
  ProjectHistoryCodegraphGroup,
  ProjectHistoryGroupName,
  ProjectHistoryGroups,
  ProjectHistoryGroupsOf,
  ProjectHistoryHandle,
  ProjectHistoryHistoryGroup,
  ProjectHistoryNoteHistoryGroup,
  ProjectHistoryRepositoryGroup,
  ProjectHistoryResumeGroup,
} from "./open.ts";
export type { ManifestReading } from "./architect/manifests.ts";
export type {
  CheckoutState,
  GitRepositoryLayout,
  GitUnansweredCode,
  WorkCheckout,
  WorkCommit,
} from "./git/reader.ts";
export type { GitCommitFilter, GitCommitRecord } from "./git/store.ts";
export type { CodegraphReport } from "./partner/codegraph-report.ts";
export type { ResumeCheckout, ResumeEvent, ResumeFacts, ResumeRecord } from "./resume/facts.ts";
