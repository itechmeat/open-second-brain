/**
 * `o2b update` CLI verb.
 *
 * Exit codes:
 *   0  all targets updated or up-to-date
 *   1  runtime error, or the pulse watch service ran under its unit before
 *      the update and does not run after it
 *   2  usage error
 *   3  drift detected after update
 *   4  a registration changed by hand was kept (use `--force` to override);
 *      this one goes before 3 and 1
 *
 * After the update, the store migration step (change auto-store-migration)
 * runs the migration in the foreground when one is available, with
 * progress on stderr; its outcome never changes the exit code, it is
 * named in the text and in the `store_migration` field of `--json`.
 * `--skip-store-migration` skips it once.
 *
 * Then the launcher of a plugin-cache install (design D2.11): the pointer
 * step under the rule of an explicit command and the entries step, from the
 * running code's root; one line of the text and the `cli_links` field of
 * `--json`, never the exit code. For code outside a plugin cache the
 * pointer state is `not-plugin-cache` and nothing is written. `--dry-run`
 * does not run the step and reports no `cli_links`. It runs before the
 * watch service's steps, so a unit (re)started below runs through the
 * pointer this run moved, never the one it found (review of group 5,
 * finding 14).
 *
 * Then the pulse board watch service's two steps, in this order
 * (`install/pulse-watch-unit.ts`): first the ownership and version checks
 * on an existing unit, before any change to it: the unit is changed only
 * once its store, resolved from its own recorded facts and never from
 * this run's environment, is established to be the one this update
 * resolves; a unit of another store, one whose store or this update's
 * cannot be established, one whose service runs a version newer than this
 * update's, or one whose main process is not this store's service, is
 * left as it is with one line; then the upkeep of the unit (design
 * D10.1): installed while the machine needs the service, removed when it
 * does not; one line of the text and the `pulse_watch_unit` field of
 * `--json`.
 *
 * Then an older watch service its unit runs (design D7.6): restarted only
 * when the unit is this product's, active, runs the process the store's
 * watch state names, and that state names a version older than this
 * update's (none counts as older); `restarted` only once the new state
 * names this update's version. Every other case is left as it is with one
 * line saying what was found and what the owner can run; the line and
 * the `pulse_watch_restart` field of `--json`.
 *
 * The two steps change the exit code in one case: the service ran under
 * its unit before both and does not run after them. Then a line on
 * stderr names the command that starts it, as the `pulse_watch_lost` field
 * of `--json` does (`null` otherwise), and the run ends with 1. A
 * service stopped because the machine needs it no more is no such case.
 *
 * Last, the machine config's permissions (POSIX only): a regular file that
 * grants group or other users any access keeps only its owner's read and
 * write bits, so the step never widens a mode and never creates the file;
 * a symbolic link, a missing file and Windows are reported as `skipped`
 * and left alone, and so is a file a dry run would narrow. A file whose
 * owner cannot read it is narrowed too, with the command that makes it
 * readable; a file of another user, and one whose file system kept the old
 * mode, are an `error`. One `machine config permissions:` line of the text
 * and the `machine_config_permissions` field of `--json` (`status` `ok`,
 * `changed`, `skipped` or `error`, `path`, `reason`), never the exit code.
 * When the config cannot be read, the run ends with that error (exit 1),
 * and this step still runs, with its line on stderr.
 */

import { MissingOperationError } from "../core/paths/index.ts";
import { parseFlags } from "./argparse.ts";
import {
  chmodSync,
  constants,
  closeSync,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  type Stats,
} from "node:fs";
import { join } from "node:path";
import {
  cliLinksReportOf,
  describeCliLinks,
  keepLauncher,
  type CliLinksReport,
} from "./launcher.ts";
import { defaultConfigPath, resolveMcpSharedServer, resolveVault } from "../core/config.ts";
import { defaultRegistry } from "../core/install/registry.ts";
import "../core/install/adapters/aider.ts";
import "../core/install/adapters/codex.ts";
import "../core/install/adapters/copilot-cli.ts";
import "../core/install/adapters/cursor.ts";
import "../core/install/adapters/gemini-cli.ts";
import "../core/install/adapters/generic.ts";
import "../core/install/adapters/grok.ts";
import "../core/install/adapters/kiro.ts";
import "../core/install/adapters/opencode.ts";
import "../core/install/adapters/pi.ts";

