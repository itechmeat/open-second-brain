/**
 * `o2b brain apply-markers` - `@o2b set` marker write-back verb
 * (today-operator-surface, t_d7be2a0c).
 *
 * Default is report mode (no writes): it lists every pending `set` marker
 * with its resolved target and validation verdict. `--apply` performs the
 * mutations; that path requires the `marker_writeback` guardrail, and the
 * engine's typed refusal (with the flag name) surfaces here as a clear
 * operator-facing error with a non-zero exit.
 *
 * The file list is composed with the shared note walker - explicit
 * repeatable `--path` narrows the roots, mirroring `scan-inline`; absent
 * paths fall back to `notes.read_paths`. The engine then does discovery,
 * fail-closed target resolution, guarded apply, auditing, and marker
 * consumption over that list. Clock resolved at the CLI boundary.
 */

import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import { absoluteVaultRoot } from "../../../core/runtime/connection-context.ts";
import type { MarkerWritebackEntry } from "../../../core/brain/notes/index.ts";
import {
  brainVerbContext,
  openRulePolicy,
  parse,
  policyGroups,
  resolveBrainAgent,
  vaultMapOperations,
  noteAttributeOperations,
} from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";

/** 1 MiB read cap, matching `scanInline`'s size limit for note walks. */
const MAX_FILE_SIZE_BYTES = 1024 * 1024;

function entryJson(entry: MarkerWritebackEntry): Record<string, unknown> {
  return {
    status: entry.status,
    source_path: entry.sourcePath,
    source_line: entry.sourceLine,
    target: entry.rawTarget,
    field: entry.field,
    value: entry.value,
    resolved_path: entry.resolvedPath,
    prior_value: entry.priorValue,
    error: entry.error,
    error_code: entry.errorCode,
    candidates: entry.candidates,
  };
}

function renderEntryLine(entry: MarkerWritebackEntry): string {
  const base =
    `- ${entry.status}  ${entry.sourcePath}:${entry.sourceLine}  ` +
    `note=${entry.rawTarget} field=${entry.field} value=${entry.value}`;
  if (
    entry.status === "invalid-target" ||
    entry.status === "invalid-field" ||
    entry.status === "refused" ||
    entry.status === "applied-unconsumed"
  ) {
    const code = entry.errorCode !== null ? ` [${entry.errorCode}]` : "";
    const candidates =
      entry.candidates.length > 0 ? ` candidates: ${entry.candidates.toSorted().join(", ")}` : "";
    return `${base}${code} - ${entry.error ?? "invalid"}${candidates}`;
  }
  return base;
}

export async function cmdBrainApplyMarkers(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    agent: { type: "string" },
    apply: { type: "boolean" },
    json: { type: "boolean" },
    path: { type: "string-array" },
  });
  const { config, vault } = brainVerbContext(flags);
  const agent = resolveBrainAgent(flags, config);
  const apply = flags["apply"] === true;
  const asJson = flags["json"] === true;
  const policy = {
    ...(await openRulePolicy()),
    ...(await policyGroups("scope", "binding")),
    ...(await vaultMapOperations()),
    ...(await noteAttributeOperations()),
  };

  const {
    MarkerWritebackGuardrailError,
    applyMarkerWritebacks,
    buildNoteWalkRules,
    resolveNoteRoots,
    walkMarkdownFiles,
  } = await (
    await import("../../../core/brain/notes/index.ts")
  )
    .openNotes()
    .groups("markerWriteback", "walk");
  let report;
  try {
    // Compose the file list with the shared walker. Explicit --path values
    // narrow the roots; when absent the roots come from notes.read_paths.
    // Discovery lives inside the boundary so a resolveNoteRoots / rule-load
    // / walk failure exits through the same operational-error path as an
    // engine failure, instead of escaping the verb's clean handling.
    const explicitPaths = (flags["path"] as string[] | undefined) ?? [];
    const roots = resolveNoteRoots(vault, config, processDirsEnv(), policy, explicitPaths);
    const rules = buildNoteWalkRules(vault, config, policy);
    const files: string[] = [];
    for (const file of walkMarkdownFiles(vault, roots, rules, policy, {
      maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
    })) {
      files.push(file.relPath);
    }
    // The attribute write takes an absolute vault root (the claims door).
    report = await applyMarkerWritebacks(absoluteVaultRoot(vault), {
      policy,
      configPath: config,
      files,
      apply,
      agent,
      now: new Date(),
      platformDirsEnv: processDirsEnv(),
    });
  } catch (err) {
    // Operational/runtime failure. Under --json emit the repo's { ok: false }
    // failure envelope (matching sibling verbs such as attr / tiers) while
    // keeping exit code 1; plain stderr otherwise.
    const message =
      err instanceof MarkerWritebackGuardrailError
        ? `apply-markers refused (guardrail ${err.flag} is off): ${err.message}`
        : `apply-markers failed: ${(err as Error).message ?? err}`;
    if (asJson) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }

  if (asJson) {
    okJson({
      apply: report.apply,
      guardrail_enabled: report.guardrailEnabled,
      applied: report.appliedCount,
      pending: report.pendingCount,
      failed: report.failedCount,
      unconsumed: report.unconsumedCount,
      entries: report.entries.map(entryJson),
    });
    return report.unconsumedCount > 0 ? 1 : 0;
  }

  ok(
    `applied: ${report.appliedCount}  pending: ${report.pendingCount}  ` +
      `failed: ${report.failedCount}  unconsumed: ${report.unconsumedCount}`,
  );
  for (const entry of report.entries) ok(renderEntryLine(entry));
  // A mutated-but-unconsumed marker is an operator-visible hazard (a retry
  // would re-apply): surface it as a non-zero exit.
  return report.unconsumedCount > 0 ? 1 : 0;
}
