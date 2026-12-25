/**
 * `o2b brain forget-source <source>` (C6 / t_edde2198): find and surgically
 * remove everything derived from one EXACT source file.
 *
 * DRY-RUN BY DEFAULT — with no `--confirm` it prints the blast radius and
 * deletes nothing. `--confirm` deletes the single-purpose derived entries
 * and the ingest index artifacts (summary page + content-manifest entry);
 * shared-derivation pages and aggregate surfaces (logs, reports, MOCs) are
 * reported, never deleted. `--include-originals` additionally removes the
 * original source file(s) outside `Brain/`. Every confirmed cleanup writes
 * an auditable `source_invalidation` continuity record; a confirmed run
 * that could not remove an entry names it in both outputs and exits 1.
 */

import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import { deleteBySource, type SourceCleanupPlan } from "../../../core/sources/source-cleanup.ts";
import { CountGuardError, assertExpectedCount } from "../../../core/answers/count-guard.ts";
import { brainVerbContext, parse, openRulePolicy } from "../helpers.ts";
import { fail, info, ok, okJson } from "../../output.ts";
import { defaultConfigSnapshotGate } from "../../../core/snapshots/snapshot-gate.ts";
import { storeUnreachable } from "../../../core/upkeep/governance/store-unreachable.ts";

