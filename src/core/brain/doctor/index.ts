/**
 * The door of `core/brain/doctor`: the opener of the doctor handle, the
 * types of its groups and the type inventory. Every operation is a member
 * of a group the handle loads on demand.
 */
export { openDoctor } from "./open.ts";
export type {
  DoctorAliasVerdictsGroup,
  DoctorExitsGroup,
  DoctorGroupName,
  DoctorGroups,
  DoctorGroupsOf,
  DoctorHandle,
  DoctorPassGroup,
  DoctorRemediationGroup,
  DoctorRepairGroup,
  DoctorSemanticGroup,
} from "./open.ts";
export type {
  DoctorBoardPort,
  DoctorDreamPort,
  DoctorMigrationPort,
  DoctorPolicy,
  DoctorReadsPort,
  DoctorRepairPolicy,
  DoctorRepairPort,
  DoctorTopicsPort,
  DoctorUpkeepPort,
  DoctorViewPort,
} from "./check.ts";
export type { EntityAliasVerdictPort } from "./entity-alias-verdicts.ts";
export type { DoctorHost } from "./host.ts";
export type { RepairOutcome } from "./repair.ts";
export type { RunDoctorOptions, RunDoctorResult } from "./report.ts";
export type { SemanticHealthPolicy } from "./semantic-health-check.ts";
