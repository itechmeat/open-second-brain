import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { appendAuditRecord, type AuditRecord } from "../reliability/audit.ts";
import { WATCHDOG_AUDIT_DIR } from "../brain/audit-dirs.ts";
import { watchdogFallbackAuditDir } from "../audit/attestation/store-facts.ts";
import type { PolicyUpkeepSettingsGroup } from "../brain/policy/index.ts";
import {
  describeStoreSetAside,
  RESTORE_SETTINGS_FIRST,
  storeSetAside,
} from "../store/store-only.ts";
import { resolveConfiguredIndexPath } from "../store/index-location.ts";
import {
  BRAIN_CONFIG_FILE,
  BRAIN_INBOX_REL,
  BRAIN_LOG_REL,
  BRAIN_PREFERENCES_REL,
  BRAIN_PROCESSED_REL,
  BRAIN_RETIRED_REL,
} from "../brain/path-constants.ts";
import { brainConfigPath, brainDirs, brainDirsForWrite } from "../brain/paths.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { closedToWriters } from "../path-safety.ts";
import {
  requireOperationFacts,
  requirePolicyOperations,
  type PlatformDirsEnv,
} from "../paths/index.ts";

/** How a check of the watchdog ended. */
const PROBE_STATUSES = Object.freeze(["ok", "warning", "critical"] as const);

type ProbeStatus = (typeof PROBE_STATUSES)[number];

interface ProbeCheck {
  readonly name: string;
  readonly status: ProbeStatus;
  readonly message: string;
  readonly remediation?: string;
}

export interface ProbeReport {
  readonly ok: boolean;
  readonly counts: Record<ProbeStatus, number>;
  readonly checks: ReadonlyArray<ProbeCheck>;
}

export function buildProbeReport(checks: ReadonlyArray<ProbeCheck>): ProbeReport {
  const counts: Record<ProbeStatus, number> = {
    ok: 0,
    warning: 0,
    critical: 0,
  };
  for (const check of checks) {
    counts[check.status]++;
  }
  return Object.freeze({
    ok: counts.critical === 0 && counts.warning === 0,
    counts: Object.freeze(counts),
    checks: Object.freeze([...checks]),
  });
}

/** Whether the settings of a vault are records of the store. */
type WatchdogPolicy = Pick<PolicyUpkeepSettingsGroup, "readSettingsInStore">;

export interface WatchdogOptions {
  readonly policy: WatchdogPolicy;
  /** The platform folders the search index is located with. */
  readonly platformDirsEnv: PlatformDirsEnv;
  readonly remediate?: boolean;
  readonly dryRun?: boolean;
  readonly restoreRunId?: string;
  readonly forceRestore?: boolean;
  readonly attempt?: number;
  readonly now?: Date;
  /** The caller is below local reach: a store set aside is not named to it. */
  readonly withholdsPrivate?: boolean;
}

export interface WatchdogRemediation {
  readonly action: "create-dir" | "run-command" | "restore-snapshot";
  readonly target?: string;
  readonly command?: string;
  readonly safe: boolean;
  readonly applied?: boolean;
}

export interface WatchdogRestoreState {
  readonly requested: boolean;
  readonly refused: boolean;
  readonly run_id?: string;
  readonly command?: string;
  readonly reason?: string;
}

export interface WatchdogBackoff {
  readonly attempt: number;
  readonly base_delay_ms: number;
  readonly next_delay_ms: number;
  readonly max_delay_ms: number;
}

export interface BrainWatchdogResult {
  readonly report: ProbeReport;
  readonly remediation_plan: ReadonlyArray<WatchdogRemediation>;
  readonly applied_remediations: ReadonlyArray<WatchdogRemediation>;
  readonly restore: WatchdogRestoreState;
  readonly backoff: WatchdogBackoff;
  readonly audit_path: string;
}

