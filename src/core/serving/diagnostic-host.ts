/**
 * The host members of a doctor pass and a repair, as one record for every
 * command and tool that runs one. Loaded at the call. The doctor states
 * the type (`DoctorHost`) and each call that passes the record is checked
 * against it, so this unit does not import the doctor.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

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
import { openMaintenance } from "../maintenance/index.ts";
import { openProjectHistory } from "../project-history/index.ts";
import { loadPermissionWarnings, processFacts } from "../runtime/index.ts";
import { machineStateRoot } from "../state/machine-state.ts";
import { CAPTURE_OUTBOX_DIR, CAPTURE_PARKED_DIR } from "../store/constants.ts";
import { resolveConfiguredStoreRoot, storesStateDir } from "../store/store-paths.ts";

/** The reader of the capture outbox. Its owner is loaded only on a machine that has one. */
async function captureOutboxReader() {
  const dir = join(storesStateDir(), CAPTURE_OUTBOX_DIR);
  if (!existsSync(dir)) return () => null;
  const { CAPTURE_ENTRY_MAX_AGE_MS, CAPTURE_WORKER_CEILING_MS, inspectCaptureOutbox } =
    await import("../delivery/anticipatory-queue.ts");
  return () => {
    const { waiting, parked, oldestWaitingAt, oldestParkedAt } = inspectCaptureOutbox(dir);
    return {
      dir,
      parkedDir: join(dir, CAPTURE_PARKED_DIR),
      waiting,
      parked,
      oldestWaitingAt,
      oldestParkedAt,
      workerMs: CAPTURE_WORKER_CEILING_MS,
      keptMs: CAPTURE_ENTRY_MAX_AGE_MS,
    };
  };
}

/** The record, with the managed block of the host files read through the door of its module. */
export async function composeDiagnosticHost() {
  const { openInstall } = await import("../install/index.ts");
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const { derivedStoreGitState } = await openProjectHistory().repository();
  const { selfHealUpgradeLockAdvice } = await openMaintenance().upgradeState();
  const { readRulesBlock, RulesBlockError } = await openInstall().rulesBlock();
  const captureOutbox = await captureOutboxReader();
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
    captureOutbox,
  });
}
