/**
 * The door of `core/view`: the opener of the human view handle, the types
 * of its groups, the ports a caller fills and the type inventory. Every
 * operation is a member of a group the handle loads on demand.
 */
export { openView } from "./open.ts";
export type {
  ViewAcceptGroup,
  ViewAutoGroup,
  ViewDreamStepGroup,
  ViewGroupName,
  ViewGroups,
  ViewGroupsOf,
  ViewHandle,
  ViewPassGroup,
  ViewPulsePageGroup,
  ViewRecoverGroup,
  ViewStartGroup,
  ViewTopicPageGroup,
  ViewWriterFactsGroup,
  ViewWriterGroup,
} from "./open.ts";
export type { AutoViewResult } from "./auto-render.ts";
export type {
  ViewBoardOperations,
  ViewDreamPorts,
  ViewPassHost,
  ViewPassSteps,
  ViewPulseOperations,
  ViewPulsePageOperations,
  ViewRuleOperations,
  ViewTopicOperations,
  ViewTopicPageOperations,
  ViewWriterRole,
} from "./ports.ts";
export type { ViewPassReport } from "./render.ts";
export type { RequestResult } from "./writer.ts";
