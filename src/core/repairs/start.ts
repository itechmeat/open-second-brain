/**
 * Where content repairs run: nothing at install time; at a session start
 * and a server start only the fingerprint check; the store rules in a
 * detached worker.
 *
 * {@link repairsAtStart} (called from `ensureVaultCurrent`, never throws):
 *
 *  1. opens the configured store (none: nothing to do);
 *  2. keeps the store requirements current (`requirements.ts`): when the
 *     `shared` `settings` shards changed since the device-local file was
 *     written, it reads them again; this step runs inside the recheck
 *     window and with every repair switched off too, since it is a gate,
 *     not a repair;
 *  3. with `O2B_REPAIRS_OFF=all` returns `all-off`; else compares the
 *     device-local fingerprint (`fingerprint.ts`); equal (or changed
 *     shards within an hour of the last pass): returns `idle`;
 *  4. runs the instant rules (device-local) in place;
 *  5. starts the detached worker (`o2b brain repair run --worker`) through
 *     its host launcher when a store rule is on and no worker holds the
 *     lock; with every store rule off it writes the fingerprint and stops.
 *
 * {@link runRepairWorker} (the worker, one per store per machine, under a
 * process lock in device-local state):
 *
 *  1. waits for nothing: a held lock or a migration gate ends it at once;
 *  2. on the view writer's machine, renders first, which ingests the
 *     owner's edits of the pages before any repair runs (a repair never
 *     edits a page: pages follow by the normal render);
 *  3. runs the background and agent rules under the pass budget;
 *  4. records this device's release, publishes the requirements of rules
 *     that declare them, refreshes the requirements file;
 *  5. writes the fingerprint it ended on (pending when a rule owes work);
 *  6. renders again when a repair changed what a page shows.
 */

import { join } from "node:path";

import { readDeviceId } from "../config.ts";
import { compareVersions } from "../text/index.ts";
import { migrationGateRefuses } from "../migration-gate.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import type { DetachedCommandLauncher } from "../store-migration/index.ts";
import { requireDetachedLauncher } from "../store-migration/detached-launcher.ts";
import type { StorePartition } from "../store-engine/index.ts";
import { acquireProcessLock, processLockHeld } from "../store/process-lock.ts";
import { inspectStore } from "../store/store-inspect.ts";
import { openStore } from "../store/store-open.ts";
import type { StoreHandle } from "../store/store-handle.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { storeWrite } from "../store/store-write.ts";
import {
  currentFingerprint,
  idle,
  readFingerprint,
  timeRecheckMs,
  writeFingerprint,
} from "./fingerprint.ts";
import { envRepairsOff, repairsOff, ruleOff, type RepairsOff } from "./kill-switch.ts";
import { repairsDir, repairsPath } from "../store/device-state-files.ts";
import { WORKER_LOCK, WORKER_LOG } from "./local-state.ts";
import { DEVICE_RELEASE_KIND, REPAIR_AGENT, STORE_REQUIREMENT_KIND } from "./records.ts";
import { REPAIR_RULES } from "./registry.ts";
import {
  deviceReleaseBody,
  deviceReleases,
  foldRequirementState,
  keepRequirementsCurrent,
  olderDevices,
  readRequirementRecords,
  refreshRequirementsFile,
  requirementBody,
  requirementsStamp,
} from "./requirements.ts";
import { runRepairs, type RunReport } from "./runner.ts";
import { writeRepairSummary } from "./summary.ts";
import { writeRuleSummary } from "../rules/rule-subject-summary.ts";
import type { RepairCost, RepairRule } from "./types.ts";

/** The worker's flag on `o2b brain repair run`. */
export const REPAIR_WORKER_FLAG = "--worker";

export type StartDecision =
  | "no-store"
  | "idle"
  | "all-off"
  | "spawned"
  | "worker-running"
  | "local-only"
  | "failed";

export interface StartOptions {
  readonly configPath?: string;
  readonly now?: () => number;
  /** The host operation that builds and starts the detached worker. */
  readonly launcher: DetachedCommandLauncher;
  readonly rules?: ReadonlyArray<RepairRule>;
}