const REQUIRED_DIRS: ReadonlyArray<{
  rel: string;
  pathKey: keyof ReturnType<typeof brainDirs>;
}> = [
  { rel: BRAIN_PREFERENCES_REL, pathKey: "preferences" },
  { rel: BRAIN_RETIRED_REL, pathKey: "retired" },
  { rel: BRAIN_INBOX_REL, pathKey: "inbox" },
  { rel: BRAIN_PROCESSED_REL, pathKey: "processed" },
  { rel: BRAIN_LOG_REL, pathKey: "log" },
];

export function runBrainWatchdog(
  vault: string,
  configPath: string,
  opts: WatchdogOptions,
): BrainWatchdogResult {
  requirePolicyOperations(opts?.policy, ["readSettingsInStore"], "runBrainWatchdog");
  // The folders are read after a remediation has replaced one, so they are asked for here.
  requireOperationFacts(opts, ["platformDirsEnv"], "runBrainWatchdog");
  const now = opts.now ?? new Date();
  const checks: ProbeCheck[] = [];
  const remediationPlan: WatchdogRemediation[] = [];
  const applied: WatchdogRemediation[] = [];
  // Write-intent unconditionally (context-integrity-gates, Unit J): a
  // remediating run creates or replaces the directories below, and EVERY
  // run - probe included - appends its audit record into `dirs.log`.
  const dirs = brainDirsForWrite(vault);

  // A vault switched to the store has no `Brain/` tree to check: its
  // settings are store records and its memory folders are store folds.
  // Probing (or "remediating") the tree there would report a false
  // critical and recreate a legacy folder the store-only detection reads.
  if (opts.policy.readSettingsInStore(vault, configPath)) {
    checks.push({
      name: "brain-config",
      status: "ok",
      message: "the brain settings and memory live in the brain store",
    });
  } else {
    const vaultConfigPath = brainConfigPath(vault);
    const configKind = pathKind(vaultConfigPath);
    if (configKind === "file") {
      checks.push({
        name: "brain-config",
        status: "ok",
        message: `${BRAIN_CONFIG_FILE} exists`,
      });
    } else {
      const aside =
        configKind === "missing" && opts.withholdsPrivate !== true
          ? storeSetAside({ vault, configPath })
          : null;
      checks.push({
        name: "brain-config",
        status: "critical",
        message:
          configKind === "missing"
            ? `${BRAIN_CONFIG_FILE} is missing` +
              (aside === null ? "" : `; ${RESTORE_SETTINGS_FIRST} ${describeStoreSetAside(aside)}`)
            : `${BRAIN_CONFIG_FILE} is not a file`,
        remediation:
          aside === null
            ? "run o2b brain init"
            : `restore ${BRAIN_ROOT_REL}/${BRAIN_CONFIG_FILE} if this machine keeps its memory ` +
              "in files; otherwise run o2b brain migrate-store",
      });
      // Which of the two is right only a person can tell: the plan names no command.
      if (aside === null) {
        remediationPlan.push({ action: "run-command", command: "o2b brain init", safe: false });
      }
    }

    for (const dir of REQUIRED_DIRS) {
      const abs = dirs[dir.pathKey];
      const kind = pathKind(abs);
      if (kind === "directory") {
        checks.push({
          name: `dir:${dir.rel}`,
          status: "ok",
          message: `${dir.rel} exists`,
        });
        continue;
      }
      // Nothing is made or replaced where a link leads into the fixed core.
      const closed = closedToWriters(vault, abs);
      checks.push({
        name: `dir:${dir.rel}`,
        status: "warning",
        message: kind === "missing" ? `${dir.rel} is missing` : `${dir.rel} is not a directory`,
        remediation: closed
          ? `let ${dir.rel} lie outside version control and key folders`
          : kind === "missing"
            ? `create ${dir.rel}`
            : `replace with directory ${dir.rel}`,
      });
      if (closed) continue;
      const remediation: WatchdogRemediation = {
        action: "create-dir",
        target: dir.rel,
        safe: true,
      };
      remediationPlan.push(remediation);
      if (opts.remediate && !opts.dryRun) {
        if (kind !== "missing") rmSync(abs, { recursive: true, force: true });
        mkdirSync(abs, { recursive: true });
        applied.push({ ...remediation, applied: true });
      }
    }
  }

  const indexPath = resolveConfiguredIndexPath(vault, opts.platformDirsEnv, configPath);
  const indexKind = pathKind(indexPath);
  if (indexKind === "file") {
    checks.push({
      name: "search-index",
      status: "ok",
      message: "search index exists",
    });
  } else {
    checks.push({
      name: "search-index",
      status: "warning",
      message:
        indexKind === "missing"
          ? "search index is missing or not yet built"
          : "search index path is not a file",
      remediation: "run o2b search reindex",
    });
    remediationPlan.push({
      action: "run-command",
      command: "o2b search reindex",
      safe: true,
    });
  }

  const restore = buildRestoreState(opts.restoreRunId, opts.forceRestore === true);
  if (restore.requested) {
    checks.push({
      name: "snapshot-restore",
      status: restore.refused ? "critical" : "warning",
      message: restore.refused
        ? "snapshot restore refused without --force-restore"
        : "snapshot restore is explicit and force-enabled; delegate to rollback command",
      remediation: restore.command,
    });
    if (restore.command) {
      remediationPlan.push({
        action: "restore-snapshot",
        command: restore.command,
        safe: false,
      });
    }
  }

  const report = buildProbeReport(checks);
  const backoff = buildBackoff(opts.attempt ?? 0);
  const auditRecord: AuditRecord = {
    timestamp: now.toISOString(),
    actor: "watchdog",
    action: "brain_watchdog",
    target: "Brain",
    ok: report.counts.critical === 0,
    details: {
      counts: report.counts,
      remediate: opts.remediate === true,
      dry_run: opts.dryRun === true,
      applied: applied.length,
      restore,
      backoff,
    },
  };
  const auditPath = appendWatchdogAudit(vault, dirs.log, auditRecord);

  return {
    report,
    remediation_plan: Object.freeze(remediationPlan),
    applied_remediations: Object.freeze(applied),
    restore,
    backoff,
    audit_path: auditPath,
  };
}