export async function cmdBrainForgetSource(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    confirm: { type: "boolean" },
    "include-originals": { type: "boolean" },
    expect: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
  });
  const sourceFile = positional[0];
  if (!sourceFile) {
    return fail(
      "usage: o2b brain forget-source <source> [--confirm] [--include-originals] " +
        "[--expect N] [--strict] [--json]",
    );
  }

  const expectRaw = flags["expect"] as string | undefined;
  let expect: number | null = null;
  if (expectRaw !== undefined) {
    const n = Number(expectRaw);
    if (!Number.isInteger(n) || n < 0) {
      return fail("--expect must be a non-negative integer");
    }
    expect = n;
  }
  const strict = flags["strict"] === true;
  const confirm = flags["confirm"] === true;
  const includeOriginals = flags["include-originals"] === true;

  try {
    const { vault } = brainVerbContext(flags);
    const { openRules } = await import("../../../core/rules/index.ts");
    const records = await openRules().groups("pages");
    const unreachable = (target: string): string[] => storeUnreachable(target, records);
    const now = new Date();
    // Preview first so the count guard asserts the blast radius before any
    // deletion; only then confirm.
    const preview = deleteBySource(
      vault,
      sourceFile,
      {
        snapshotGate: defaultConfigSnapshotGate(),
        storeUnreachable: unreachable,
      },
      {
        confirm: false,
        policy: await openRulePolicy(),
        includeOriginals,
        now,
        platformDirsEnv: processDirsEnv(),
        warn: permissionWarningSinkFor(vault),
      },
    );
    assertExpectedCount({
      matched: preview.blastRadius,
      expect,
      strict,
      willMutate: confirm,
      matchList: [
        ...preview.derived.map((e) => e.match ?? e.path),
        ...preview.mentions.map((e) => e.match ?? e.path),
        ...preview.originals,
      ],
    });
    const plan = confirm
      ? deleteBySource(
          vault,
          sourceFile,
          // One recovery point for the cleanup and every removal inside it.
          { snapshotGate: defaultConfigSnapshotGate(), storeUnreachable: unreachable },
          {
            confirm: true,
            policy: await openRulePolicy(),
            includeOriginals,
            now,
            platformDirsEnv: processDirsEnv(),
            warn: permissionWarningSinkFor(vault),
          },
        )
      : preview;

    if (flags["json"]) {
      okJson({
        source: plan.source,
        confirmed: plan.confirmed,
        include_originals: plan.includeOriginals,
        blast_radius: plan.blastRadius,
        matched: plan.blastRadius,
        changed: plan.deleted.length,
        derived: plan.derived.map((e) => ({
          path: e.path,
          kind: e.kind,
          match: e.match,
          is_index_artifact: e.isIndexArtifact,
        })),
        mentions: plan.mentions.map((e) => ({ path: e.path, kind: e.kind, match: e.match })),
        originals: [...plan.originals],
        ...(plan.keptOriginals !== undefined ? { kept_originals: [...plan.keptOriginals] } : {}),
        deleted: [...plan.deleted],
        // The per-entry removal failures ride the JSON (review M8): a
        // confirmed removal that could not delete a file must never read
        // as a clean run with a smaller count.
        failed: plan.failed.map((f) => ({ path: f.path, message: f.message })),
        // What of the brain store the trace could not read: a run that
        // carries it is not a complete forget, and exits non-zero.
        // `complete: false` rides beside it, as on `brain_delete_by_source`.
        ...(plan.unreachable !== undefined
          ? { unreachable: [...plan.unreachable], complete: false }
          : {}),
        manifest_entry_removed: plan.manifestEntryRemoved,
        audit_record_id: plan.auditRecordId,
        snapshot_run_id: plan.snapshotRunId,
        snapshot_path: plan.snapshotPath,
        recoverability: plan.recoverability,
      });
      // Collected failures are an honest non-zero exit, not a crash: the
      // entries that could be removed were, and the JSON names what stayed.
      return plan.failed.length > 0 || (plan.confirmed && plan.unreachable !== undefined) ? 1 : 0;
    }

    // A part of the brain store the trace could not read may hold more of
    // what derives from the source: said on both runs, and a confirmed run
    // with it is not complete (non-zero exit).
    for (const rel of plan.unreachable ?? []) {
      process.stderr.write(
        `${plan.confirmed ? "error" : "warning"}: could not read ${rel}; ` +
          "records there were not traced, so this forget is not complete\n",
      );
    }

    if (plan.confirmed) {
      ok(`forget-source: ${plan.source}`);
      ok(`  deleted ${plan.deleted.length} file(s)`);
      for (const p of plan.deleted) ok(`    - ${p}`);
      if (plan.unreachable !== undefined) ok(incompleteLine(plan.unreachable));
      // The failed list reaches the text report too (review M8), with the
      // same exit rule the JSON path answers: failures are a non-zero exit.
      for (const f of plan.failed) {
        process.stderr.write(`error: failed to remove ${f.path}: ${f.message}\n`);
      }
      if (plan.manifestEntryRemoved) ok("  removed ingest manifest entry");
      if (plan.mentions.length > 0) {
        info(`  ${plan.mentions.length} protected mention(s) NOT deleted (edit by hand):`);
        for (const e of plan.mentions) info(`    - ${e.path} (${e.kind})`);
      }
      if (!plan.includeOriginals && plan.originals.length > 0) {
        info(`  ${plan.originals.length} original(s) preserved (pass --include-originals):`);
        for (const p of plan.originals) info(`    - ${p}`);
      }
      reportKept(plan.keptOriginals);
      if (plan.auditRecordId) ok(`  audit: ${plan.auditRecordId}`);
      if (plan.snapshotRunId) {
        ok(`  recovery point: snapshot ${plan.snapshotRunId}`);
        if (plan.snapshotPath) info(`    ${plan.snapshotPath}`);
        // Printed whenever the archive does not cover the whole
        // deletion, which is exactly the `--include-originals` case: the
        // line above used to be the operator's last word on the subject.
        if (plan.recoverability.blockers.length > 0) {
          info(
            `    coverage: ${plan.recoverability.state} ` +
              `(not covered: ${plan.recoverability.blockers.join(", ")})`,
          );
        }
      }
      return plan.failed.length > 0 || plan.unreachable !== undefined ? 1 : 0;
    }

    // Dry-run report.
    ok(`forget-source (DRY RUN): ${plan.source}`);
    ok(`  blast radius: ${plan.blastRadius} referenced file(s) + originals`);
    ok(`  ${plan.derived.length} derived entr(y/ies) WOULD be deleted:`);
    for (const e of plan.derived) {
      ok(`    - ${e.path} (${e.kind}${e.isIndexArtifact ? ", index artifact" : ""})`);
    }
    if (plan.unreachable !== undefined) ok(incompleteLine(plan.unreachable));
    if (plan.mentions.length > 0) {
      info(`  ${plan.mentions.length} protected mention(s) reported, NOT deleted:`);
      for (const e of plan.mentions) info(`    - ${e.path} (${e.kind})`);
    }
    if (plan.originals.length > 0) {
      info(`  ${plan.originals.length} original(s) (removed only with --include-originals):`);
      for (const p of plan.originals) info(`    - ${p}`);
    }
    reportKept(plan.keptOriginals);
    info("  re-run with --confirm to delete");
    return 0;
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    // In `--json` mode automation expects a parseable envelope even on a
    // runtime failure; a plain-text `fail()` would break the JSON contract.
    if (flags["json"]) {
      okJson({ ok: false, message });
      return 1;
    }
    return fail(message);
  }
}

/** Name the originals no cleanup removes, with the reason of each. */
function reportKept(kept: SourceCleanupPlan["keptOriginals"]): void {
  if (kept === undefined) return;
  info(`  ${kept.length} original(s) stay, with --include-originals too:`);
  for (const original of kept) info(`    - ${original.reason}`);
}

/**
 * The report's own line for a trace that could not read part of the
 * brain store, so the counts above it never read as the final answer
 * (the per-part lines go to stderr).
 */
function incompleteLine(unreachable: ReadonlyArray<string>): string {
  return (
    `  incomplete: ${unreachable.length} part(s) of the brain store could not be read ` +
    `(${unreachable.join(", ")}); more may derive from this source`
  );
}
