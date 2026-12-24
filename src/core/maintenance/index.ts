/**
 * The door of `core/maintenance`: the opener of the maintenance handle, the
 * types of its groups and the type inventory. Every operation is a member of
 * a group the handle loads on demand.
 */
export { openMaintenance } from "./open.ts";
export type {
  MaintenanceBoardGroup,
  MaintenanceBoardStoreGroup,
  MaintenanceCurrentGroup,
  MaintenanceDependenciesGroup,
  MaintenanceGroupName,
  MaintenanceGroups,
  MaintenanceHandle,
  MaintenanceProgramsGroup,
  MaintenancePulseGroup,
  MaintenanceReindexGroup,
  MaintenanceUpgradeGroup,
  MaintenanceUpgradeStateGroup,
  MaintenanceViewPassGroup,
} from "./open.ts";
export type { SelfHealUpgradeFailure } from "./self-heal-upgrade-state.ts";
export type { UpgradeFilePlan, UpgradePlan } from "./upgrade.ts";
