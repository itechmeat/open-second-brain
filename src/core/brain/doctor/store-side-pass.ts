/**
 * The doctor pass of a machine with no vault and a readable brain store,
 * and of a store-only machine whose vault holds no `Brain/` (design D14,
 * task 2.10).
 *
 * There is no legacy tree to check, so the vault pass's record, log and
 * link checks have nothing to read. What still holds is the store side:
 * the store itself (`store-check.ts`: root, partitions, write failures,
 * trust), the human view writer (`view-writer-check.ts`) and this
 * machine's device-local state (`device-state-check.ts`). Those checks
 * take a {@link StoreSideCheckContext}, which carries no vault, and run
 * here exactly as they run in the vault pass.
 */

import { requireDecisionReads } from "../../dream/queue/status-view.ts";
import { MissingOperationError, requirePolicyOperations } from "../../paths/index.ts";
import { computeTrustVerdict } from "../../rules/trust/compute-trust-verdict.ts";
import type { TrustVerdict } from "../types.ts";
import type { DoctorFindings, InstallationChecks, StoreSideDoctorCheck } from "./check.ts";
import { adoptConflictsCheck } from "./adopt-conflicts-check.ts";
import { laneIdMisfiledCheck } from "./lane-id-check.ts";
import { deviceStateCheck } from "./device-state-check.ts";
import { legacyLocalFilesCheck } from "./migration-check.ts";
import type { RunDoctorOptions, RunDoctorResult } from "./report.ts";
import { storeCheck } from "./store-check.ts";
import { requireViewWriterReads, viewWriterCheck } from "./view-writer-check.ts";
import { dreamOwnerCheck } from "./dream-owner-check.ts";
import { dreamQueueCheck } from "./dream-queue-check.ts";
import { dreamReplayCheck } from "./dream-replay-check.ts";
import { dreamTriggerCheck } from "./dream-trigger-check.ts";
import { installationChecks } from "./installation-checks.ts";
import { reviewObligationSharedCheck } from "./review-obligation-check.ts";
import { boardCheck, requireBoardNames } from "./board-check.ts";
import { ruleSubjectsCheck } from "./rule-subjects-check.ts";
import { repairsCheck } from "./repairs-check.ts";
import { mcpTokenAgentCheck } from "./mcp-token-agent-check.ts";

/**
 * The store-side checks, in the order the vault pass runs them, with the
 * installation and machine checks of `installation` at their positions.
 */
export function storeSideChecks(
  installation: InstallationChecks,
): ReadonlyArray<StoreSideDoctorCheck> {
  const { disciplineDoctorCheck, legacyDisciplineJobsCheck } = installation;
  const STORE_SIDE_CHECKS: ReadonlyArray<StoreSideDoctorCheck> = Object.freeze([
    storeCheck,
    viewWriterCheck,
    dreamOwnerCheck,
    dreamQueueCheck,
    dreamReplayCheck,
    dreamTriggerCheck,
    deviceStateCheck,
    adoptConflictsCheck,
    laneIdMisfiledCheck,
    legacyLocalFilesCheck,
    disciplineDoctorCheck,
    legacyDisciplineJobsCheck,
    reviewObligationSharedCheck,
    boardCheck,
    ruleSubjectsCheck,
    repairsCheck,
    // The names of the HTTP MCP callers: the device's token map is served
    // with no vault too.
    mcpTokenAgentCheck,
  ]);
  return STORE_SIDE_CHECKS;
}

/**
 * Run the store-side checks and report them as a doctor result: with no
 * vault, or for a vault with no `Brain/` on a store-only machine, where
 * the store is the brain and the vault pass has nothing to read.
 */
export function runStoreSideDoctor(
  // No store-side check words a finding by the neutralization gate.
  opts: Omit<RunDoctorOptions, "readMarkdownNeutralizeMode">,
  vault: string | null = null,
): RunDoctorResult {
  requireDecisionReads(opts.policy, "runStoreSideDoctor");
  requireViewWriterReads(opts.policy, "runStoreSideDoctor");
  requireBoardNames(opts.policy, "runStoreSideDoctor");
  requirePolicyOperations(opts.policy, ["loadBrainConfig"], "runStoreSideDoctor");
  const findings: DoctorFindings = { issues: [], uncertain: [] };
  const ctx = {
    policy: opts.policy,
    vault,
    now: opts.now ?? new Date(),
    dbPath: opts.dbPath,
    configPath: opts.configPath,
    ...(opts.board !== undefined ? { board: opts.board } : {}),
    env: opts.env,
    ...(opts.readable !== undefined ? { readable: opts.readable } : {}),
    ...(opts.reach !== undefined ? { reach: opts.reach } : {}),
    ...(opts.withholdsPrivate === true ? { withholdsPrivate: true } : {}),
    ...(opts.issuesOnly === true ? { issuesOnly: true } : {}),
    protectToOwner: opts.protectToOwner,
    platformDirsEnv: opts.platformDirsEnv,
    readIndexStamp: opts.readIndexStamp,
    searchOperations: opts.searchOperations,
  };
  for (const check of storeSideChecks(opts.installationChecks ?? installationChecks())) {
    if (!check.failSoft) {
      check.run(ctx, findings);
      continue;
    }
    try {
      check.run(ctx, findings);
    } catch (e) {
      if (e instanceof MissingOperationError) throw e;
      /* doctor never throws */
    }
  }
  const warnings = findings.issues.filter((i) => i.severity === "warning");
  const errors = findings.issues.filter((i) => i.severity === "error");
  const trustVerdict: TrustVerdict = computeTrustVerdict({
    doctorWarnings: warnings,
    doctorErrors: errors,
    dreamWarnings: [],
    verification: { confirmed: 0, drift: 0, regression: 0, missing_evidence: 0 },
  });
  return Object.freeze({
    warnings: Object.freeze(warnings),
    errors: Object.freeze(errors),
    trust_verdict: trustVerdict,
    instruction_file_warnings: Object.freeze([]),
    ...(findings.uncertain.length > 0 ? { uncertain: Object.freeze(findings.uncertain) } : {}),
  });
}
