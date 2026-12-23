import { defaultConfigSnapshotGate } from "../../../core/snapshots/snapshot-gate.ts";
import { defaultConfigPath } from "../../../core/config.ts";
/**
 * `o2b brain inbox-drain` (Knowledge intake suite, I2, t_b0bba8cb): the
 * classify-and-route pass over staged captures.
 *
 * Dry-run is the default and writes nothing; `--apply` executes the route
 * and archives each processed capture through the seam-1 contract. Every
 * item is reported with its action and reason; unroutable items are named
 * and left in place. A rerun after apply finds no staged captures and is a
 * no-op.
 */

import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../core/runtime/markdown-neutralize-mode.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import {
  drainInbox,
  type DrainItem,
  type DrainReport,
} from "../../../core/sources/capture/inbox-drain.ts";
import { nextCommandField } from "../../../core/answers/next-step.ts";
import { emitNextStep } from "../../advisory-rail.ts";
import {
  brainVerbContext,
  parse,
  resolveBrainAgent,
  intakeReviewOperations,
  openRulePolicy,
  policyGroups,
} from "../helpers.ts";
import { ok, okJson } from "../../output.ts";
import { CAPTURE_DRAIN_OBLIGATIONS } from "../../../core/commitments/obligations.ts";

function itemJson(item: DrainItem): Record<string, unknown> {
  return {
    id: item.id,
    capture_path: item.capturePath,
    classification: item.classification,
    action: item.action,
    reason: item.reason,
    target: item.target,
    routed: item.routed,
  };
}

function reportJson(report: DrainReport): Record<string, unknown> {
  return {
    mode: report.mode,
    routed: report.routed,
    unroutable: report.unroutable,
    archive_failed: report.archiveFailed,
    skipped_corrupt: report.skippedCorrupt,
    items: report.items.map(itemJson),
  };
}

export async function cmdBrainInboxDrain(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    agent: { type: "string" },
    apply: { type: "boolean" },
    json: { type: "boolean" },
  });
  const { config, vault } = brainVerbContext(flags);
  const agent = resolveBrainAgent(flags, config);
  const { openPolicy } = await import("../../../core/brain/policy/index.ts");
  const { createIdeaHubStager } = await (
    await import("../../../core/brain/link-graph/index.ts")
  )
    .openLinkGraph()
    .hubs();
  const { ENTITY_STATUS_SCOPE, vaultPageInStatusScope } = await (
    await import("../../../core/claims/index.ts")
  )
    .openClaims()
    .entityScope();
  const admission = {
    ...(await policyGroups("upkeepSettings")),
    platformDirsEnv: processDirsEnv(),
  };
  const linkGraphPolicy = openPolicy({ vault: null, configPath: "unused" });
  let report;
  try {
    const { loadBrainConfig, resolveLinkGraph, BRAIN_LINK_GRAPH_DEFAULTS, DEFAULT_BRAIN_CONFIG } =
      await linkGraphPolicy.settings();
    const { evaluateIngestAdmission } = await (
      await import("../../../core/upkeep/index.ts")
    )
      .openUpkeep()
      .admission();
    report = drainInbox(vault, defaultConfigSnapshotGate(), {
      policy: { ...(await openRulePolicy()), ...(await intakeReviewOperations()) },
      platformDirsEnv: processDirsEnv(),
      warn: permissionWarningSinkFor(vault, config),
      apply: flags["apply"] === true,
      agent,
      now: new Date(),
      configPath: config,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      stageIdeaHub: createIdeaHubStager(defaultConfigPath(), {
        loadBrainConfig,
        resolveLinkGraph,
        BRAIN_LINK_GRAPH_DEFAULTS,
        DEFAULT_BRAIN_CONFIG,
        ENTITY_STATUS_SCOPE,
        vaultPageInStatusScope,
      }),
      obligations: CAPTURE_DRAIN_OBLIGATIONS,
      admitIngest: (target, configPath, opts) =>
        evaluateIngestAdmission(target, configPath, admission, opts),
    });
  } finally {
    linkGraphPolicy.close();
  }

  const pending = flags["apply"] !== true && report.items.length > 0;

  if (flags["json"] === true) {
    // no-dead-ends, phase 3: the exit was computed on the human path and
    // discarded here.
    okJson({
      ...reportJson(report),
      ...(pending ? nextCommandField("staged-captures-pending") : {}),
    });
    return 0;
  }

  ok(`inbox-drain (${report.mode}): ${report.items.length} capture(s)`);
  for (const item of report.items) {
    const targetLabel = item.target !== null ? ` -> ${item.target}` : "";
    ok(`  [${item.classification}] ${item.action}${targetLabel}: ${item.reason}`);
  }
  ok(
    `  routed ${report.routed}, unroutable ${report.unroutable}, archive-failed ${report.archiveFailed}` +
      (report.skippedCorrupt > 0
        ? `, corrupt hub-store lines dropped ${report.skippedCorrupt}`
        : ""),
  );
  if (pending) {
    // no-dead-ends, task 7: the terminal-state census found this
    // hand-written pointer, which the rail-detection could not see. One
    // mechanism, one line format. The `--json` branch above returned, so
    // this stream is provably a human one.
    emitNextStep("staged-captures-pending", { command: "brain", argv, jsonRequested: false });
  }
  return 0;
}