/** The configured store, opened for this device; `null` when none is in use here. */
export function configuredRepairStore(configPath?: string): StoreHandle | null {
  try {
    const { root } = resolveConfiguredStoreRoot(configPath);
    if (inspectStore(root) === null) return null;
    const device = readDeviceId(configPath);
    if (device === null) return null;
    return openStore({ root, device });
  } catch {
    return null;
  }
}

function lockTarget(store: StoreHandle): string {
  return repairsPath(store.deviceStateDir, WORKER_LOCK);
}

function storeRules(rules: ReadonlyArray<RepairRule>, off: RepairsOff): RepairRule[] {
  return rules.filter((r) => r.scope !== "device-local" && !ruleOff(off, r.id));
}

/**
 * The check of a session start or a server start. Never throws once its
 * host launch is supplied; a missing launcher refuses by name before any
 * read or effect.
 */
export function repairsAtStart(options: StartOptions): StartDecision {
  const launcher = requireDetachedLauncher(options.launcher, "content repairs start");
  try {
    const envOff = envRepairsOff().all;
    const now = options.now ?? Date.now;
    const rules = options.rules ?? REPAIR_RULES;
    const store = configuredRepairStore(options.configPath);
    if (store === null) return envOff ? "all-off" : "no-store";
    // The store requirements are a gate, not a repair: they are kept
    // current whenever the settings shards changed, inside the recheck
    // window and with every repair off too.
    keepRequirementsCurrent(store);
    // Every repair off for this process: no rule runs, no worker starts.
    if (envOff) return "all-off";
    const partitions = [...store.partitions] as StorePartition[];
    const fingerprint = currentFingerprint({
      root: store.root,
      partitions,
      deviceStateDir: store.deviceStateDir,
      rules,
    });
    // A rule whose verdict changes with time alone looks again on an unchanged store.
    const recheck = timeRecheckMs(rules.filter((r) => r.scope !== "device-local"));
    if (idle(readFingerprint(store.deviceStateDir), fingerprint, now(), recheck)) return "idle";
    const off = repairsOff(store.root);
    runRepairs({
      store,
      rules,
      costs: ["instant"],
      off,
      now,
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    });
    if (storeRules(rules, off).length === 0) {
      writeFingerprint(store.deviceStateDir, {
        ...currentFingerprint({
          root: store.root,
          partitions,
          deviceStateDir: store.deviceStateDir,
          rules,
        }),
        pending: false,
        retryAt: 0,
        passAt: now(),
      });
      return off.all ? "all-off" : "local-only";
    }
    if (processLockHeld(lockTarget(store))) return "worker-running";
    const argv = [
      ...launcher.command(),
      "brain",
      "repair",
      "run",
      REPAIR_WORKER_FLAG,
      ...(options.configPath !== undefined ? ["--config", options.configPath] : []),
    ];
    const log = join(repairsDir(store.deviceStateDir), WORKER_LOG);
    launcher.spawn(argv, { stderrLog: log });
    return "spawned";
  } catch {
    return "failed";
  }
}

export interface WorkerReport {
  readonly status: "ran" | "busy" | "gated" | "no-store";
  readonly report?: RunReport;
}

/** Write this device's release and the requirements of rules that declare them. */
function publishVersions(
  store: StoreHandle,
  rules: ReadonlyArray<RepairRule>,
  configPath?: string,
): void {
  const records = readRequirementRecords(store.root);
  const writes: Array<{ kind: string; body: Record<string, unknown> }> = [];
  if (deviceReleases(records).get(store.device) !== OPEN_SECOND_BRAIN_VERSION) {
    writes.push({
      kind: DEVICE_RELEASE_KIND,
      body: deviceReleaseBody(store.device, OPEN_SECOND_BRAIN_VERSION),
    });
  }
  const state = foldRequirementState(records);
  for (const rule of rules) {
    if (rule.requires === undefined || rule.requires.length === 0) continue;
    // Only a release that carries the rule publishes it.
    if ((compareVersions(OPEN_SECOND_BRAIN_VERSION, rule.since) ?? -1) < 0) continue;
    // The owner withdrew it: never again.
    if (state.withdrawn.has(rule.id)) continue;
    if (state.requirements.some((p) => p.rule === rule.id && p.minVersion === rule.since)) {
      continue;
    }
    writes.push({
      kind: STORE_REQUIREMENT_KIND,
      body: requirementBody({
        rule: rule.id,
        kinds: rule.requires.map((r) => r.kind),
        minVersion: rule.since,
        release: OPEN_SECOND_BRAIN_VERSION,
        line: rule.requires.map((r) => r.line).join("; "),
      }),
    });
  }
  if (writes.length === 0 || !store.partitions.has("shared")) return;
  storeWrite(
    () =>
      writes.map((w) => ({
        stream: "settings" as const,
        kind: w.kind,
        agent: REPAIR_AGENT,
        body: w.body,
        located: { partition: "shared" as StorePartition, content: true },
      })),
    { store, ...(configPath !== undefined ? { configPath } : {}) },
  );
}

