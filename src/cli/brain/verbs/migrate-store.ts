/**
 * `o2b brain migrate-store [--dry-run | --resume] [--json]` - move this
 * vault's legacy brain into the brain store (tasks 2.2 and 2.3, design
 * D11).
 *
 *  - `--dry-run` prints the plan (the `plan` group of the migration) and
 *    writes nothing anywhere.
 *  - With no flag it runs the migration on this machine
 *    (the `run` group); `--resume` continues one that
 *    was interrupted.
 *  - `--remove-legacy [--force]` moves the legacy tree out of the vault
 *    once the cohort allows, and `--rollback` takes this machine back to
 *    the legacy layout (`migrate-store-forms.ts`).
 *  - `--force-release-gate` releases a migration gate a run that is gone
 *    left on this machine, unless its holder is provably still running.
 *  - `--auto <token>` is the automatic worker `ensureVaultCurrent` starts
 *    (change auto-store-migration): it runs on the lock claim it was
 *    handed and records its outcome instead of printing it. A manual run
 *    refuses while that worker holds the vault.
 *
 * Each form loads its group and the operations it hands over before its
 * operation begins, so a run meets no file for the first time.
 *
 * Exit codes: 0 when the plan maps every entry or the migration finished,
 * 1 when the plan lists unmapped entries, the migration refused to start,
 * failed or found a verification gap, 2 for a usage error.
 */

import {
  VIEW_PASS_HOST,
  viewRenderBoard,
  viewRenderPulse,
} from "../../../core/maintenance/pulse-operations.ts";
import type { SearchGroupsOf } from "../../../core/search/index.ts";
import { PERMISSIONS_DOCUMENT_REL } from "../../../core/brain/policy/permissions/document.ts";
import {
  openStoreMigration,
  type MigrateStoreOutcome,
  type MigrationDryRun,
  type MigrationResult,
  type StoreMigrationGroupsOf,
  type SurfaceReport,
  type SyncCopyReport,
} from "../../../core/store-migration/index.ts";
import { BRAIN_ROOT_REL } from "../../../core/fs/index.ts";
import { OWNER_STATEMENT_FLAG } from "../../../core/store/constants.ts";
import { PENDING_BLOB_QUARANTINE_AGE_TEXT } from "../../../core/store/shard-quarantine.ts";
import { openRules } from "../../../core/rules/index.ts";
import { openTopics } from "../../../core/topics/index.ts";
import { openView } from "../../../core/view/index.ts";
import {
  removalOperations,
  storeMigrationHost,
  storeMigrationSite,
} from "../../store-migration-host.ts";
import { viewSteps } from "../../helpers.ts";
import { brainVerbContext, parse, usageError } from "../helpers.ts";
import { failWith, writeJson } from "../../output.ts";
import {
  cohortLines,
  runForceReleaseGate,
  runRemoveLegacy,
  runRollback,
} from "./migrate-store-forms.ts";

/** The usage error of two forms given together. */
export const MIGRATE_STORE_ONE_FORM =
  "pick one of --dry-run, --resume, --rollback, --remove-legacy and --force-release-gate";

