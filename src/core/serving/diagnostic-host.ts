/**
 * The host members of a doctor pass and a repair, as one record for every
 * command and tool that runs one. Loaded at the call. The doctor states
 * the type (`DoctorHost`) and each call that passes the record is checked
 * against it, so this unit does not import the doctor.
 */

import {
  discoverConfig,
  machinePlace,
  storeMachinePlace,
  readDeviceId,
  resolveAgentName,
  resolveAutoLegacyRemoval,
  resolveRecallInjectEnabled,
  resolveViewTarget,
} from "../config.ts";
import { findLegacyDisciplineJobs } from "../discipline/legacy-jobs.ts";
import { runDisciplineReport } from "../discipline/report.ts";
import { yesterdayWindow } from "../discipline/window.ts";
import { selfHealUpgradeLockAdvice } from "../maintenance/self-heal-upgrade-state.ts";
import { derivedStoreGitState } from "../project-history/git/reader.ts";
import { permissionWarningSinkFor } from "../runtime/permission-warnings.ts";
import { processFacts } from "../runtime/process-identity.ts";
import { machineStateRoot } from "../state/machine-state.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";

/** The record, with the managed block of the host files read through the door of its module. */
export async function composeDiagnosticHost() {
  const { openInstall } = await import("../install/index.ts");
  const { readRulesBlock, RulesBlockError } = await openInstall().rulesBlock();
  return Object.freeze({
    discoverConfig,
    readDeviceId,
    resolveAgentName,
    resolveAutoLegacyRemoval,
    machinePlace,
    migrationSite: (configPath?: string) => ({
      ...storeMachinePlace(resolveConfiguredStoreRoot, configPath),
      ...processFacts(),
      stateRoot: machineStateRoot,
    }),
    resolveRecallInjectEnabled,
    resolveViewTarget,
    permissionWarningSinkFor,
    derivedStoreGitState,
    findLegacyDisciplineJobs,
    runDisciplineReport,
    yesterdayWindow,
    readRulesBlock,
    RulesBlockError,
    selfHealUpgradeLockAdvice,
  });
}