export interface WorkerOptions {
  readonly configPath?: string;
  readonly vault?: string | null;
  readonly now?: () => number;
  readonly budgetMs?: number;
  readonly rules?: ReadonlyArray<RepairRule>;
  /** The costs this pass runs (default the worker's: background and agent). */
  readonly costs?: ReadonlyArray<RepairCost>;
  /**
   * Run only this rule (`o2b brain repair run --rule`); the fingerprint is
   * still the whole registry's, so the next start is not misled into a
   * pass of its own.
   */
  readonly only?: string;
  /** Renders the view on the writer's machine (default: the automatic view pass). */
  readonly render?: () => void;
}

/** The detached worker's pass. */
export function runRepairWorker(options: WorkerOptions = {}): WorkerReport {
  const now = options.now ?? Date.now;
  const rules = options.rules ?? REPAIR_RULES;
  const store = configuredRepairStore(options.configPath);
  if (store === null) return { status: "no-store" };
  if (
    options.vault !== undefined &&
    options.vault !== null &&
    migrationGateRefuses(options.vault)
  ) {
    return { status: "gated" };
  }
  let release: () => void;
  try {
    release = acquireProcessLock(lockTarget(store), { budgetMs: 0, label: "content repairs" });
  } catch {
    return { status: "busy" };
  }
  try {
    const render = options.render ?? (() => {});
    const costs = options.costs ?? ["background", "agent"];
    // A dry look first: the view is rendered (which takes in the owner's
    // page edits) only when a repair is about to write, so an idle pass
    // costs one read of the store and no render.
    const only = options.only !== undefined ? { only: options.only } : {};
    const preview = runRepairs({
      store,
      rules,
      costs,
      ...only,
      dryRun: true,
      now,
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    });
    const willWrite = preview.results.some((r) => r.wrote > 0);
    if (willWrite) {
      try {
        render();
      } catch {
        // the pages wait for the next render
      }
    }
    const report = runRepairs({
      store,
      rules,
      costs,
      ...only,
      now,
      ...(options.budgetMs !== undefined ? { budgetMs: options.budgetMs } : {}),
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    });
    // The rule summary (the session start's counts and the digest order of
    // a machine whose rules come from the vault) follows a pass that wrote.
    if (report.results.some((r) => r.wrote > 0)) {
      writeRuleSummary(new Date(now()), options.configPath);
    }
    try {
      publishVersions(store, rules, options.configPath);
    } catch {
      // the next pass publishes
    }
    const versionRecords = readRequirementRecords(store.root);
    refreshRequirementsFile(store.deviceStateDir, versionRecords, {
      stamp: requirementsStamp(store.root),
    });
    try {
      writeRepairSummary(
        store.deviceStateDir,
        report,
        store.partitions.has("shared")
          ? olderDevices(store.root, versionRecords, now(), store.device)
          : [],
      );
    } catch {
      // the next pass writes it
    }
    writeFingerprint(store.deviceStateDir, {
      ...currentFingerprint({
        root: store.root,
        partitions: [...store.partitions],
        deviceStateDir: store.deviceStateDir,
        rules,
      }),
      pending: report.pending,
      retryAt: report.retryAt,
      passAt: now(),
    });
    if (report.visible) {
      try {
        render();
      } catch {
        // the next render shows it
      }
    }
    return { status: "ran", report };
  } finally {
    release();
  }
}