export async function cmdBrainMigrateStore(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    "dry-run": { type: "boolean" },
    resume: { type: "boolean" },
    rollback: { type: "boolean" },
    "remove-legacy": { type: "boolean" },
    "force-release-gate": { type: "boolean" },
    force: { type: "boolean" },
    wait: { type: "string" },
    json: { type: "boolean" },
    // The detached worker `ensureVaultCurrent` starts, with the lock claim
    // it was handed. Not an operator flag: the worker's outcome is
    // recorded, never printed (its streams are ignored).
    auto: { type: "string" },
    // The detached worker that moves the legacy tree out of the vault on
    // its own (`auto-removal.ts`). Not an operator flag either.
    "auto-remove-legacy": { type: "boolean" },
  });
  const forms = ["dry-run", "resume", "rollback", "remove-legacy", "force-release-gate"].filter(
    (f) => flags[f] === true,
  );
  if (forms.length > 1) return usageError(MIGRATE_STORE_ONE_FORM);
  const autoToken = flags["auto"] as string | undefined;
  const autoRemove = flags["auto-remove-legacy"] === true;
  if (autoRemove && (forms.length > 0 || flags["wait"] !== undefined || autoToken !== undefined)) {
    return usageError(
      "--auto-remove-legacy is the automatic removal's entry point and takes no other form",
    );
  }
  if (autoToken !== undefined && (forms.length > 0 || flags["wait"] !== undefined)) {
    return usageError("--auto is the automatic worker's entry point and takes no other form");
  }
  if (flags["force"] === true && flags["remove-legacy"] !== true) {
    return usageError("--force goes with --remove-legacy");
  }
  const waitRaw = flags["wait"] as string | undefined;
  if (waitRaw !== undefined && !/^\d+$/.test(waitRaw)) {
    return usageError("--wait takes a whole number of seconds");
  }
  if (waitRaw !== undefined && forms.some((f) => f !== "resume")) {
    return usageError("--wait goes with the migration itself (no flag, or --resume)");
  }
  // The gate is this machine's, not a vault's: no vault is needed.
  if (flags["force-release-gate"] === true) return runForceReleaseGate(flags["json"] === true);
  const { vault, config } = brainVerbContext(flags, { vault: "files" });
  const json = flags["json"] === true;
  if (flags["rollback"] === true) return runRollback(vault, config, json);
  if (flags["remove-legacy"] === true) {
    return runRemoveLegacy(vault, config, flags["force"] === true, json);
  }
  if (autoRemove) {
    // The automatic removal worker: never throws, records its own outcome
    // and prints nothing; its stderr is its device-local log.
    afterSwitch(vault, config, await loadAfterSwitch(config), workerLogLine);
    return 0;
  }
  if (autoToken !== undefined) {
    // The automatic worker: never throws, records its own outcome, and
    // prints nothing (its streams are ignored). One exit for every way it
    // can end. Its stderr is the device-local worker log: kept to its tail
    // within this run.
    const { AUTO_MIGRATION_OUTCOME, autoMigrationWorkerLogPath, boundStderrToLog, ...worker } =
      await openStoreMigration().worker();
    boundStderrToLog(process.stderr, autoMigrationWorkerLogPath(vault, storeMigrationSite(config)));
    // The log says what the worker did, not only how it crashed: its start,
    // each step with its time, and its outcome.
    const began = performance.now();
    workerLogLine(
      `the automatic store migration worker (process ${process.pid}) starts for ${vault}`,
    );
    const [host, after] = await Promise.all([storeMigrationHost(), loadAfterSwitch(config)]);
    const outcome = worker.runAutoStoreMigration(vault, {
      host,
      lockToken: autoToken,
      at: storeMigrationSite(config),
      progress: workerLogLine,
    });
    workerLogLine(describeAutoWorkerOutcome(outcome, performance.now() - began));
    // The machine switched in this run: the legacy tree leaves the vault at
    // once when every device of the cohort has switched (a brain used by
    // this machine alone), and the human view is rendered, so one update
    // ends with readable pages and no machine files in the vault.
    if (outcome.outcome === AUTO_MIGRATION_OUTCOME.applied)
      afterSwitch(vault, config, after, workerLogLine);
    return 0;
  }
  if (flags["dry-run"] !== true) {
    // A manual run while the automatic worker holds the vault: say so
    // and exit, before a second migration starts. The dry run stays
    // available: it reads and writes nothing anywhere.
    const run = await openStoreMigration().run();
    const running = run.readAutoMigrationRunning(vault, storeMigrationSite(config), new Date(), {
      judge: run.AUTO_MIGRATION_LOCK_JUDGE.exact,
    });
    if (running !== null) {
      process.stderr.write(
        `error: the automatic store migration is running on this machine ` +
          `(${run.describeAutoMigrationRunning(running)}); wait for it to finish, or read what it ` +
          "reports with `o2b doctor` or the store block of `o2b status --json`\n",
      );
      return 1;
    }
    const waitMs = waitRaw === undefined ? 0 : Number(waitRaw) * 1000;
    return migrate(run, vault, config, flags["resume"] === true, waitMs, json);
  }

  let plan: MigrationDryRun;
  try {
    const { planMigrationDryRun } = await openStoreMigration().plan();
    const search = await (
      await import("../../../core/search/index.ts")
    )
      .openSearch()
      .migrationReads();
    plan = planMigrationDryRun(vault, {
      preferenceText: await openRules().preferenceText(),
      search,
    });
  } catch (exc) {
    return failWith("plan the brain store migration", exc);
  }

  if (json) writeJson(plan);
  else {
    try {
      const { describeIndexEstimate } = await (
        await import("../../../core/search/index.ts")
      )
        .openSearch()
        .render();
      process.stdout.write(renderDryRun(plan, { describeIndexEstimate }));
    } catch (exc) {
      return failWith("render the brain store migration plan", exc);
    }
  }
  return plan.ok ? 0 : 1;
}