function buildRestoreState(runId: string | undefined, force: boolean): WatchdogRestoreState {
  if (runId === undefined || runId.trim() === "") return { requested: false, refused: false };
  const trimmed = runId.trim();
  if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    return {
      requested: true,
      refused: true,
      run_id: trimmed,
      reason:
        "snapshot restore run id must contain only letters, numbers, dot, dash, and underscore",
    };
  }
  if (!force) {
    return {
      requested: true,
      refused: true,
      run_id: trimmed,
      reason:
        "snapshot restore requires --force-restore and should normally be run through rollback",
    };
  }
  return {
    requested: true,
    refused: false,
    run_id: trimmed,
    command: `o2b brain rollback ${trimmed} --yes --force-rollback`,
  };
}

function pathKind(path: string): "file" | "directory" | "other" | "missing" {
  try {
    const stat = statSync(path);
    if (stat.isFile()) return "file";
    if (stat.isDirectory()) return "directory";
    return "other";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
}

function appendWatchdogAudit(vault: string, logDir: string, record: AuditRecord): string {
  try {
    return appendAuditRecord(join(logDir, WATCHDOG_AUDIT_DIR), record, vault);
  } catch (error) {
    return appendAuditRecord(
      watchdogFallbackAuditDir(vault),
      {
        ...record,
        ok: false,
        details: {
          ...record.details,
          audit_fallback_reason: (error as Error).message ?? String(error),
        },
      },
      vault,
    );
  }
}

function buildBackoff(attempt: number): WatchdogBackoff {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const base = 1000;
  const max = 60_000;
  return {
    attempt: safeAttempt,
    base_delay_ms: base,
    next_delay_ms: Math.min(max, base * 2 ** safeAttempt),
    max_delay_ms: max,
  };
}
