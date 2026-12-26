/**
 * The door of `core/brain/link-graph`: the opener of the link graph handle,
 * the types of its groups and the type inventory. Every operation is a
 * member of a group the handle loads on demand.
 */
export { openLinkGraph } from "./open.ts";
export type {
  LinkGraphGroupName,
  LinkGraphGroups,
  LinkGraphGroupsOf,
  LinkGraphHandle,
  LinkGraphBacklinksGroup,
  LinkGraphBridgesGroup,
  LinkGraphCoOccurrenceGroup,
  LinkGraphCommunitiesGroup,
  LinkGraphConceptClusterGroup,
  LinkGraphGraphStatsGroup,
  LinkGraphHallwaysGroup,
  LinkGraphHubsGroup,
  LinkGraphLinksGroup,
  LinkGraphMocAuditGroup,
  LinkGraphOrphanRepairGroup,
  LinkGraphRepairLaneGroup,
  LinkGraphSessionMiningGroup,
  LinkGraphSessionRefsGroup,
  LinkGraphUnlinkedGroup,
  LinkGraphSnapshotGroup,
  LinkGraphNoteLinksGroup,
} from "./open.ts";
export type {
  BacklinkIndex,
  BacklinkIndexPort,
  BacklinkRef,
  BacklinkSourceKind,
} from "./backlinks.ts";
export type { GraphHoldout, HoldoutGateResult } from "./graph-holdout.ts";
export type { GraphStats } from "./graph-index.ts";
export type { HubSelectionPort } from "./hub-candidates.ts";
export type { LinkedNote, NoteGraphJudges, NoteGraphStore } from "./note-links.ts";
export type { OrphanRepairPolicy, OrphanRepairReport } from "./orphan-repair.ts";
export type { RepairDecision, RepairLinkPolicy, RepairReport } from "./repair-lane.ts";
export type { OrphanSessionPort } from "./session-refs.ts";
export type { PreferencePagePolicy } from "./alias-index.ts";