import { InstallRecordError, runUpdate } from "../core/install/update.ts";
import type { UpdateResult, UpdateTargetResult } from "../core/install/index.ts";
import { storeMigrationHost, storeMigrationSite } from "./store-migration-host.ts";
import { buildInstallEnv, openInstallBlockReader } from "../core/install/env.ts";
import {
  openStoreMigration,
  type StoreMigrationGroupsOf,
  type UpdateStoreMigration,
} from "../core/store-migration/index.ts";
import type { InstallEnv, VerifyResult } from "../core/install/index.ts";
import {
  describePulseWatchRestart,
  describePulseWatchUnit,
  pulseWatchUpkeepOnMachine,
  type PulseWatchRestart,
  type PulseWatchUnitResult,
} from "./install/pulse-watch-unit.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import {
  describeSharedUpdate,
  loadSharedUpdateStep,
  sharedUpdateStep,
  type SharedUpdateReport,
} from "./shared-update.ts";
import { isWindows, processDirsEnv } from "../core/runtime/index.ts";
import { platformWord } from "../core/shell-quote.ts";
import { shellWord } from "../core/text/index.ts";
import { sharedForwarderPath, sharedWatchWanted } from "../core/text/index.ts";
import type { PlatformDirsEnv } from "../core/paths/index.ts";
import { openPages } from "../core/pages/index.ts";

interface ParsedUpdateArgs {
  readonly target: string | null;
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly json: boolean;
  readonly skipStoreMigration: boolean;
}

export interface MachineConfigPermissions {
  readonly status: "ok" | "changed" | "skipped" | "error";
  readonly path: string;
  readonly reason: string;
}

/** What {@link restrictMachineConfigPermissions} takes besides the file; each has the process's own by default. */
export interface MachineConfigPermissionOptions {
  /** Say what a real run would do and change nothing. */
  readonly dryRun?: boolean;
  readonly euid?: number | undefined;
  readonly fchmod?: (fd: number, mode: number) => void;
  readonly chmod?: (path: string, mode: number) => void;
}

