/**
 * The door of `core/install`: the opener of the install handle, the types of
 * its groups and the types its callers name. Every operation is a member of
 * a group the handle loads on demand.
 */
export { openInstall } from "./open.ts";
export type {
  InstallAdaptersGroup,
  InstallAiderGroup,
  InstallBoardHostGroup,
  InstallBrainGroup,
  InstallCommandProbeGroup,
  InstallConfigTemplateGroup,
  InstallConnectionGroup,
  InstallEnvironmentGroup,
  InstallFrictionGroup,
  InstallGroupName,
  InstallGroups,
  InstallGroupsOf,
  InstallHandle,
  InstallHeadlessGroup,
  InstallInstructionsGroup,
  InstallLaunchersGroup,
  InstallOrientGroup,
  InstallOwnershipGroup,
  InstallReadinessGroup,
  InstallResolverParityGroup,
  InstallRulesBlockGroup,
  InstallSelftestGroup,
  InstallStoreGroup,
  InstallUpdateGroup,
  InstallVersionsGroup,
} from "./open.ts";
export type { AiderSpawnResult } from "./adapters/aider-wrapper.ts";
export type { ConnectionResult, ExpectedTools } from "./connection-check.ts";
export type { ReadinessReport, ReadinessStatus } from "./doctor-readiness.ts";
export type { SelftestReport } from "./doctor-selftest.ts";
export type { FrictionDiff, FrictionInput, FrictionMatrix } from "./friction.ts";
export type { EnsureBrainStoreResult } from "./init-store.ts";
export type { BootstrapBrainResult } from "./init.ts";
export type { InstallRecord, InstalledVerdict } from "./installed-version.ts";
export type { InstructionBlockPlan } from "./instruction-block.ts";
export type { DataOwnership } from "./ownership.ts";
export type { OrientDecision } from "./pretool-orient.ts";
export type {
  ApplyOpts,
  ApplyResult,
  DetectResult,
  InstallAdapter,
  InstallEnv,
  InstallPlan,
  InstallStep,
  ManifestEntry,
  McpPayload,
  UninstallResult,
  VerifyResult,
} from "./types.ts";
export type { UpdateResult, UpdateTargetResult } from "./update.ts";
export type { WireOutcome } from "./wire-probe.ts";
