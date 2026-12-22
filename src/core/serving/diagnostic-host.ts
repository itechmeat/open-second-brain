/**
 * The host members of a doctor pass and a repair, as one record for every
 * command and tool that runs one. Loaded at the call. The doctor states
 * the type (`DoctorHost`) and each call that passes the record is checked
 * against it, so this unit does not import the doctor.
 */

import {
  discoverConfig,
  readDeviceId,
  resolveAgentName,
  resolveAutoLegacyRemoval,
  resolveRecallInjectEnabled,
} from "../config.ts";
import { findLegacyDisciplineJobs } from "../discipline/legacy-jobs.ts";
import { runDisciplineReport } from "../discipline/report.ts";
import { yesterdayWindow } from "../discipline/window.ts";
import { readRulesBlock, RulesBlockError } from "../install/rules-block.ts";
import { selfHealUpgradeLockAdvice } from "../maintenance/self-heal-upgrade-state.ts";
import { derivedStoreGitState } from "../project-history/git/reader.ts";
import { permissionWarningSinkFor } from "../runtime/permission-warnings.ts";

export const diagnosticHost = Object.freeze({
  discoverConfig,
  readDeviceId,
  resolveAgentName,
  resolveAutoLegacyRemoval,
  resolveRecallInjectEnabled,
  permissionWarningSinkFor,
  derivedStoreGitState,
  findLegacyDisciplineJobs,
  runDisciplineReport,
  yesterdayWindow,
  readRulesBlock,
  RulesBlockError,
  selfHealUpgradeLockAdvice,
});