/** Permission to open the file was refused. */
const isRefused = (error: unknown): boolean =>
  ["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "");

/** The descriptor of the file at `path`; `null` when it was refused and the caller changes it by its path. */
function openedConfig(path: string, byPathWhenRefused: boolean): number | null {
  try {
    return openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (byPathWhenRefused && isRefused(error)) return null;
    throw error;
  }
}

/**
 * Narrow group and other bits without following a symbolic link: the file
 * keeps only its owner's read and write bits, which never widens it. The
 * file is changed through its descriptor. One its owner cannot open is
 * changed by its path, after a second look that it is still the same
 * file; never by the superuser, for whom a file that was exchanged in
 * between could be anyone's. The mode is read back: a file system without
 * modes accepts the change and keeps the old one.
 */
export function restrictMachineConfigPermissions(
  path: string,
  source: Pick<PlatformDirsEnv, "platform"> = process,
  options: MachineConfigPermissionOptions = {},
): MachineConfigPermissions {
  if (isWindows(source)) {
    return { status: "skipped", path, reason: "POSIX permissions do not apply on Windows" };
  }
  try {
    const before = lstatSync(path);
    if (before.isSymbolicLink()) {
      return { status: "skipped", path, reason: "path is a symbolic link" };
    }
    if (!before.isFile()) return { status: "skipped", path, reason: "path is not a regular file" };
    const mode = before.mode & 0o777;
    if ((mode & 0o077) === 0) return { status: "ok", path, reason: "already private" };

    const { euid = process.geteuid?.(), fchmod = fchmodSync, chmod = chmodSync } = options;
    if (before.uid !== euid && euid !== 0) {
      return {
        status: "error",
        path,
        reason: `the file belongs to user ${before.uid}, who alone can narrow it`,
      };
    }
    if (options.dryRun === true) {
      return {
        status: "skipped",
        path,
        reason: "dry run; a real run would remove group and other permissions",
      };
    }

    const same = (now: Stats): boolean =>
      now.dev === before.dev && now.ino === before.ino && now.isFile();
    const fd = openedConfig(path, euid !== 0);
    try {
      const look = (): Stats => (fd === null ? lstatSync(path) : fstatSync(fd));
      if (!same(look())) {
        return { status: "skipped", path, reason: "path changed during inspection" };
      }
      const narrowed = mode & 0o600;
      if (fd === null) chmod(path, narrowed);
      else fchmod(fd, narrowed);
      const after = look();
      if (!same(after)) return { status: "error", path, reason: "path changed during the change" };
      if ((after.mode & 0o777) !== narrowed) {
        return {
          status: "error",
          path,
          reason:
            `the file still has mode ${(after.mode & 0o777).toString(8)} after the change; its ` +
            "file system probably keeps no permissions",
        };
      }
      return {
        status: "changed",
        path,
        reason:
          "removed group and other permissions" +
          (fd === null ? `; its owner cannot read it: run \`chmod 600 ${shellWord(path)}\`` : ""),
      };
    } finally {
      if (fd !== null) closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { status: "skipped", path, reason: "file is missing" };
    }
    return {
      status: "error",
      path,
      reason: (error as Error).message ?? String(error),
    };
  }
}

function describeMachineConfigPermissions(result: MachineConfigPermissions): string {
  return `machine config permissions: ${result.status} (${result.path}; ${result.reason})`;
}

export function parseUpdateArgs(argv: string[]): ParsedUpdateArgs {
  const { flags } = parseFlags(argv, {
    target: { type: "string" },
    "dry-run": { type: "boolean" },
    force: { type: "boolean" },
    json: { type: "boolean" },
    "skip-store-migration": { type: "boolean" },
  });
  return {
    target: (flags["target"] as string | undefined) ?? null,
    dryRun: Boolean(flags["dry-run"]),
    force: Boolean(flags["force"]),
    json: Boolean(flags["json"]),
    skipStoreMigration: Boolean(flags["skip-store-migration"]),
  };
}

async function buildEnv(): Promise<InstallEnv> {
  const configPath = defaultConfigPath();
  const vault = resolveVault() ?? "";
  const loadInstallBlockSafe = await openInstallBlockReader();
  return buildInstallEnv({ vault, configPath, loadInstallBlockSafe });
}

function statusIcon(status: UpdateTargetResult["status"]): string {
  switch (status) {
    case "applied":
      return "✓";
    case "up-to-date":
      return "=";
    case "skipped":
      return "○";
    case "would-apply":
      return "~";
    case "error":
      return "✗";
    default:
      return "?";
  }
}

function renderResult(
  result: UpdateResult,
  storeMigration: UpdateStoreMigration,
  {
    describeUpdateStoreMigration,
  }: Pick<StoreMigrationGroupsOf<"update">, "describeUpdateStoreMigration">,
  watchUnit: PulseWatchUnitResult,
  watchRestart: PulseWatchRestart,
  watchLost: string | null,
  cliLinks: CliLinksReport | null,
  machineConfigPermissions: MachineConfigPermissions,
  sharedMcp: SharedUpdateReport,
  json: boolean,
): void {
  if (json) {
    process.stdout.write(
      JSON.stringify(
        {
          ...result,
          store_migration: storeMigration,
          pulse_watch_unit: watchUnit,
          pulse_watch_restart: watchRestart,
          pulse_watch_lost: watchLost,
          cli_links: cliLinks,
          machine_config_permissions: machineConfigPermissions,
          shared_mcp: sharedMcp,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  for (const t of result.targets) {
    process.stdout.write(`${statusIcon(t.status)} ${t.target}`);
    if (t.reason) process.stdout.write(` — ${t.reason}`);
    if (t.error) process.stdout.write(` — ERROR: ${t.error}`);
    if (t.hint) process.stdout.write(`\n   hint: ${t.hint}`);
    if (t.postNotes && t.postNotes.length > 0) {
      for (const note of t.postNotes) process.stdout.write(`\n   → ${note}`);
    }
    for (const copy of t.copies ?? []) {
      process.stdout.write(`\n   copy of the file as it was: ${copy}`);
    }
    process.stdout.write("\n");
  }

  const applied = result.targets.filter((t) => t.status === "applied").length;
  const upToDate = result.targets.filter((t) => t.status === "up-to-date").length;
  const skipped = result.targets.filter((t) => t.status === "skipped").length;
  const errors = result.targets.filter((t) => t.status === "error").length;
  process.stdout.write(`\n${applied} applied, ${upToDate} up-to-date, ${skipped} skipped`);
  if (errors > 0) process.stdout.write(`, ${errors} errors`);
  process.stdout.write("\n");
  process.stdout.write(`${describeUpdateStoreMigration(storeMigration)}\n`);
  process.stdout.write(`${describePulseWatchUnit(watchUnit)}\n`);
  if (watchRestart.action !== "none") {
    process.stdout.write(`${describePulseWatchRestart(watchRestart)}\n`);
  }
  process.stdout.write(`${describeSharedUpdate(sharedMcp)}\n`);
  if (cliLinks !== null) process.stdout.write(`${describeCliLinks(cliLinks)}\n`);
  process.stdout.write(`${describeMachineConfigPermissions(machineConfigPermissions)}\n`);
}

/**
 * The pointer step and the entries step of the launcher, as `o2b update`
 * runs them: an explicit command's rule, the process's working folder. A
 * step that throws is a refusal with its message, so the update's exit
 * code stays the update's own.
 */
async function cliLinksStep(): Promise<CliLinksReport> {
  try {
    return cliLinksReportOf(await keepLauncher({ trigger: "update", cwd: process.cwd() }));
  } catch (error) {
    return {
      pointer: "refused",
      root: null,
      entries: [],
      reason: `the launcher's step could not run: ${(error as Error).message ?? String(error)}`,
    };
  }
}

/**
 * Start the watch service of this machine's store again, detached, as a
 * session start would, so shared or by itself by the switch of this shell
 * and machine (a forwarder is looked for below `root`): the shared process
 * of an older version that ran it has just handed over. Where the
 * installer's unit is on this machine, that process was the unit's, which may
 * carry a switch of its own. There the start is always shared, since the
 * unit takes its place only from a shared one when it starts again. Its pid,
 * or `null` when it could not start.
 */
export async function startWatchAgain(configPath: string, root: string): Promise<number | null> {
  try {
    const { openPulseStore } = await (await import("../core/pulse/index.ts")).openPulse().call();
    const { spawnPulseWatch } = await import("../core/pages/pulse/watch.ts");
    const { PULSE_HOST_FACTS } = await import("../core/maintenance/pulse-operations.ts");
    const { HOST_PULSE_LAUNCH } = await import("../core/maintenance/detached-launcher.ts");
    const opened = openPulseStore(configPath, PULSE_HOST_FACTS);
    if (opened.store === null) return null;
    const { pulseWatchUnitInstalled } = await openPages().unit();
    const shared =
      pulseWatchUnitInstalled(processDirsEnv()) ||
      sharedWatchWanted(process.env, resolveMcpSharedServer(configPath), () => {
        const path = sharedForwarderPath(process.platform, process.arch);
        return path !== null && existsSync(join(root, ...path));
      });
    return spawnPulseWatch(opened.store, configPath, HOST_PULSE_LAUNCH, { shared });
  } catch (err) {
    if (err instanceof MissingOperationError) process.stderr.write(`warning: ${err.message}\n`);
    return null;
  }
}

/** How a host that works with another brain is written again, or taken back. */
function otherBrainHint(target: string, brain: string, vault: string): string {
  const install = (of: string) =>
    `\`o2b install --target ${target} --vault ${platformWord(of)} --apply\``;
  return (
    `${install(brain)} writes it again for that brain, with --force also what was changed by hand; ` +
    `${install(vault)} moves it to this one`
  );
}

export async function cmdUpdate(argv: string[]): Promise<number> {
  let args: ParsedUpdateArgs;
  try {
    args = parseUpdateArgs(argv);
  } catch (exc) {
    process.stderr.write(`error: ${(exc as Error).message}\n`);
    return 2;
  }

  let env: InstallEnv;
  try {
    env = await buildEnv();
  } catch (error) {
    // A config this run cannot read ends it here, and group or others may still read it.
    const permissions = restrictMachineConfigPermissions(defaultConfigPath(), process, {
      dryRun: args.dryRun,
    });
    if (permissions.status !== "ok") {
      process.stderr.write(`${describeMachineConfigPermissions(permissions)}\n`);
    }
    throw error;
  }
  if (!env.vault) {
    process.stderr.write("error: vault not configured. Set VAULT_DIR or run `o2b init`.\n");
    return 2;
  }

  if (args.target && !defaultRegistry.get(args.target)) {
    process.stderr.write(
      `error: unknown --target: ${args.target}. ` +
        `Available: ${defaultRegistry.targets().join(", ")}\n`,
    );
    return 2;
  }

  // Loaded before the update writes: afterwards the files on disk may be another release's.
  const migrationStep = await openStoreMigration().update();
  const migrationHost = await storeMigrationHost();
  const sharedModule = await import("./mcp-shared.ts");
  await loadSharedUpdateStep(process.env);
  let updated: ReturnType<typeof runUpdate>;
  try {
    updated = runUpdate(defaultRegistry, env, {
      dryRun: args.dryRun,
      force: args.force,
      target: args.target,
    });
  } catch (error) {
    if (!(error instanceof InstallRecordError)) throw error;
    process.stderr.write(`error: ${error.message}\n`);
    return 1;
  }
  const result: UpdateResult = {
    targets: updated.targets.map((t) =>
      t.brain === undefined ? t : { ...t, hint: otherBrainHint(t.target, t.brain, env.vault) },
    ),
  };

  const storeMigration = migrationStep.updateStoreMigration(env.vault, {
    host: migrationHost,
    at: storeMigrationSite(env.env["OPEN_SECOND_BRAIN_CONFIG"]!),
    skip: args.skipStoreMigration,
    dryRun: args.dryRun,
    progress: (line) => process.stderr.write(`store migration: ${line}\n`),
  });

  // The launcher of a plugin-cache install (design D2.11): the outcome
  // is reported, never thrown, and never changes the exit code. First, so
  // the watch unit started below runs through the pointer this run moved.
  const cliLinks = args.dryRun ? null : await cliLinksStep();

  // The shared MCP processes of older versions step aside before the watch
  // service's steps: each stops accepting and stops its watch module, and
  // serves its sessions until they end; the watch service starts again for
  // this version when one of them ran it (`./shared-update.ts`).
  const configPath = env.env["OPEN_SECOND_BRAIN_CONFIG"]!;
  const sharedMcp = await sharedUpdateStep(
    {
      configPath,
      env: process.env,
      running: OPEN_SECOND_BRAIN_VERSION,
      dryRun: args.dryRun,
      startWatch: () => startWatchAgain(configPath, sharedModule.SHARED_CODE_ROOT),
    },
    {
      control: sharedModule.control,
      privateFolder: sharedModule.privateFolder,
      SHARED_CODE_ROOT: sharedModule.SHARED_CODE_ROOT,
    },
  );

  // The pulse board watch service's unit and its older service (designs
  // D10.1 and D7.6): the ownership and version checks before any change to
  // an existing unit, then the upkeep, then the restart.
  const watch = await pulseWatchUpkeepOnMachine({
    configPath: env.env["OPEN_SECOND_BRAIN_CONFIG"]!,
    dryRun: args.dryRun,
    running: OPEN_SECOND_BRAIN_VERSION,
    shellWord,
  });
  const watchUnit = watch.unit;
  const watchRestart = watch.restart;
  const machineConfigPermissions = restrictMachineConfigPermissions(
    env.env["OPEN_SECOND_BRAIN_CONFIG"]!,
    process,
    { dryRun: args.dryRun },
  );

  renderResult(
    result,
    storeMigration,
    migrationStep,
    watchUnit,
    watchRestart,
    watch.lost,
    cliLinks,
    machineConfigPermissions,
    sharedMcp,
    args.json,
  );

  if (watch.lost !== null) process.stderr.write(`error: pulse watch service: ${watch.lost}\n`);

  if (result.targets.some((t) => t.kind === "user-modified-block")) return 4;

  if (!args.dryRun) {
    const targets = args.target ? [defaultRegistry.get(args.target)!] : defaultRegistry.list();
    const verifyResults: VerifyResult[] = [];
    let unseen = false;
    const elsewhere = new Set(
      result.targets.filter((t) => t.brain !== undefined).map((t) => t.target),
    );
    for (const adapter of targets) {
      // Left with another brain on purpose, so it is not compared with this one.
      if (elsewhere.has(adapter.target)) continue;
      try {
        if (adapter.detect(env).status === "installed") verifyResults.push(adapter.verify(env));
      } catch (exc) {
        if (exc instanceof MissingOperationError) throw exc;
        // The others are still compared.
        const why = (exc as Error).message;
        process.stderr.write(`error: ${adapter.target} could not be compared: ${why}\n`);
        unseen = true;
      }
    }
    if (verifyResults.some((r) => r.status === "drift")) {
      process.stderr.write(
        "\nwarning: drift detected after update. Run `o2b install --check` for details.\n",
      );
      return 3;
    }
    if (unseen) return 1;
  }

  return watch.lost !== null || result.targets.some((t) => t.status === "error") ? 1 : 0;
}
