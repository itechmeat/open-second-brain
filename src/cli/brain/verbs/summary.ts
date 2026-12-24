/**
 * `o2b brain summary` - operator dashboard (v0.10.16). Aggregates
 * doctor, dream (dry-run), verification delta, instruction-file
 * ceiling, and ranked maintenance actions into one output.
 *
 * Defaults to markdown so an operator can paste the report into
 * their notes; `--json` returns the structured envelope for tooling.
 */

import { openDream } from "../../../core/dream/index.ts";
import { MissingOperationError } from "../../../core/paths/index.ts";
import { searchConfigOperations } from "../../helpers.ts";
import { defaultConfigPath, machinePlace } from "../../../core/config.ts";
import {
  buildOperatorSummary,
  renderOperatorSummaryMarkdown,
} from "../../../core/rules/trust/operator-summary.ts";
import {
  brainVerbContext,
  parse,
  openRulePolicy,
  doctorReadOperations,
  mergedLinkOperations,
} from "../helpers.ts";
import { fail, okJson } from "../../output.ts";
import { loadDiagnosticHost } from "../../../core/serving/index.ts";

export async function cmdBrainSummary(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
    "skip-dream": { type: "boolean" },
    "top-actions": { type: "string" },
  });
  const { vault } = brainVerbContext(flags);

  let topActionsN: number | undefined;
  const topRaw = flags["top-actions"] as string | undefined;
  if (topRaw !== undefined) {
    const n = Number(topRaw);
    if (!Number.isInteger(n) || n < 0) {
      return fail(`brain summary: --top-actions must be a non-negative integer; got ${topRaw}`);
    }
    topActionsN = n;
  }

  const policy = await doctorReadOperations();
  const { loadMarkdownNeutralizeMode, loadPermissionWarnings, processDirsEnv, restrictToOwner } =
    await import("../../../core/runtime/index.ts");
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  let dreamSummary;
  let dreamError: string | undefined;
  if (!flags["skip-dream"]) {
    const { dream, loadDreamOperations } = await openDream().groups("operations", "pass");
    const operations = await loadDreamOperations();
    try {
      dreamSummary = dream(vault, {
        operations,
        place: machinePlace(defaultConfigPath()),
        policy: { ...policy, ...(await openRulePolicy()) },
        platformDirsEnv: processDirsEnv(),
        warn: permissionWarningSinkFor(vault),
        dryRun: true,
      });
    } catch (err) {
      // A caller that lacks an operation is a defect, not a failed pass.
      if (err instanceof MissingOperationError) throw err;
      // Surface the failure rather than silently producing a partial
      // dashboard. stderr keeps the human-readable text channel
      // separate from the structured payload; the `dream_error`
      // field on the JSON output lets automation react.
      dreamError = (err as Error).message ?? String(err);
      process.stderr.write(`warning: dry-run dream failed: ${dreamError}\n`);
    }
  }

  const searchOperations = await searchConfigOperations(defaultConfigPath());
  const diagnosticHost = await loadDiagnosticHost();
  const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();
  const { storePagesIn } = await (await import("../../../core/rules/index.ts")).openRules().pages();
  const { attestationIndexStampReader } = await (
    await import("../../../core/search/index.ts")
  )
    .openSearch()
    .stamp();
  const { operatorSummaryMaintenance } = await (
    await import("../../../core/upkeep/index.ts")
  )
    .openUpkeep()
    .actions();
  const { runDoctor } = await (
    await import("../../../core/brain/doctor/index.ts")
  )
    .openDoctor()
    .pass();
  const summary = buildOperatorSummary(vault, {
    storePagesIn,
    maintenance: operatorSummaryMaintenance(await mergedLinkOperations()),
    doctorPass: (target, options) =>
      runDoctor(
        target,
        {
          configPath: defaultConfigPath(),
          policy,
          env: process.env,
          ...options,
          issuesOnly: true,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStampReader(processDirsEnv()),
          host: diagnosticHost,
          searchOperations,
        },
        defaultConfigPath(),
      ),
    ...(dreamSummary ? { dreamSummary } : {}),
    ...(topActionsN !== undefined ? { topActionsN } : {}),
  });

  if (flags["json"]) {
    okJson({
      trust_verdict: summary.trust_verdict,
      digest_summary: summary.digest_summary,
      doctor_summary: {
        warning_count: summary.doctor_summary.warning_count,
        error_count: summary.doctor_summary.error_count,
      },
      dream_summary: summary.dream_summary,
      verification_delta: {
        summary: summary.verification_delta.summary,
        entries: summary.verification_delta.entries,
      },
      top_actions: summary.top_actions,
      instruction_file_warnings: summary.instruction_file_warnings,
      ...(dreamError !== undefined ? { dream_error: dreamError } : {}),
    });
    return 0;
  }

  process.stdout.write(renderOperatorSummaryMarkdown(summary));
  if (dreamError !== undefined) {
    process.stdout.write(`\nDream error: ${dreamError}\n`);
  }
  return 0;
}