async function migrate(
  { migrateStore, MigrationRefusedError, clearAutoMigrationState }: StoreMigrationGroupsOf<"run">,
  vault: string,
  configPath: string,
  resume: boolean,
  waitMs: number,
  json: boolean,
): Promise<number> {
  let outcome: MigrateStoreOutcome;
  try {
    outcome = migrateStore(vault, {
      host: await storeMigrationHost(),
      resume,
      at: storeMigrationSite(configPath),
      waitMs,
    });
  } catch (exc) {
    if (exc instanceof MigrationRefusedError) {
      process.stderr.write(`error: ${exc.message}\n`);
      return 1;
    }
    return failWith("migrate the brain into the store", exc);
  }
  if (outcome.ok) {
    // A switch made by hand ends whatever the automatic migration had
    // recorded (a failure, a waiting state, an attempt that did not
    // report): none of it applies any more.
    try {
      clearAutoMigrationState(vault, storeMigrationSite(configPath));
    } catch {
      // the next start clears it
    }
  }
  if (json) writeJson(outcome);
  else process.stdout.write(renderOutcome(outcome));
  return outcome.ok ? 0 : 1;
}

/** Any outcome as text. */
export function renderOutcome(outcome: MigrateStoreOutcome): string {
  if (outcome.mode === "migration") return renderMigration(outcome);
  if (outcome.mode === "waiting") {
    const { wait } = outcome;
    const written =
      outcome.began === true
        ? "no memory was imported, only this machine's connection or the settings of the vault"
        : "nothing was written";
    if (wait.files !== undefined) {
      return [
        `Device ${outcome.device} waits and still works from its files; what it could import is in the store.`,
        outcome.reason,
        ...wait.files.map((path) => `  ${path}`),
        outcome.advice,
        "",
      ].join("\n");
    }
    if (wait.missing.length === 0) {
      return `Device ${outcome.device} waits; ${written}.\n${outcome.reason}\n${outcome.advice}\n`;
    }
    const lines = [
      `Device ${outcome.device} waits for the brain store files of the first migration ` +
        `(${wait.firstMachines.join(", ")}); ${written}.`,
      `missing or short shards (${wait.missing.length}):`,
      ...wait.missing.map((m) => `  ${m}`),
    ];
    if (wait.skipped.length > 0) {
      lines.push(`partitions this machine does not hold, skipped: ${wait.skipped.join(", ")}`);
    }
    lines.push(outcome.advice, "`--wait <seconds>` keeps looking for them.");
    return lines.join("\n") + "\n";
  }
  const lines = [
    outcome.connected === true
      ? `Device ${outcome.device} now uses the brain store; the vault had nothing in ${BRAIN_ROOT_REL}/ to migrate.`
      : `Device ${outcome.device} already switched to the brain store; imported late legacy writes.`,
    `imported: ${outcome.imported} item(s) in ${outcome.passes} pass(es)`,
    `devices still on the legacy layout: ${
      outcome.pending_evidence
        .map((d) => `${d.device} (last evidence ${d.last_evidence?.slice(0, 10) ?? "none"})`)
        .join(", ") || "none"
    }`,
    ...cohortLines(outcome),
    ...renderOlder(outcome.older_than_store),
    ...renderKeptPrivate(outcome.kept_private),
    ...renderWaiting(outcome),
  ];
  if (outcome.settings !== null) {
    lines.push(
      `vault settings: ${outcome.settings.written.length} recorded, ` +
        `${outcome.settings.unchanged.length} already held by the store`,
    );
    const config = outcome.device_config;
    if (config !== null && config.written.length > 0) {
      lines.push(`device settings written to ${config.path}:`);
      for (const line of config.written) lines.push(`  ${line}`);
    }
  }
  if (outcome.held_back > 0) {
    lines.push(
      `${outcome.held_back} item(s) belong to a store partition this machine does not hold; ` +
        "run the command again once that partition is here",
    );
  }
  if (outcome.unseen_shards.length > 0) {
    lines.push(
      `${outcome.unseen_shards.length} store shard(s) cannot be read in full ` +
        `(${outcome.unseen_shards.slice(0, 5).join(", ")}); a record of this vault may be in ` +
        "one, so the vault is not bound. Let sync finish or fix their permissions, then run " +
        "the command again",
    );
  }
  if (outcome.permissions_conflict) {
    lines.push(
      `${PERMISSIONS_DOCUMENT_REL} of this vault holds deny rules the stored permissions document ` +
        "does not; the stored document stays and the vault is not bound. Reconcile them " +
        `(o2b brain permissions show, o2b brain settings set permissions.document <yaml> ${OWNER_STATEMENT_FLAG}) and run ` +
        "the command again",
    );
  }
  if (outcome.settings !== null) {
    lines.push(
      outcome.bound
        ? "this vault is now the vault bound to the brain store"
        : "this vault is not bound to the brain store yet",
    );
  }
  return lines.join("\n") + "\n";
}

