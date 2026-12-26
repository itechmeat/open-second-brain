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
 *
 * With `--folder` the operand is a folder, and everything made from its files
 * alone is forgotten in two steps: the preview prints what goes, what stays with
 * the reason, and a hash; the confirmation needs that hash.
 */

import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import {
  deleteBySource,
  openSourceFolder,
  SourceFolderError,
  type FolderPurge,
  type SourceCleanupPlan,
} from "../../../core/sources/source-cleanup.ts";
import { assertExpectedCount } from "../../../core/answers/count-guard.ts";
import { brainVerbContext, parse, openRulePolicy, usageError } from "../helpers.ts";
import { fail, info, ok, okJson } from "../../output.ts";
import { defaultConfigSnapshotGate } from "../../../core/snapshots/snapshot-gate.ts";
import { storeUnreachable } from "../../../core/upkeep/governance/store-unreachable.ts";

export async function cmdBrainForgetSource(argv: string[]): Promise<number> {
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    confirm: { type: "boolean" },
    "include-originals": { type: "boolean" },
    folder: { type: "boolean" },
    "expect-hash": { type: "string" },
    expect: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
  });
  const sourceFile = positional[0];
  if (!sourceFile) {
    return fail(
      "usage: o2b brain forget-source <source> [--confirm] [--include-originals] " +
        "[--expect N] [--strict] [--json]\n" +
        "       o2b brain forget-source <folder> --folder [--confirm --expect-hash <hash>] " +
        "[--include-originals] [--json]",
    );
  }
  const folder = flags["folder"] === true;
  const expectHash = flags["expect-hash"] as string | undefined;
  if (expectHash !== undefined && !folder) {
    return usageError("brain forget-source: --expect-hash belongs to --folder");
  }
  if (folder && (flags["confirm"] === true) !== (expectHash !== undefined)) {
    return usageError(
      "brain forget-source --folder takes --confirm and --expect-hash together: " +
        "give the hash its preview printed",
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
    const policy = await openRulePolicy();
    const run = async (confirmed: boolean): Promise<SourceCleanupPlan> =>
      deleteBySource(
        vault,
        sourceFile,
        // One recovery point for the cleanup and every removal inside it.
        { snapshotGate: defaultConfigSnapshotGate(), storeUnreachable: unreachable },
        {
          confirm: confirmed,
          policy,
          includeOriginals,
          now,
          platformDirsEnv: processDirsEnv(),
          warn: permissionWarningSinkFor(vault),
          ...(folder ? { scope: await openSourceFolder(vault, sourceFile) } : {}),
          ...(expectHash !== undefined ? { expectHash } : {}),
        },
      );
    // Preview first so the count guard asserts the blast radius before any
    // deletion; only then confirm.
    const preview = await run(false);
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
    const plan = confirm ? await run(true) : preview;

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
        ...(plan.unresolvedOriginals !== undefined
          ? { unresolved_originals: [...plan.unresolvedOriginals] }
          : {}),
        archive_entries: [...(plan.archives ?? [])],
        kept_archive_entries: [...(plan.keptArchives ?? [])],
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
        ...(plan.purge !== undefined ? folderFields(plan.purge) : {}),
      });
      // Collected failures are an honest non-zero exit, not a crash: the
      // entries that could be removed were, and the JSON names what stayed.
      return exitCodeOf(plan);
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

    if (plan.purge !== undefined) {
      reportFolder(plan, plan.purge);
      return exitCodeOf(plan);
    }

    if (plan.confirmed) {
      ok(`forget-source: ${plan.source}`);
      ok(`  deleted ${plan.deleted.length} file(s)`);
      for (const p of plan.deleted) ok(`    - ${p}`);
      if (plan.unreachable !== undefined) ok(incompleteLine(plan.unreachable));
      reportFailed(plan);
      if (plan.manifestEntryRemoved) ok("  removed ingest manifest entry");
      if (plan.mentions.length > 0) {
        info(`  ${plan.mentions.length} protected mention(s) NOT deleted (edit by hand):`);
        for (const e of plan.mentions) info(`    - ${e.path} (${e.kind})`);
      }
      if (!plan.includeOriginals && plan.originals.length > 0) {
        info(`  ${plan.originals.length} original(s) preserved (pass --include-originals):`);
        for (const p of plan.originals) info(`    - ${p}`);
      }
      reportKept(plan);
      reportArchives(plan);
      if (plan.auditRecordId) ok(`  audit: ${plan.auditRecordId}`);
      reportRecoveryPoint(plan);
      return exitCodeOf(plan);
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
    reportKept(plan);
    reportArchives(plan);
    info("  re-run with --confirm to delete");
    return 0;
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    // In `--json` mode automation expects a parseable envelope even on a
    // runtime failure; a plain-text `fail()` would break the JSON contract.
    if (flags["json"]) {
      okJson({
        ok: false,
        message,
        ...(err instanceof SourceFolderError ? { code: err.code } : {}),
      });
      return 1;
    }
    return fail(message);
  }
}

/** 1 for a confirmed run that left something it should have removed, or could not see all. */
function exitCodeOf(plan: SourceCleanupPlan): number {
  const incomplete =
    plan.confirmed && (plan.unreachable !== undefined || (plan.purge?.left.length ?? 0) > 0);
  return plan.failed.length > 0 || incomplete ? 1 : 0;
}

/** The failed list reaches the text report too (review M8). */
function reportFailed(plan: SourceCleanupPlan): void {
  for (const f of plan.failed) {
    process.stderr.write(`error: failed to remove ${f.path}: ${f.message}\n`);
  }
}

