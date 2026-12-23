/**
 * The operations the upkeep module takes from its caller, for tests that
 * call it directly: the same groups of the same doors entry code opens,
 * taken once for the test process.
 */

import { openClaims } from "../../src/core/claims/index.ts";
import type { EntityAliasVerdictPort } from "../../src/core/brain/doctor/index.ts";
import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import { runJsonCommandBridge } from "../../src/core/reliability/command-bridge.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { openUpkeep } from "../../src/core/upkeep/index.ts";
import { oneRecoveryPointGate } from "../../src/core/snapshots/snapshot-gate.ts";
import type { DestructiveSnapshotGate } from "../../src/core/brain/types.ts";
import { archivePage, executeRecompile, planRecompile } from "../../src/core/brain/recompile.ts";
import { runHygieneScan } from "../../src/core/upkeep/hygiene/scan.ts";
import type { SnapshotHygieneScan } from "../../src/core/brain/temporal/operator-snapshot.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import {
  defaultConfigPath,
  machinePlace,
  MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY,
  MAINTENANCE_CUSTOM_TASKS_ENV,
  resolveMaintenanceCustomTasksSwitch,
  resolveMaintenanceEmbeddings,
  resolveVault,
} from "../../src/core/config.ts";
import type { PlatformDirsEnv } from "../../src/core/paths/index.ts";
import {
  evaluateIngestAdmission,
  type EvaluateIngestAdmissionOptions,
  type IngestAdmission,
} from "../../src/core/upkeep/storage/gate.ts";
import { createCustomTaskRunner } from "../../src/core/runtime/custom-task-host.ts";
import { RUNNING_PROCESS } from "../../src/core/runtime/process-alive.ts";
import { AGENT_PROGRAMS } from "../../src/core/runtime/run-program.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import type { LaneTaskBuildOptions } from "../../src/core/upkeep/maintenance/lane-tasks.ts";
import type {
  CustomTaskSettingsPort,
  DedupVerdictPort,
  HealthBaselinePort,
  HygieneApplyPort,
  HygieneScanPort,
  LaneSettingsPort,
  PayloadReferencesPort,
  RecompilePort,
  RelinkAnchorsPort,
  StorageGatePort,
  StorageReportPort,
  VitalsPort,
} from "../../src/core/upkeep/ports.ts";

const claims = await openClaims().groups("extraction", "ledger", "upkeepReads");
const policy = openPolicy({ vault: null, configPath: "unused" });

/** What a hygiene scan reads of the rules and the claims. */
export const hygieneScanPort: HygieneScanPort = {
  ...(await openRules().groups("upkeepScan")),
  ...(await openClaims().groups("upkeepScan")),
};

/** What the application of a hygiene plan calls beside the policy of its writes. */
export const hygieneApplyPort: HygieneApplyPort = {
  ...(await openRules().groups("upkeepWork")),
  appendClaimEvent: claims.appendClaimEvent,
  buildEntityIndex: claims.buildEntityIndex,
  normalizeEntityName: claims.normalizeEntityName,
};

/** What the verdicts on duplicate findings read. */
export const dedupVerdictPort: DedupVerdictPort = {
  memoryFromStore: hygieneScanPort.memoryFromStore,
  parsePreference: hygieneScanPort.parsePreference,
  parsePreferenceMeta: hygieneScanPort.parsePreferenceMeta,
  storePagesIn: hygieneScanPort.storePagesIn,
  decisionOperations: () => openDecisionModel().groups("advisory", "questions", "verdicts"),
};

/** What the verdicts on alias candidates read. */
export const aliasVerdictPort: EntityAliasVerdictPort = {
  ...(await openClaims().diagnosticReads()),
  decisionOperations: dedupVerdictPort.decisionOperations,
};

/** The call of a configured conflict resolver, as entry code passes it. */
export const resolveConflict = runJsonCommandBridge;

/** The hygiene scan of an operator snapshot. */
export const snapshotHygieneScan: SnapshotHygieneScan = (vault, options) =>
  runHygieneScan(vault, { ...options, operations: hygieneScanPort });

/** The recompile operations the entry files hand to a hygiene apply. */
export const recompileOperations: RecompilePort = { archivePage, executeRecompile, planRecompile };

/** The recovery point gate of a run with this configuration. */
export function hygieneGate(configPath: string): DestructiveSnapshotGate {
  return oneRecoveryPointGate(() => ({ configPath }));
}

/** The readers of the settings the storage files, the lane and the watchdog take. */
export const settingsPort: LaneSettingsPort & StorageGatePort & StorageReportPort =
  await policy.groups("upkeepSettings");

/** The readers and writers of the health baseline. */
export const healthBaselinePort: HealthBaselinePort = {
  ...settingsPort,
  ...(await policy.groups("upkeepSettings", "settings")),
};

/** The preferences the vitals scorecard counts. */
export const vitalsPort: VitalsPort = await openRules().groups("upkeepRecords");

/** What the link repair of the signals reads of the claims and the rules. */
export const relinkPort: RelinkAnchorsPort = {
  ...claims,
  parseSignal: (await openRules().groups("signals")).parseSignal,
};

/** What the scan for payload references asks of its caller. */
export const payloadPort: PayloadReferencesPort = {
  resolveVault,
  outsideReferences: (await openUpkeep().payloads()).outsideReferences,
};

/** The switch of the custom maintenance tasks. */
export const customTaskSettings: CustomTaskSettingsPort = {
  MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY,
  MAINTENANCE_CUSTOM_TASKS_ENV,
  resolveMaintenanceCustomTasksSwitch,
};

/** The configuration file and the platform folders of this process, as an entry passes them. */
export function machinePlaces(): { configPath: string; platformDirsEnv: PlatformDirsEnv } {
  return { configPath: defaultConfigPath(), platformDirsEnv: processDirsEnv() };
}

/** What a run of the lane takes from its caller beside its tasks. */
export function laneRunPlaces(): { settings: LaneSettingsPort; platformDirsEnv: PlatformDirsEnv } {
  return { settings: settingsPort, platformDirsEnv: processDirsEnv() };
}

/** What the tasks of the lane take from their caller, bound to `configPath`. */
export function laneTaskPorts(
  configPath: string,
): Pick<
  LaneTaskBuildOptions,
  | "agentHost"
  | "customTaskRunner"
  | "customTaskSettings"
  | "maintenanceEmbeddings"
  | "relinkOperations"
  | "newSnapshotGate"
  | "dreamProcess"
  | "place"
> {
  return {
    agentHost: AGENT_PROGRAMS,
    dreamProcess: RUNNING_PROCESS,
    place: machinePlace(configPath),
    customTaskRunner: createCustomTaskRunner,
    customTaskSettings,
    maintenanceEmbeddings: resolveMaintenanceEmbeddings,
    relinkOperations: relinkPort,
    newSnapshotGate: () => hygieneGate(configPath),
  };
}

/** The capacity gate of an ingest, as an entry binds it for the inbox drain. */
export function admitIngest(
  vault: string,
  configPath: string,
  opts?: EvaluateIngestAdmissionOptions,
): IngestAdmission {
  return evaluateIngestAdmission(vault, configPath, { ...settingsPort, ...machinePlaces() }, opts);
}