/**
 * The conflict-copy section of a dry run or a migration report: per
 * surface, what its sync conflict copies became, then every copy kept and
 * not imported, then the ignored sync temp files.
 */
export function renderSyncCopies(report: SyncCopyReport, archive: string | null): string[] {
  const inFolders = report.in_folders ?? [];
  const files = report.surfaces.reduce((sum, s) => sum + s.copies, 0) + inFolders.length;
  const out = [
    `Sync conflict copies: ${files} file(s); sync temp files ignored: ${report.temps_ignored}`,
  ];
  const goes: Record<string, string> = {
    "device-local": "moved into device-local state with its folder",
    backup: "kept in the backup with its folder",
    "vault-files": "moved with its folder into the vault's own files (the skills/ folder)",
    dropped: "dropped with its folder",
  };
  for (const c of inFolders) {
    out.push(`  ${c.surface}: ${c.path} is in a folder taken whole, not imported: ${goes[c.goes]}`);
  }
  for (const s of report.surfaces) {
    out.push(
      `  ${s.surface}: ${s.copies} copy file(s): ${s.imported} item(s) imported as records, ` +
        `${s.identical} identical (add nothing), ${s.kept} kept in the backup and not imported, ` +
        `${s.dropped} dropped with their original`,
    );
  }
  if (report.kept.length > 0) {
    out.push(
      archive === null
        ? "  kept in the backup, not imported (versions you may want to look at):"
        : `  kept in ${archive}, not imported (versions you may want to look at):`,
    );
    for (const k of report.kept)
      out.push(`    ${k.path} (a version of ${k.original}): ${k.reason}`);
  }
  for (const gone of report.kept_gone ?? []) {
    out.push(`  gone before the backup could keep it (removed by sync): ${gone}`);
  }
  for (const temp of report.temps) out.push(`  ignored temp file: ${temp}`);
  return out;
}