function reportRecoveryPoint(plan: SourceCleanupPlan): void {
  if (!plan.snapshotRunId) return;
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

/** What the forget of a folder does not do, said with every plan and every result. */
const FOLDER_NOTES: ReadonlyArray<string> = Object.freeze([
  "the words of a removed entry stay in the files of the store until it is compacted",
  "the recovery point holds no record of the brain store",
  "an entry that arrives later from another machine is found by the next preview",
]);

function folderFields(purge: FolderPurge): Record<string, unknown> {
  return {
    folder: true,
    plan_hash: purge.hash,
    counts: { ...purge.counts },
    staying: purge.staying.map(({ path, id, kind, reason }) => ({ path, id, kind, reason })),
    manifest_rows: [...purge.rows],
    kept_manifest_rows: purge.keptRows.map(({ path, reason }) => ({ path, reason })),
    closed_links: [...purge.closed],
    left: [...purge.left],
    notes: [...FOLDER_NOTES],
  };
}

const entries = (count: number): string => (count === 1 ? "1 entry" : `${count} entries`);

/** `2 entries WOULD be removed: 1 signal, 1 summary`, and each of them. */
function reportGoing(plan: SourceCleanupPlan): void {
  const gone = new Set(plan.deleted);
  const going = plan.confirmed ? plan.derived.filter(({ path }) => gone.has(path)) : plan.derived;
  const counts = new Map<string, number>();
  for (const { kind } of going) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const kinds = [...counts].map(([kind, count]) => `${count} ${kind}`).toSorted();
  const verb = plan.confirmed ? "removed" : "WOULD be removed";
  ok(`  ${entries(going.length)} ${verb}${kinds.length > 0 ? `: ${kinds.join(", ")}` : ""}`);
  for (const { path, kind } of going) ok(`    - ${path} (${kind})`);
}

function reportFolderOriginals(plan: SourceCleanupPlan): void {
  const { originals, confirmed, includeOriginals } = plan;
  if (originals.length > 0) {
    if (!includeOriginals) {
      info(`  ${originals.length} original(s) stay (removed only with --include-originals):`);
      for (const path of originals) info(`    - ${path}`);
    } else {
      const gone = new Set(plan.deleted);
      const going = confirmed ? originals.filter((path) => gone.has(path)) : originals;
      ok(`  ${going.length} original(s) ${confirmed ? "removed" : "WOULD be removed"}:`);
      for (const path of going) ok(`    - ${path}`);
    }
  }
  reportKept(plan);
}

/** The preview or the result of the forget of a folder. */
function reportFolder(plan: SourceCleanupPlan, purge: FolderPurge): void {
  ok(`forget-source --folder${plan.confirmed ? "" : " (DRY RUN)"}: ${plan.source}`);
  reportGoing(plan);
  reportFailed(plan);
  if (purge.staying.length > 0) {
    ok(
      `  ${purge.staying.length === 1 ? "1 entry stays" : `${purge.staying.length} entries stay`}:`,
    );
    for (const { path, kind, reason } of purge.staying) ok(`    - ${path} (${kind}): ${reason}`);
  }
  const rows = purge.rows.length - purge.keptRows.length;
  if (rows > 0) {
    ok(
      `  ${rows} row(s) of the ingest manifest ${plan.confirmed ? "removed" : "WOULD be removed"}`,
    );
  }
  for (const { path, reason } of purge.keptRows) ok(`  the manifest keeps ${path}: ${reason}`);
  reportFolderOriginals(plan);
  reportArchives(plan);
  for (const path of purge.closed) {
    ok(`  not read, a link into a closed folder: ${path}`);
  }
  if (plan.unreachable !== undefined) ok(incompleteLine(plan.unreachable));
  if (purge.left.length > 0) {
    process.stderr.write(
      `error: ${entries(purge.left.length)} of the folder still there: ${purge.left.join(", ")}; ` +
        "look at a new preview\n",
    );
  }
  if (plan.auditRecordId) ok(`  audit: ${plan.auditRecordId}`);
  reportRecoveryPoint(plan);
  info("  what a forget does not do:");
  for (const note of FOLDER_NOTES) info(`    - ${note}`);
  if (plan.confirmed) return;
  if (purge.hash === null) {
    ok("  this folder cannot be confirmed until every part can be read");
  } else if (plan.blastRadius === plan.mentions.length && purge.rows.length === 0) {
    ok("  nothing to remove");
  } else {
    const originals = plan.includeOriginals ? "--include-originals " : "";
    ok(`  re-run with ${originals}--confirm --expect-hash ${purge.hash}`);
  }
}

/** Name the originals no cleanup removes, and the names that led to no single file. */
function reportKept(plan: SourceCleanupPlan): void {
  const { keptOriginals: kept = [], unresolvedOriginals: unresolved = [] } = plan;
  if (kept.length > 0) {
    info(`  ${kept.length} original(s) stay, with --include-originals too:`);
    for (const { path, reason } of kept) {
      info(`    - ${reason.includes(path) ? reason : `${path}: ${reason}`}`);
    }
  }
  if (unresolved.length > 0) {
    info(`  ${unresolved.length} source name(s) led to no single file; look for it by hand:`);
    for (const { path, reason } of unresolved) info(`    - ${path}: ${reason}`);
  }
}

/** The archived texts that go with the entries, and those another page keeps. */
function reportArchives(plan: SourceCleanupPlan): void {
  const { archives = [], keptArchives = [], confirmed } = plan;
  if (archives.length > 0) {
    ok(`  ${archives.length} archived text(s) ${confirmed ? "removed" : "WOULD be removed"}:`);
    for (const { path } of archives) ok(`    - ${path}`);
  }
  if (keptArchives.length > 0) {
    ok(`  ${keptArchives.length} archived text(s) stay:`);
    for (const { path, reason } of keptArchives) ok(`    - ${path}: ${reason}`);
  }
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