/** The files an import put below what the store holds, or nothing. */
function renderOlder(older: ReadonlyArray<string> = []): string[] {
  if (older.length === 0) return [];
  return [
    `${older.length} file(s) are older than what the store holds of the page, the rule or the ` +
      "pinned context. What the store holds stays, and the text of the file is kept in the store " +
      "as an earlier version. Saving such a file again does not make its text the current one; " +
      "write the text into the page instead:",
    ...older.map((path) => `  ${path}`),
  ];
}

/** The open files an import took in as private, or nothing. */
function renderKeptPrivate(files: ReadonlyArray<string> = []): string[] {
  if (files.length === 0) return [];
  return [
    `${files.length} file(s) have no mark that makes them private, and their page is private in ` +
      "the store. The text of the file is the current one and the page stays private:",
    ...files.map((path) => `  ${path}`),
  ];
}

/** The files an import left for a later one, and how to go on without the text they wait for. */
function renderWaiting({
  waiting_for_store: waiting = [],
  missing_texts: missing = [],
}: Extract<MigrateStoreOutcome, { mode: "transition" }>): string[] {
  if (waiting.length === 0) return [];
  return [
    `${waiting.length} file(s) wait: the store has a record that has not arrived in full, and it ` +
      "may be a later one of the same page. Let sync finish, then run the command again:",
    ...waiting.map((path) => `  ${path}`),
    ...(missing.length > 0
      ? [
          `Where a text is lost for good, give its record up on this machine once it is ${PENDING_BLOB_QUARANTINE_AGE_TEXT} ` +
            "old, and run the command again:",
          ...missing.map(
            ({ shard, offset }) => `  o2b store shard quarantine ${shard} --offset ${offset}`,
          ),
        ]
      : []),
  ];
}

/** The migration result as text. */
export function renderMigration(result: MigrationResult): string {
  const out = [
    result.ok
      ? `Brain store migration done on device ${result.device} (run ${result.run_id}).`
      : `Brain store migration did not finish on device ${result.device} (run ${result.run_id}).`,
    `store: ${result.store_root}`,
    `role: ${result.role === "first" ? "first machine" : "later machine"}`,
    `imported: ${result.imported} item(s) in ${result.passes} pass(es)`,
    `device-local state copied: ${result.device_local.length} file(s)`,
    `devices in the legacy tree: ${result.cohort.join(", ") || "none"}`,
  ];
  if (result.backup !== null) {
    out.push(
      `backup: ${result.backup.dir} (snapshot ${result.backup.snapshot ?? "none"}, ` +
        `${result.backup.files.length} file(s) copied and verified)`,
    );
  }
  out.push(
    `unparseable items kept in the backup: ${result.unparseable} (${result.unparseable_archive})`,
    ...renderSyncCopies(result.sync_copies, result.sync_copies_archive),
    ...renderOlder(result.older_than_store),
    ...renderKeptPrivate(result.kept_private),
  );
  if (result.vault_files_kept.length > 0) {
    out.push(
      `skills not copied to the vault's skills/ folder, which holds a different file ` +
        `(${result.vault_files_kept.length}); compare the two and keep the one you want:`,
    );
    for (const path of result.vault_files_kept) out.push(`  ${path}`);
  }
  if (result.gaps.length > 0) {
    out.push(`items not in the store (${result.gaps.length}); the legacy tree is untouched:`);
    for (const gap of result.gaps) out.push(`  ${gap.key}: ${gap.reason}`);
  } else {
    out.push(
      // Only the first machine records the completion; a later machine
      // records its own switch alone, so its completion record is none.
      result.migration_done === null
        ? `migration-done: none here, the first machine recorded it; recorded device-switched ${result.device_switched ?? "none"}`
        : `recorded migration-done ${result.migration_done} and device-switched ${result.device_switched ?? "none"}`,
      `view writer: ${result.view_writer ?? "none"}`,
    );
    if (result.device_tokens !== null && result.device_tokens.status !== "none") {
      out.push(
        `MCP tokens in device config: ${result.device_tokens.status} (${result.device_tokens.path})`,
      );
      if (result.device_tokens.set_aside !== undefined) {
        out.push(
          `  an unreadable token map was there; it is kept at ${result.device_tokens.set_aside}`,
        );
      }
    }
    const settings = result.settings;
    if (settings !== null) {
      out.push(
        `_brain.yaml: ${settings.written.length} changed shared setting(s) recorded, ` +
          `${settings.unchanged.length} already held`,
      );
      const config = result.device_config;
      if (config !== null && config.written.length > 0) {
        out.push(`device settings written to ${config.path}:`);
        for (const line of config.written) out.push(`  ${line}`);
      }
      if (config !== null && config.kept.length > 0) {
        out.push(
          `device settings this machine's config already sets, kept: ${config.kept.join(", ")}`,
        );
      }
      if (settings.unknown.length > 0) {
        out.push(
          `_brain.yaml keys with no classification, not imported: ${settings.unknown.join(", ")}`,
        );
      }
    }
  }
  return out.join("\n") + "\n";
}

function itemsLine(s: SurfaceReport): string {
  const parts = [`${s.items} item(s) in ${s.files} file(s), ${s.bytes} bytes`];
  if (s.partitions !== null) {
    const p = s.partitions;
    parts.push(
      `shared ${p.shared}, private ${p.private}, private when held ${p["private-when-held"]}`,
    );
  }
  if (s.unparseable > 0) parts.push(`${s.unparseable} unparseable`);
  return parts.join("; ");
}

/** The dry run as text. */
export function renderDryRun(
  plan: MigrationDryRun,
  { describeIndexEstimate }: Pick<SearchGroupsOf<"render">, "describeIndexEstimate">,
): string {
  const out: string[] = [
    "Brain store migration, dry run: nothing was written.",
    `vault: ${plan.vault}`,
    "",
  ];
  const { cohort, roster, roster_window_days: days, unsharded_files: unsharded } = plan.devices;
  out.push(
    `Devices in the legacy tree: ${cohort.length} (roster of the last ${days} days: ${roster.length})`,
  );
  for (const d of cohort) {
    const where = d.in_roster ? "roster" : `not seen in ${days} days`;
    out.push(
      `  ${d.device}: ${d.items} item(s) in ${d.files} shard(s), last seen ${d.last_seen} (${where})`,
    );
  }
  out.push(`  legacy files without a device id: ${unsharded}`, "");

  const present = plan.surfaces.filter((s) => s.present);
  const absent = plan.surfaces.filter((s) => !s.present);
  out.push(`Surfaces with data: ${present.length}`);
  for (const s of present) {
    out.push(`  ${s.id} (${s.path}): ${itemsLine(s)}`, `    -> ${s.planned}`);
  }
  if (absent.length > 0) {
    out.push(`Surfaces with no data here: ${absent.map((s) => s.id).join(", ")}`);
  }
  out.push("");

  const estimate = plan.search_index_estimate;
  out.push(
    `Search index after the switch (rebuilt from the store): ${describeIndexEstimate({
      storeRecords: estimate.store_records,
      documents: estimate.documents,
      noteFiles: null,
    })}`,
    "",
  );

  out.push(`Unparseable items: ${plan.totals.unparseable}`);
  for (const p of plan.unparseable) {
    out.push(`  ${p.path}${p.line === null ? "" : `:${p.line}`} (${p.surface}): ${p.reason}`);
  }
  if (plan.unparseable_not_listed > 0) {
    out.push(`  and ${plan.unparseable_not_listed} more not listed`);
  }
  out.push("");

  out.push(...renderSyncCopies(plan.sync_copies, null), "");

  out.push(`Unmapped entries: ${plan.totals.unmapped}`);
  for (const u of plan.unmapped) out.push(`  ${u.path}${u.type === "directory" ? "/" : ""}`);
  if (plan.unreadable_folders.length > 0) {
    out.push(
      `Unreadable folders: ${plan.unreadable_folders.length}`,
      ...plan.unreadable_folders.map((f) => `  ${f}/`),
    );
  }
  out.push(
    "",
    plan.ok
      ? "Every legacy entry has a destination."
      : plan.unreadable_folders.length > 0
        ? "The migration cannot run until every legacy folder can be read: what an unreadable " +
          "folder holds has no planned destination."
        : "The migration cannot run until every unmapped entry has a destination.",
  );
  return out.join("\n") + "\n";
}

/** The worker log's last line: how the attempt ended, in how long, and what to run when it did not finish. */
export function describeAutoWorkerOutcome(
  run: ReturnType<StoreMigrationGroupsOf<"worker">["runAutoStoreMigration"]>,
  elapsedMs: number,
): string {
  const seconds = Math.round(elapsedMs / 100) / 10;
  const parts = [`outcome ${run.outcome} after ${seconds} s`];
  if (run.imported !== null) parts.push(`${run.imported} item(s) imported`);
  if (run.wait !== null) {
    parts.push(
      run.wait.reason ??
        `waits for ${run.wait.missing.length} store shard(s) of ${run.wait.firstMachines.join(", ") || "another device"}`,
    );
  }
  if (run.error !== null) parts.push(run.error);
  if (run.manualCommand !== null) parts.push(`run \`${run.manualCommand}\` to run it yourself`);
  return parts.join("; ");
}

/** One line of the worker log: the time, then what happened. Never throws. */
function workerLogLine(text: string): void {
  try {
    process.stderr.write(`${new Date().toISOString()} ${text}\n`);
  } catch {
    // a log that cannot be written never stops the worker
  }
}

/**
 * What follows a switch takes, loaded before the operation that may switch
 * the machine. The board page step is one of them: a store that has a page
 * has it before the switch, and a store the operation creates has none.
 */
async function loadAfterSwitch(configPath: string) {
  const [{ runAutoLegacyRemoval }, operations, pages, steps, pulse, board, rules, topics] =
    await Promise.all([
      openStoreMigration().removalWorker(),
      removalOperations(),
      openView().auto(),
      viewSteps(),
      viewRenderPulse(),
      viewRenderBoard(),
      openRules().personRules(),
      openTopics().groups("fold", "pages", "viewWriter"),
    ]);
  const boardPage = await pulse.boardPage.load(configPath);
  const ports = { host: VIEW_PASS_HOST, steps, pulse, board, rules, topics };
  return { runAutoLegacyRemoval, operations, pages, ports, boardPage };
}

/**
 * What follows a switch without a manual command: the automatic removal of
 * the legacy tree (it refuses, and records why, while a device of the
 * cohort is still on the legacy layout) and the human view on the view
 * writer. A machine that has just claimed the role renders only from its
 * catch-up after the one that noted the claim (design D7), so one pass
 * runs before the removal and one after it. Never throws; each step's
 * outcome goes to `log`.
 */
function afterSwitch(
  vault: string,
  configPath: string,
  {
    runAutoLegacyRemoval,
    operations,
    pages,
    ports,
    boardPage,
  }: Awaited<ReturnType<typeof loadAfterSwitch>>,
  log: (line: string) => void,
): void {
  const view = (): void => {
    try {
      const result = pages.runAutoViewPass({
        ...ports,
        trigger: "worker",
        configPath,
        boardPage,
      });
      if (result !== null) log(`the human view: ${pages.describeAutoView(result)}`);
    } catch (err) {
      log(`the human view could not be rendered: ${String(err)}`);
    }
  };
  view();
  try {
    runAutoLegacyRemoval(vault, {
      at: storeMigrationSite(configPath),
      ...operations,
      progress: log,
    });
  } catch (err) {
    log(`the automatic removal of the legacy tree failed: ${String(err)}`);
  }
  view();
}
