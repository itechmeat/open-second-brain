/**
 * The installer's unit of the pulse board's watch service (design D10.1;
 * spec `pulse-watch` "The installer keeps a service while the machine
 * needs one").
 *
 * One unit per machine, kept by `o2b install --target <t> --apply` and by
 * the upkeep run `o2b update`, removed by `o2b uninstall --apply-local`:
 *
 *  - Linux: a systemd user unit (`Restart=on-failure`, but not on the
 *    configuration exit 78, `WantedBy=default.target`), enabled and
 *    started;
 *  - macOS: a launchd agent (`RunAtLoad`, `KeepAlive` while the service
 *    exits with a failure, at most once a minute), loaded into the user's
 *    `gui/<uid>` domain;
 *  - Windows: none (the documentation gives the scheduled-task recipe).
 *
 * The unit runs the INSTALLED command (`o2b` on PATH, else the CLI link in
 * `~/.local/bin`), never a path of this checkout, with `brain pulse watch`,
 * the machine config the installer read, the location variables of the
 * installer's environment (`PULSE_WATCH_UNIT_ENV`) and a PATH that holds
 * the runtime the installer ran under. The outcome says the service runs
 * only once it answered (its fresh state file) within a short wait. Its
 * removal takes the enable link by its path when the manager cannot be
 * asked, and `o2b uninstall --apply-local` first stops the store's
 * service, confirmed by its process start identity. It is installed and
 * enabled while the machine needs the service ({@link pulseWatchNeedOf}:
 * the machine is on the brain store and either writes the Markdown page
 * or serves the web page), kept while it does, and removed when it does not; a writer role that
 * cannot be read whole leaves the unit as it is. A machine whose user
 * service manager does not answer (no systemd user session, no launchd
 * domain) gets no unit and no error, and the machine switch
 * `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO=false` removes the unit and installs
 * none.
 *
 * The step ({@link keepPulseWatchUnit}) takes every fact of the machine and
 * the runner of `systemctl` and `launchctl` as its input; the installer's
 * callers hand it this machine's ({@link pulseWatchUnitUpkeep}). `o2b
 * update` runs it on an existing unit only once the unit is established
 * to serve the update's own store ({@link pulseWatchUpkeep}). The step
 * never changes an exit code: its outcome is one line of the run.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { findVaultPointer } from "../../core/paths/index.ts";
import { discoverConfig, machineConfiguredVault, readDeviceId } from "../../core/config.ts";
import { atomicWriteText } from "../../core/fs-atomic.ts";
import { isDir as isDirectory } from "../../core/fs-utils.ts";
import { processDirsEnv } from "../../core/runtime/index.ts";
import { userBinDir } from "../../core/runtime/index.ts";
import type { PlatformDirsEnv } from "../../core/paths/index.ts";
import { openPulseStore } from "../../core/pulse/handler.ts";
import { openPulse } from "../../core/pulse/index.ts";
import {
  PULSE_WATCH_AUTO_ENV,
  PULSE_WATCH_CONFIG_EXIT,
  pulseWatchAutoOff,
  holdsControlCharacter,
  pulseWatchUnitEnvironment,
  pulseWatchUnitPlace,
  pulseWatchUnitWantsLink,
} from "../../core/pages/pulse/watch-unit.ts";
import type { PulseWatchState, PulseWatchUnitPlace } from "../../core/pages/index.ts";
import { runningPulseWatch, stopPulseWatchService } from "../../core/pages/pulse/watch-state.ts";
import { PULSE_WEB_PORT, readPulseWebSettings } from "../../core/pages/pulse/web-settings.ts";
import { compareVersions } from "../../core/text/index.ts";
import type { InstallStep } from "../../core/install/index.ts";
import type { ConfigDiscovery } from "../../core/types.ts";
import { STORE_ROOT_ENV } from "../../core/store/constants.ts";
import { resolveStoreRoot } from "../../core/store/store-paths.ts";
import type { StoreHandle } from "../../core/store/store-handle.ts";

// The network server's service (`src/cli/mcp-http.ts`) carries the same location variables.
export { holdsControlCharacter, PULSE_WATCH_AUTO_ENV, pulseWatchUnitEnvironment };

/** What one command of the service manager answered. */
export interface UnitCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one command of the service manager (`systemctl`, `launchctl`). */
export interface UnitCommandRunner {
  run(argv: ReadonlyArray<string>): UnitCommandResult;
}

/** How long one command of the service manager may take. */
const UNIT_COMMAND_TIMEOUT_MS = 30_000;

/** This machine's service manager, by the program's name on PATH. */
export const SYSTEM_UNIT_RUNNER: UnitCommandRunner = Object.freeze({
  run(argv: ReadonlyArray<string>): UnitCommandResult {
    try {
      const r = Bun.spawnSync({
        cmd: [...argv],
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: UNIT_COMMAND_TIMEOUT_MS,
      });
      return {
        exitCode: r.exitCode ?? 1,
        stdout: r.stdout?.toString() ?? "",
        stderr: r.stderr?.toString() ?? "",
      };
    } catch (err) {
      // The program is not there: the manager does not answer.
      return {
        exitCode: 127,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
      };
    }
  },
});

/** Whether the machine needs the service, and why. */
export interface PulseWatchNeed {
  readonly need: "yes" | "no" | "unknown";
  readonly reason: string;
}

/** What {@link keepPulseWatchUnit} takes: every fact of the machine it acts on. */
export interface PulseWatchUnitInput {
  readonly dirs: PlatformDirsEnv;
  readonly need: PulseWatchNeed;
  /** The installed `o2b` command, `null` when none was found. */
  readonly command: string | null;
  /** The machine config the service reads. */
  readonly configPath: string;
  /** The folder of the runtime the installer runs under, put first on the unit's PATH; `null` for none. */
  readonly runtimeDir: string | null;
  /** The user's id, for the launchd domain; `null` where there is none. */
  readonly uid: number | null;
  readonly runner: UnitCommandRunner;
  /** Report what would be done, write nothing and run nothing. */
  readonly dryRun: boolean;
  /**
   * Whether the service answers for the store after the unit started it,
   * within a short bounded wait (its fresh state file names a live
   * process); asked only after the manager was told to start it.
   */
  readonly serviceAnswers: () => boolean;
}

/** What the step did. */
export type PulseWatchUnitAction =
  | "installed"
  | "updated"
  | "kept"
  | "removed"
  | "left"
  | "none"
  | "would-install"
  | "would-update"
  | "would-remove"
  | "unavailable"
  | "unsupported"
  | "no-command"
  | "config-path"
  /** An existing unit serves another store than this machine config's: left as it is. */
  | "other-store"
  /** An existing unit whose store, or this update's, cannot be established: left as it is. */
  | "store-unknown"
  | "failed";

/** The step's outcome: one line of the run. */
export interface PulseWatchUnitResult {
  readonly action: PulseWatchUnitAction;
  readonly kind: PulseWatchUnitPlace["kind"] | null;
  readonly path: string | null;
  /** The sentence the run prints after `pulse watch service: `. */
  readonly detail: string;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** The words after the installed command. */
const WATCH_ARGS = ["brain", "pulse", "watch"] as const;

/** The system folders after the runtime's on the unit's PATH. */
const SYSTEM_PATH: Readonly<Record<string, ReadonlyArray<string>>> = Object.freeze({
  linux: ["/usr/local/bin", "/usr/bin", "/bin"],
  darwin: ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"],
});

/** The PATH of a unit: the folder of the runtime, then the system's. */
export function unitPath(platform: string, runtimeDir: string | null): string {
  const system = SYSTEM_PATH[platform] ?? [];
  const first = runtimeDir === null || system.includes(runtimeDir) ? [] : [runtimeDir];
  return [...first, ...system].join(":");
}

/**
 * One word of a systemd setting in double quotes (systemd.syntax(7)
 * "Quoting": C escapes, so a backslash and a double quote are escaped;
 * systemd.unit(5) "Specifiers": `%` is doubled, since `ExecStart=` and
 * `Environment=` both expand specifiers). `ExecStart=` also expands
 * variables, so a `$` is doubled there (systemd.service(5) "Command
 * lines"); in `Environment=` a `$` has no special meaning (systemd.exec(5))
 * and stays as it is.
 */
function systemdQuoted(word: string, setting: "exec" | "environment"): string {
  const escaped = word.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%");
  return `"${setting === "exec" ? escaped.replace(/\$/g, "$$$$") : escaped}"`;
}

/** The location variables a unit carries beside the machine config's path. */
type UnitEnvironment = Readonly<Record<string, string>>;

/** The systemd user unit's text. Pure. */
export function renderPulseWatchSystemdUnit(input: {
  readonly command: string;
  readonly configPath: string;
  readonly runtimeDir: string | null;
  readonly environment: UnitEnvironment;
}): string {
  const assign = (name: string, value: string): string =>
    `Environment=${systemdQuoted(`${name}=${value}`, "environment")}`;
  return [
    "# Kept by Open Second Brain (`o2b install --apply`, `o2b update`); edits are overwritten.",
    "# `o2b uninstall --apply-local` removes it.",
    "[Unit]",
    "Description=Open Second Brain pulse board watch service",
    "",
    "[Service]",
    "Type=simple",
    `ExecStart=${systemdQuoted(input.command, "exec")} ${WATCH_ARGS.join(" ")}`,
    assign("OPEN_SECOND_BRAIN_CONFIG", input.configPath),
    ...Object.entries(input.environment).map(([name, value]) => assign(name, value)),
    assign("PATH", unitPath("linux", input.runtimeDir)),
    "Restart=on-failure",
    "RestartSec=10",
    // A start that fails on its configuration is not restarted.
    `RestartPreventExitStatus=${PULSE_WATCH_CONFIG_EXIT}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/** `text` as character data of a property list. */
export function xmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** One string element of a property list. */
const s = (value: string): string => `<string>${xmlText(value)}</string>`;

/** The launchd agent's text. Pure. */
export function renderPulseWatchLaunchdAgent(input: {
  readonly label: string;
  readonly command: string;
  readonly configPath: string;
  readonly runtimeDir: string | null;
  readonly environment: UnitEnvironment;
}): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Kept by Open Second Brain (`o2b install --apply`, `o2b update`); edits are overwritten.",
    "     `o2b uninstall --apply-local` removes it. -->",
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  ${s(input.label)}`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...[input.command, ...WATCH_ARGS].map((word) => `    ${s(word)}`),
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>OPEN_SECOND_BRAIN_CONFIG</key>",
    `    ${s(input.configPath)}`,
    ...Object.entries(input.environment).flatMap(([name, value]) => [
      `    <key>${xmlText(name)}</key>`,
      `    ${s(value)}`,
    ]),
    "    <key>PATH</key>",
    `    ${s(unitPath("darwin", input.runtimeDir))}`,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <dict>",
    "    <key>SuccessfulExit</key>",
    "    <false/>",
    "  </dict>",
    // A start that fails, on its configuration or otherwise, comes back at most once a minute.
    "  <key>ThrottleInterval</key>",
    "  <integer>60</integer>",
    "  <key>ProcessType</key>",
    "  <string>Background</string>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

const firstLine = (text: string): string => text.trim().split("\n")[0]?.trim() ?? "";

const kindLabel = (place: PulseWatchUnitPlace): string =>
  place.kind === "systemd" ? "systemd user unit" : "launchd agent";

/** The service manager of `place`, as commands of `runner`. */
interface Manager {
  /** Whether the manager answers for this user. */
  available(): boolean;
  /** After the unit's file was written: start it at login and run it now. */
  load(): UnitCommandResult | null;
  /** The file is unchanged: make sure it is enabled and runs. */
  keep(): UnitCommandResult | null;
  /** Before the file goes: stop it and stop starting it. */
  unload(): void;
  /** After the file went. */
  forget(): void;
  /** Why the service does not run, as the manager tells it; `null` when it tells nothing. */
  whyNotRunning(): string | null;
}

/** Why a service that exited with `code` does not run. */
function exitReason(code: number, journal: string): string | null {
  if (code === PULSE_WATCH_CONFIG_EXIT) {
    return (
      `it stopped on its configuration (exit ${code}: not on the brain store, an unreadable ` +
      `machine config, or a state file it cannot write)${journal}`
    );
  }
  return code === 0 ? null : `it exited with code ${code}${journal}`;
}

/** The first failed command of `argvs`, run in order until one fails; `null` when all succeeded. */
function runAll(
  runner: UnitCommandRunner,
  argvs: ReadonlyArray<ReadonlyArray<string>>,
): UnitCommandResult | null {
  for (const argv of argvs) {
    const result = runner.run(argv);
    if (result.exitCode !== 0) return { ...result, stdout: argv.join(" ") };
  }
  return null;
}

/** One command of the user's systemd service manager. */
const sc = (...args: string[]): string[] => ["systemctl", "--user", ...args];

function managerOf(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchUnitInput, "runner" | "uid">,
): Manager {
  const { runner } = input;
  if (place.kind === "systemd") {
    return {
      available: () => runner.run(sc("show-environment")).exitCode === 0,
      load: () =>
        runAll(runner, [sc("daemon-reload"), sc("enable", place.name), sc("restart", place.name)]),
      keep: () => runAll(runner, [sc("enable", "--now", place.name)]),
      unload: () => {
        runner.run(sc("disable", "--now", place.name));
      },
      forget: () => {
        runner.run(sc("daemon-reload"));
      },
      whyNotRunning: () => {
        const shown = runner.run(
          sc("show", "-p", "ActiveState", "-p", "ExecMainStatus", place.name),
        );
        if (shown.exitCode !== 0) return null;
        const status = Number(/^ExecMainStatus=(\d+)$/m.exec(shown.stdout)?.[1] ?? "0");
        const journal = `; see \`journalctl --user -u ${place.name}\``;
        const byExit = exitReason(status, journal);
        if (byExit !== null) return byExit;
        return /^ActiveState=failed$/m.test(shown.stdout) ? `the unit failed${journal}` : null;
      },
    };
  }
  const domain = `gui/${input.uid ?? ""}`;
  const service = `${domain}/${place.name}`;
  const load = (): UnitCommandResult | null => {
    // An earlier copy is unloaded first: a loaded agent is not read again.
    runner.run(["launchctl", "bootout", service]);
    return runAll(runner, [
      ["launchctl", "enable", service],
      ["launchctl", "bootstrap", domain, place.path],
    ]);
  };
  return {
    available: () =>
      input.uid !== null && runner.run(["launchctl", "print", domain]).exitCode === 0,
    load,
    keep: () => {
      if (runner.run(["launchctl", "print", service]).exitCode === 0) return null;
      return runAll(runner, [
        ["launchctl", "enable", service],
        ["launchctl", "bootstrap", domain, place.path],
      ]);
    },
    unload: () => {
      runner.run(["launchctl", "bootout", service]);
    },
    forget: () => undefined,
    whyNotRunning: () => {
      const shown = runner.run(["launchctl", "print", service]);
      if (shown.exitCode !== 0) return null;
      const code = Number(/last exit code = (\d+)/.exec(shown.stdout)?.[1] ?? "0");
      return exitReason(code, `; see \`launchctl print ${service}\``);
    },
  };
}

const NO_MANAGER: Readonly<Record<PulseWatchUnitPlace["kind"], string>> = Object.freeze({
  systemd:
    "no unit: this machine's systemd user service manager does not answer; run " +
    "`o2b brain pulse watch` yourself, or let a session start it",
  launchd:
    "no agent: launchd has no domain for this user here (no login session); run " +
    "`o2b brain pulse watch` yourself, or let a session start it",
});

/**
 * Keep the unit of the watch service on the machine `input.dirs` names
 * (see the module docblock). Writes only the unit's file and runs only the
 * commands of `input.runner`; never throws for a file or a command, whose
 * failure is the outcome `failed`.
 */
export function keepPulseWatchUnit(input: PulseWatchUnitInput): PulseWatchUnitResult {
  const place = pulseWatchUnitPlace(input.dirs);
  if (place === null) {
    return {
      action: "unsupported",
      kind: null,
      path: null,
      detail:
        "no unit on this system; to keep the service running, start `o2b brain pulse watch` " +
        "from a scheduled task (see the Windows recipe in docs/cli-reference.md)",
    };
  }
  const label = kindLabel(place);
  const at = (action: PulseWatchUnitAction, detail: string): PulseWatchUnitResult => ({
    action,
    kind: place.kind,
    path: place.path,
    detail,
  });
  const need: PulseWatchNeed = pulseWatchAutoOff(input.dirs.env)
    ? { need: "no", reason: `${PULSE_WATCH_AUTO_ENV} is false on this machine` }
    : input.need;
  const present = isFile(place.path);
  const manager = managerOf(place, input);

  if (need.need === "unknown") {
    return present
      ? at("left", `the ${label} ${place.path} is left as it is (${need.reason})`)
      : at("none", `no unit yet (${need.reason})`);
  }

  if (need.need === "no") {
    if (!present) return at("none", `no unit (${need.reason})`);
    if (input.dryRun) return at("would-remove", `would remove the ${label} ${place.path}`);
    const answers = manager.available();
    if (answers) manager.unload();
    try {
      rmSync(place.path, { force: true });
      // With no manager to ask, its enable link goes by its path: no dangling link stays.
      const link = pulseWatchUnitWantsLink(place);
      if (!answers && link !== null) rmSync(link, { force: true });
    } catch (err) {
      return at(
        "failed",
        `the ${label} ${place.path} could not be removed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (answers) manager.forget();
    return at("removed", `removed the ${label} ${place.path} (${need.reason})`);
  }

  if (input.command === null) {
    return at(
      "no-command",
      "no unit: no installed `o2b` command was found on PATH or in ~/.local/bin; run " +
        "`o2b install-cli` and run this again",
    );
  }
  // A unit line holds no control character: such a path cannot be named.
  if (holdsControlCharacter(input.configPath)) {
    return at(
      "config-path",
      `no unit: the unit cannot name this machine config path, which holds a control ` +
        `character: ${JSON.stringify(input.configPath)}`,
    );
  }
  if (holdsControlCharacter(input.command) || holdsControlCharacter(input.runtimeDir ?? "")) {
    return at(
      "config-path",
      `no unit: the unit cannot name the installed command ${JSON.stringify(input.command)}, ` +
        "whose path holds a control character",
    );
  }
  const environment = pulseWatchUnitEnvironment(input.dirs);
  const text =
    place.kind === "systemd"
      ? renderPulseWatchSystemdUnit({
          command: input.command,
          configPath: input.configPath,
          runtimeDir: input.runtimeDir,
          environment,
        })
      : renderPulseWatchLaunchdAgent({
          label: place.name,
          command: input.command,
          configPath: input.configPath,
          runtimeDir: input.runtimeDir,
          environment,
        });
  const current = present ? readText(place.path) : null;
  const changed = current !== text;
  if (input.dryRun) {
    if (!changed) return at("kept", `the ${label} ${place.path} is current (${need.reason})`);
    return current === null
      ? at("would-install", `would install the ${label} ${place.path} (${need.reason})`)
      : at("would-update", `would rewrite the ${label} ${place.path}`);
  }
  if (!manager.available()) return at("unavailable", NO_MANAGER[place.kind]);

  /** "not running yet", with the manager's reason when it gives one. */
  const notYet = (): string => {
    const why = manager.whyNotRunning();
    return why === null ? "not running yet" : `not running yet: ${why}`;
  };

  if (!changed) {
    const failed = manager.keep();
    if (failed !== null) {
      return at(
        "failed",
        `the ${label} ${place.path} is in place, but \`${failed.stdout}\` failed: ` +
          firstLine(failed.stderr),
      );
    }
    return input.serviceAnswers()
      ? at("kept", `the ${label} ${place.path} is kept and runs (${need.reason})`)
      : at("kept", `the ${label} ${place.path} is kept (${need.reason}); ${notYet()}`);
  }
  try {
    mkdirSync(dirname(place.path), { recursive: true });
    atomicWriteText(place.path, text);
  } catch (err) {
    return at(
      "failed",
      `the ${label} ${place.path} could not be written: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const failed = manager.load();
  if (failed !== null) {
    return at(
      "failed",
      `the ${label} ${place.path} is written, but \`${failed.stdout}\` failed: ` +
        firstLine(failed.stderr),
    );
  }
  // "Runs" only once the service answered: a manager returns as soon as it spawned it.
  const answered = input.serviceAnswers();
  if (current === null) {
    return at(
      "installed",
      answered
        ? `installed the ${label} ${place.path} (${need.reason}); it starts at login and runs now`
        : `installed the ${label} ${place.path} (${need.reason}); it starts at login; ${notYet()}`,
    );
  }
  return at(
    "updated",
    answered
      ? `rewrote the ${label} ${place.path} and restarted the service`
      : `rewrote the ${label} ${place.path}; ${notYet()}`,
  );
}

// ---------------------------------------------------------------------------
// An older running service (change stale-session-after-update, design D7.6)
// ---------------------------------------------------------------------------

/** What `o2b update` did with the running watch service. */
export type PulseWatchRestartAction =
  /** No service runs for the store. */
  | "none"
  /** The service runs this update's version: left. */
  | "current"
  /** The service runs a newer version, or one that is no version: never touched. */
  | "newer"
  /** An older service that no unit of this product runs for this user: left, with what the owner can run. */
  | "detached"
  /** The unit is not active, or runs another process than this store's service: left, with what the owner can run. */
  | "not-the-unit"
  | "would-restart"
  /** The unit was restarted and the new state names this update's version. */
  | "restarted"
  /** The unit was restarted, but no new service of this update's version answered. */
  | "did-not-take"
  /** A command of the service manager failed. */
  | "failed";

/** The outcome of {@link restartOlderPulseWatch}: one line of the run. */
export interface PulseWatchRestart {
  readonly action: PulseWatchRestartAction;
  /** The version the running service named, `null` when it named none or none runs. */
  readonly version: string | null;
  /** The sentence the run prints after `pulse watch service: `. */
  readonly detail: string;
}

/** What {@link restartOlderPulseWatch} takes: the machine's facts and its service manager. */
export interface PulseWatchRestartInput {
  /** The store whose service is looked at. */
  readonly store: Pick<StoreHandle, "deviceStateDir">;
  readonly dirs: PlatformDirsEnv;
  readonly runner: UnitCommandRunner;
  /** The user's id, for the launchd domain; `null` where there is none. */
  readonly uid: number | null;
  /** The version this update installs: its own. */
  readonly running: string;
  /** Report what would be done, run nothing. */
  readonly dryRun: boolean;
  /** How long to wait, after a restart, for the new service's state to name a new process. */
  readonly answerWaitMs: number;
}

/** What the service manager says of the unit: whether it is loaded and active, and its main process. */
interface UnitMain {
  readonly loaded: boolean;
  readonly active: boolean;
  readonly pid: number | null;
}

/** The unit's state as `systemctl --user show` or `launchctl print` tells it; `null` when the manager does not answer. */
function unitMainOf(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchRestartInput, "runner" | "uid">,
): UnitMain | null {
  if (place.kind === "systemd") {
    const shown = input.runner.run(sc("show", "-p", "ActiveState", "-p", "MainPID", place.name));
    if (shown.exitCode !== 0) return null;
    const pid = Number(/^MainPID=(\d+)$/m.exec(shown.stdout)?.[1] ?? "0");
    return {
      loaded: true,
      active: /^ActiveState=active$/m.test(shown.stdout),
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
    };
  }
  if (input.uid === null) return null;
  const shown = input.runner.run(["launchctl", "print", `gui/${input.uid}/${place.name}`]);
  // Not loaded: launchd knows no such service.
  if (shown.exitCode !== 0) return { loaded: false, active: false, pid: null };
  const pid = Number(/^\s*pid = (\d+)$/m.exec(shown.stdout)?.[1] ?? "0");
  return {
    loaded: true,
    active: /^\s*state = running$/m.test(shown.stdout),
    pid: Number.isInteger(pid) && pid > 0 ? pid : null,
  };
}

/**
 * The command that starts the unit again, as the owner types it: on macOS
 * an agent that is not loaded is bootstrapped, a loaded one kickstarted.
 */
function restartCommandOf(place: PulseWatchUnitPlace, uid: number | null, loaded: boolean): string {
  if (place.kind === "systemd") return `systemctl --user restart ${place.name}`;
  const domain = `gui/${uid ?? "<uid>"}`;
  return loaded
    ? `launchctl kickstart -k ${domain}/${place.name}`
    : `launchctl bootstrap ${domain} ${place.path}`;
}

/** The command that stops a process by its id, as the owner types it on `platform`. */
function stopCommandOf(platform: string, pid: number): string {
  return platform === "win32" ? `Stop-Process -Id ${pid}` : `kill ${pid}`;
}

/**
 * Restart the unit through its manager: on Linux `systemctl --user
 * restart`; on macOS the agent booted out, enabled and bootstrapped again,
 * and, when a step after the stop fails, loaded once more. `null` when it
 * went through, else the failed command with its error and, on macOS, what
 * the second load did.
 */
function restartUnit(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchRestartInput, "runner" | "uid">,
): { readonly command: string; readonly error: string; readonly again: string | null } | null {
  const { runner } = input;
  if (place.kind === "systemd") {
    const failed = runAll(runner, [sc("restart", place.name)]);
    return failed === null
      ? null
      : { command: failed.stdout, error: firstLine(failed.stderr), again: null };
  }
  const domain = `gui/${input.uid ?? ""}`;
  const service = `${domain}/${place.name}`;
  const loadSteps = [
    ["launchctl", "enable", service],
    ["launchctl", "bootstrap", domain, place.path],
  ];
  const stopped = runner.run(["launchctl", "bootout", service]);
  if (stopped.exitCode !== 0) {
    return {
      command: `launchctl bootout ${service}`,
      error: firstLine(stopped.stderr),
      again: null,
    };
  }
  const failed = runAll(runner, loadSteps);
  if (failed === null) return null;
  // The service is stopped now: one more load, so it does not stay stopped.
  const again = runAll(runner, loadSteps);
  return {
    command: failed.stdout,
    error: firstLine(failed.stderr),
    again:
      again === null
        ? "a second load went through"
        : `a second load failed too (\`${again.stdout}\`)`,
  };
}

/** The service's state once it names another process than `pid`, or the last one read when the wait ends. */
function stateAfterRestart(
  store: Pick<StoreHandle, "deviceStateDir">,
  pid: number,
  waitMs: number,
): PulseWatchState | null {
  const end = Date.now() + waitMs;
  for (;;) {
    const state = runningPulseWatch(store);
    if (state !== null && state.pid !== pid) return state;
    if (Date.now() >= end) return state;
    Bun.sleepSync(100);
  }
}

/**
 * Replace an older watch service its unit runs (design D7.6). The step
 * acts only when every one of these holds: a unit of this product exists
 * for this user (its file); the manager reports the unit active with a
 * main process; that process is the one the watch state of this store
 * names; and the state's version is older than this update's (a state
 * with no version, of 2.3.0 or earlier, counts as older; an equal or newer
 * version, or one that is no version, is never touched). It then restarts
 * the unit (on macOS a failure after the stop is followed by one more
 * load) and reads the state again: `restarted` only when a new process
 * answers naming this update's version, else `did-not-take` with the
 * command to run. In every other case it runs nothing but the manager's
 * read of the unit and says what it found and what the owner can run. A
 * dry run asks the manager nothing. Never throws for a command, whose
 * failure is the outcome `failed`.
 */
export function restartOlderPulseWatch(input: PulseWatchRestartInput): PulseWatchRestart {
  const state = runningPulseWatch(input.store);
  if (state === null) return { action: "none", version: null, detail: "no service runs" };
  const version = typeof state.version === "string" ? state.version : null;
  const order = version === null ? -1 : compareVersions(version, input.running);
  if (order === 0) {
    return {
      action: "current",
      version,
      detail: `the running service is ${version}; left as it is`,
    };
  }
  if (order === null || order > 0) {
    return {
      action: "newer",
      version,
      detail:
        `the running service is ${version}, not older than this update's ${input.running}; ` +
        "left as it is, nothing to run",
    };
  }
  const ran = version ?? `a version before ${input.running}`;
  const stop = stopCommandOf(input.dirs.platform, state.pid);
  const place = pulseWatchUnitPlace(input.dirs);
  if (place === null || !isFile(place.path)) {
    return {
      action: "detached",
      version,
      detail:
        `a service of ${ran} runs (pid ${state.pid}) and no unit of Open Second Brain runs it ` +
        `for this user; left as it is: stop it with \`${stop}\`, and the next session start ` +
        `starts ${input.running}`,
    };
  }
  const label = kindLabel(place);
  if (input.dryRun) {
    return {
      action: "would-restart",
      version,
      detail:
        `would restart the ${label} ${place.path} if it runs the service of ${ran} ` +
        `(pid ${state.pid})`,
    };
  }
  const main = unitMainOf(place, input);
  const restart = restartCommandOf(place, input.uid, main?.loaded ?? true);
  if (main === null || !main.active || main.pid === null) {
    return {
      action: "not-the-unit",
      version,
      detail:
        `a service of ${ran} runs (pid ${state.pid}), but the ${label} ${place.path} is not ` +
        `active; left as it is: stop it with \`${stop}\`, then start the unit with \`${restart}\``,
    };
  }
  if (main.pid !== state.pid) {
    return {
      action: "not-the-unit",
      version,
      detail:
        `the ${label} ${place.path} runs pid ${main.pid}, but this store's service of ${ran} is ` +
        `pid ${state.pid}; left as it is: stop it with \`${stop}\`, and when the unit serves ` +
        `this store, restart it with \`${restart}\``,
    };
  }
  const failed = restartUnit(place, input);
  if (failed !== null) {
    const after = unitMainOf(place, input);
    const runs = after !== null && after.active && after.pid !== null;
    const start = restartCommandOf(place, input.uid, after?.loaded ?? true);
    return {
      action: "failed",
      version,
      detail:
        `the ${label} ${place.path} ran the service of ${ran}, but \`${failed.command}\` ` +
        `failed: ${failed.error}${failed.again === null ? "" : `; ${failed.again}`}; the service ` +
        (runs ? "is running" : `is not running: start it with \`${start}\``),
    };
  }
  const now = stateAfterRestart(input.store, state.pid, input.answerWaitMs);
  if (now !== null && now.pid !== state.pid && now.version === input.running) {
    return {
      action: "restarted",
      version,
      detail:
        `restarted the ${label} ${place.path}; its service ran ${ran} and now runs ` +
        `${input.running} (pid ${now.pid})`,
    };
  }
  const found =
    now === null
      ? "no service answers"
      : now.pid === state.pid
        ? `the service of ${ran} (pid ${now.pid}) still runs`
        : `the service runs ${now.version ?? "a version before 2.3.1"} (pid ${now.pid})`;
  return {
    action: "did-not-take",
    version,
    detail:
      `restarted the ${label} ${place.path}, but the restart did not take: ${found}; run ` +
      `\`${restart}\`, then \`o2b brain pulse watch status\``,
  };
}

/** The line a run prints for the outcome of {@link restartOlderPulseWatch}. */
export function describePulseWatchRestart(result: PulseWatchRestart): string {
  return `pulse watch service: ${result.detail}`;
}

/** How long `o2b update` waits for a restarted service to answer. */
const RESTART_ANSWER_WAIT_MS = 10_000;

// ---------------------------------------------------------------------------
// This machine
// ---------------------------------------------------------------------------

/**
 * Whether this machine needs the watch service (design D10.1): on the
 * brain store, and serving the web page (`pulse_web`, on by default) or
 * writing the Markdown page (the writer role of the `settings` stream).
 * A writer role that cannot be read whole while the page is off is
 * `unknown`. Never throws.
 */
export async function pulseWatchNeedOf(configPath: string): Promise<PulseWatchNeed> {
  const opened = openPulseStore(configPath, { deviceId: readDeviceId });
  if (opened.store === null) {
    return { need: "no", reason: "this machine is not on the brain store" };
  }
  let web = true;
  try {
    web = readPulseWebSettings(configPath).enabled;
  } catch {
    // an unreadable config: the default
  }
  if (web) return { need: "yes", reason: "this machine serves the web page (pulse_web)" };
  let writer: boolean | null = null;
  try {
    const { openTopics } = await import("../../core/topics/index.ts");
    const { foldViewWriter } = await openTopics().viewWriter();
    const { pulseViewWriterRole } = await openPulse().board();
    writer = pulseViewWriterRole(opened.store, {
      viewWriterOf: (records) => foldViewWriter(records).writer,
    });
  } catch {
    writer = null;
  }
  if (writer === true) return { need: "yes", reason: "this machine writes the Markdown page" };
  if (writer === null) {
    return { need: "unknown", reason: "the writer role cannot be read whole now" };
  }
  return { need: "no", reason: "this machine writes no Markdown page and pulse_web is off" };
}

// src/cli/install/pulse-watch-unit.ts -> repo root
const CHECKOUT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function insideCheckout(path: string): boolean {
  const rel = relative(CHECKOUT_ROOT, resolve(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The installed `o2b` command of `dirs`' machine: the first one on PATH
 * that is not a path of this checkout, else the CLI link in
 * `~/.local/bin` (`o2b install-cli`); `null` when neither is there.
 */
export function installedO2bCommand(dirs: PlatformDirsEnv): string | null {
  const found = Bun.which("o2b", { PATH: dirs.env["PATH"] ?? "" });
  if (found !== null && isAbsolute(found) && !insideCheckout(found)) return found;
  const link = join(userBinDir(dirs), "o2b");
  return existsSync(link) && isFile(link) ? link : null;
}

/** The folder of the runtime this process runs under, when it is Bun at an absolute path. */
export function runtimeDirOf(): string | null {
  return typeof process.versions["bun"] === "string" && isAbsolute(process.execPath)
    ? dirname(process.execPath)
    : null;
}

// ---------------------------------------------------------------------------
// Both steps of `o2b update`, with what the existing unit serves
// ---------------------------------------------------------------------------

/** The marker line of a unit this product wrote. */
const OWN_MARKER = "Kept by Open Second Brain";

/** A unit's own recorded environment, or why it cannot be read from the unit. */
type UnitFacts =
  | { readonly environment: Readonly<Record<string, string>> }
  | { readonly unknown: string };

/** The sections of a systemd unit this product writes. */
const OWN_SYSTEMD_SECTIONS: ReadonlySet<string> = new Set(["[Unit]", "[Service]", "[Install]"]);

/** The settings of a systemd unit this product writes; any other one may change what its service reads. */
const OWN_SYSTEMD_SETTINGS: ReadonlySet<string> = new Set([
  "Description",
  "Type",
  "ExecStart",
  "Environment",
  "Restart",
  "RestartSec",
  "RestartPreventExitStatus",
  "WantedBy",
]);

/** The keys of a launchd agent this product writes, the names in `EnvironmentVariables` aside. */
const OWN_LAUNCHD_KEYS: ReadonlySet<string> = new Set([
  "Label",
  "ProgramArguments",
  "EnvironmentVariables",
  "RunAtLoad",
  "KeepAlive",
  "SuccessfulExit",
  "ThrottleInterval",
  "ProcessType",
]);

/** A name a process environment can carry. */
const ENVIRONMENT_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** A string of a property list, unescaped as {@link xmlText} escaped it. */
function xmlUnescaped(text: string): string {
  return text
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");
}

/** Unknown facts: the unit carries `what`, which this product does not write. */
const refused = (what: string): UnitFacts => ({
  unknown: `it carries ${what} Open Second Brain does not write`,
});

/**
 * The environment a systemd unit records (closure review of the asks,
 * second round, finding 6). Each line is read as systemd reads it: a
 * comment, a section, or a setting whose name and value may have spaces
 * around `=`. Only what this product writes is understood: its three
 * sections, its eight settings, one `ExecStart` of a quoted command and
 * `brain pulse watch`, and each `Environment` as one double-quoted
 * `NAME=value`, unescaped as {@link systemdQuoted} escaped it. Anything
 * else (another setting such as `EnvironmentFile` or `WorkingDirectory`,
 * another section, a continued line, an unquoted or multiple assignment,
 * a specifier such as `%h`, another command, a drop-in folder beside the
 * unit or for every service) makes the facts unknown: the update cannot
 * tell what the service reads.
 */
function systemdFacts(text: string, place: PulseWatchUnitPlace): UnitFacts {
  for (const dropIn of [`${place.path}.d`, join(dirname(place.path), "service.d")]) {
    if (existsSync(dropIn)) return { unknown: `it has drop-in settings in ${dropIn}` };
  }
  const environment: Record<string, string> = {};
  let watch = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.endsWith("\\")) return refused("a line continued on the next one, which");
    if (line.startsWith("[")) {
      if (!OWN_SYSTEMD_SECTIONS.has(line)) return refused(`a section (${line})`);
      continue;
    }
    const setting = /^([A-Za-z][A-Za-z0-9]*)\s*=\s*(.*)$/u.exec(line);
    if (setting === null) return refused("a line");
    const [, name, value] = setting as unknown as [string, string, string];
    if (!OWN_SYSTEMD_SETTINGS.has(name)) {
      return { unknown: `it carries a setting Open Second Brain does not write (${name}=)` };
    }
    if (name === "ExecStart") {
      if (watch || !/^"(?:[^"\\]|\\.)*" brain pulse watch$/u.test(value)) {
        return { unknown: "its command is not the watch service's" };
      }
      watch = true;
      continue;
    }
    if (name !== "Environment") continue;
    const quoted = /^"((?:[^"\\]|\\.)*)"$/u.exec(value)?.[1];
    // A specifier (`%h`, `%u`) would be expanded by systemd: only `%%` is this product's.
    if (quoted === undefined || quoted.replace(/%%/gu, "").includes("%")) {
      return refused("an environment setting");
    }
    const assigned = quoted.replace(/\\(.)/gu, "$1").replace(/%%/gu, "%");
    const eq = assigned.indexOf("=");
    if (eq <= 0 || !ENVIRONMENT_NAME_RE.test(assigned.slice(0, eq))) {
      return refused("an environment setting");
    }
    environment[assigned.slice(0, eq)] = assigned.slice(eq + 1);
  }
  return watch ? { environment } : { unknown: "it starts no watch service" };
}

/**
 * The environment a launchd agent records in `EnvironmentVariables`. Only
 * what this product writes is understood: its keys, a program of one
 * command and `brain pulse watch`, and string values in the environment;
 * another key, a value of another type there, or an XML form this product
 * never writes (a character reference, a CDATA section, an entity) makes
 * the facts unknown.
 */
function launchdFacts(text: string): UnitFacts {
  if (/&#|<!\[CDATA\[|<!ENTITY/u.test(text)) {
    return { unknown: "it carries an XML form Open Second Brain does not write" };
  }
  const block = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/u.exec(text);
  if (block === null) return { unknown: "it names no environment" };
  const outside = text.replace(block[0], "");
  for (const key of outside.matchAll(/<key>([^<]*)<\/key>/gu)) {
    if (!OWN_LAUNCHD_KEYS.has(key[1]!)) {
      return { unknown: `it carries a setting Open Second Brain does not write (${key[1]})` };
    }
  }
  const args = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/u.exec(text)?.[1] ?? "";
  const words = [...args.matchAll(/<string>([^<]*)<\/string>/gu)].map((m) => xmlUnescaped(m[1]!));
  if (words.length !== WATCH_ARGS.length + 1 || words.slice(1).join(" ") !== WATCH_ARGS.join(" ")) {
    return { unknown: "its command is not the watch service's" };
  }
  const PAIR = /\s*<key>([^<]+)<\/key>\s*<string>([^<]*)<\/string>\s*/gu;
  if (block[1]!.replace(PAIR, "") !== "") {
    return { unknown: "it carries an environment entry Open Second Brain does not write" };
  }
  const environment: Record<string, string> = {};
  for (const m of block[1]!.matchAll(PAIR)) {
    environment[xmlUnescaped(m[1]!)] = xmlUnescaped(m[2]!);
  }
  return { environment };
}

/** `value` with a leading `~` or `~/` expanded against `home`. */
function homeExpanded(value: string, home: string): string {
  if (value === "~") return home;
  return value.startsWith("~/") ? join(home, value.slice(2)) : value;
}

/** What a unit's own facts say of the store its service serves. */
export type UnitStore = { readonly root: string } | { readonly unknown: string };

/**
 * The store an existing unit of this product serves, resolved from the
 * unit's own recorded facts and never from the environment of the run
 * that asks (closure review of the asks, findings 1 and 3): the
 * environment its file records, with the home its manager gives it; the
 * machine config its file names; and the vault its service resolves as
 * every command does: its own `VAULT_DIR`, else a pointer file of the
 * folder its manager starts it in (the home for a systemd user unit, `/`
 * for a launchd agent) or above, else the config's profile or vault. A
 * vault-local default store so resolves the same way for the unit as for
 * this update. Unknown, with the reason, when the text is no unit of this
 * product, carries a setting this product does not write, names no
 * machine config, or that config is gone or cannot be read.
 */
export function unitStoreOf(
  text: string,
  place: PulseWatchUnitPlace,
  dirs: PlatformDirsEnv,
): UnitStore {
  if (!text.includes(OWN_MARKER)) return { unknown: "it is not a unit Open Second Brain wrote" };
  // The folder its manager starts it in: where its process resolves every relative path.
  const start = place.kind === "systemd" ? dirs.home : "/";
  if (!posix.isAbsolute(start)) {
    return { unknown: "the folder its service manager starts it in cannot be known" };
  }
  const facts = place.kind === "systemd" ? systemdFacts(text, place) : launchdFacts(text);
  if ("unknown" in facts) return facts;
  /** `value` as its process reads it: `~` expanded (with `tilde`), then anchored at `start`. */
  const at = (value: string, tilde: boolean): string => {
    const expanded = tilde ? homeExpanded(value, dirs.home) : value;
    return posix.isAbsolute(expanded) ? posix.normalize(expanded) : posix.resolve(start, expanded);
  };
  const env: Record<string, string> = { ...facts.environment };
  for (const name of [STORE_ROOT_ENV, "VAULT_DIR", "OPEN_SECOND_BRAIN_CONFIG"]) {
    if (env[name]) env[name] = at(env[name], true);
  }
  for (const name of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) {
    if (env[name]) env[name] = at(env[name], false);
  }
  const configPath = env["OPEN_SECOND_BRAIN_CONFIG"];
  if (configPath === undefined || configPath === "") {
    return { unknown: "it names no machine config" };
  }
  let discovery: ConfigDiscovery;
  try {
    discovery = discoverConfig(configPath);
  } catch {
    return { unknown: `its machine config ${configPath} cannot be read` };
  }
  if (!discovery.exists) return { unknown: `its machine config ${configPath} is gone` };
  try {
    // The vault its process resolves: its own `VAULT_DIR`, a pointer at or
    // above its start folder whose vault is a folder, then the config's.
    let vault: string | null = env["VAULT_DIR"] || null;
    if (vault === null) {
      const probe = findVaultPointer(start);
      const named = probe?.pointer?.vault ?? null;
      if (named !== null && isDirectory(at(named, false))) vault = at(named, true);
    }
    if (vault === null) {
      const configured = machineConfiguredVault(discovery);
      vault = configured === null ? null : at(configured, true);
    }
    return {
      root: resolveStoreRoot({
        platform: dirs.platform,
        home: dirs.home,
        env: { HOME: dirs.home, ...env },
        config: discovery.data,
        configPath,
        vault,
      }).root,
    };
  } catch (err) {
    return {
      unknown:
        "the store its service serves cannot be resolved: " +
        (err instanceof Error ? err.message : String(err)),
    };
  }
}

/** Whether two store roots are one folder: as written, or once links are resolved. */
function sameStoreRoot(a: string, b: string): boolean {
  if (resolve(a) === resolve(b)) return true;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/** What {@link pulseWatchUpkeep} takes: every fact of the machine both steps act on. */
export interface PulseWatchUpkeepInput {
  /** The store this update resolves; `null` when the machine is on no store. */
  readonly store: Pick<StoreHandle, "root" | "deviceStateDir"> | null;
  /** The machine config this update resolves the store from. */
  readonly configPath: string;
  readonly dirs: PlatformDirsEnv;
  readonly uid: number | null;
  readonly runner: UnitCommandRunner;
  /** The version this update installs: its own. */
  readonly running: string;
  readonly dryRun: boolean;
  /** Whether the machine needs the service ({@link pulseWatchNeedOf}). */
  readonly need: PulseWatchNeed;
  /** The installed `o2b` command (by default {@link installedO2bCommand}). */
  readonly command?: string | null;
  /** The folder of the runtime (by default this process's). */
  readonly runtimeDir?: string | null;
  /** Whether the service answers for the store after the unit started it (by default a bounded wait). */
  readonly serviceAnswers?: () => boolean;
  /** How long to wait for a restarted service to answer (default 10 s). */
  readonly answerWaitMs?: number;
}

/** What the two steps did: one line each. */
export interface PulseWatchUpkeep {
  readonly unit: PulseWatchUnitResult;
  readonly restart: PulseWatchRestart;
}

/**
 * The watch service's two steps of `o2b update` (design D7.6). An existing
 * unit is rewritten, restarted or removed only once the step has
 * established that it serves the same store as this update: the unit's
 * store from its own facts ({@link unitStoreOf}), this update's from
 * `input.store`. Then the unit's upkeep ({@link keepPulseWatchUnit}) runs,
 * then the restart of an older service ({@link restartOlderPulseWatch}),
 * which restarts the unit only when its main process is the one this
 * store's state names. Never throws for a file or a command.
 *
 * The decision table, in the order the step asks (closure review of the
 * asks, second round, finding 2); "left" changes nothing and asks the
 * manager no more:
 *
 * | The unit | Its store | What the manager says | This store's state | Outcome |
 * | --- | --- | --- | --- | --- |
 * | none | - | - | - | upkeep: installed while the machine needs it |
 * | present | not established (no store for this update, unreadable, not this product's, facts not understood) | not asked | - | left (`store-unknown`) |
 * | present | another store | not asked | - | left (`other-store`) |
 * | present | this store | not asked | names a newer service | left |
 * | present | this store | lookup fails | - | left |
 * | present | this store | stopped | - | upkeep: rewritten and started, or kept, or removed |
 * | present | this store | running, no main process | - | left |
 * | present | this store | running pid P | none running, unreadable or missing | left |
 * | present | this store | running pid P | names another pid | left; the restart step says which |
 * | present | this store | running pid P | names P | upkeep, then the restart of an older service |
 *
 * A dry run asks the manager nothing and reports what the upkeep would do
 * for a unit of this store.
 */
export function pulseWatchUpkeep(input: PulseWatchUpkeepInput): PulseWatchUpkeep {
  const place = pulseWatchUnitPlace(input.dirs);
  const store = input.store;
  const restartInput = (dryRun: boolean): PulseWatchRestartInput => ({
    store: store!,
    dirs: input.dirs,
    runner: input.runner,
    uid: input.uid,
    running: input.running,
    dryRun,
    answerWaitMs: input.answerWaitMs ?? RESTART_ANSWER_WAIT_MS,
  });
  if (place !== null && isFile(place.path)) {
    const label = kindLabel(place);
    const leave = (
      action: PulseWatchUnitAction,
      detail: string,
      restart: PulseWatchRestart = {
        action: "none",
        version: null,
        detail: "the unit is left as it is",
      },
    ): PulseWatchUpkeep => ({
      unit: { action, kind: place.kind, path: place.path, detail },
      restart,
    });
    // Ownership not established either way: nothing changes, and the line says why.
    const unknown = (why: string): PulseWatchUpkeep =>
      leave(
        "store-unknown",
        `the ${label} ${place.path} is left as it is: ${why}; to run a store's service under a ` +
          "unit on purpose, run `o2b install --target <host> --apply` with that store's machine " +
          "config",
      );
    if (store === null) {
      return unknown(
        "this update finds no brain store, so the store the unit serves cannot be compared with " +
          "this update's",
      );
    }
    const text = readText(place.path);
    if (text === null) return unknown("the unit cannot be read");
    const served = unitStoreOf(text, place, input.dirs);
    if ("unknown" in served) return unknown(served.unknown);
    if (!sameStoreRoot(served.root, store.root)) {
      return leave(
        "other-store",
        `the ${label} ${place.path} serves another store than the one this machine config ` +
          "names; left as it is: to run this store's service under a unit, run " +
          "`o2b install --target <host> --apply` with this machine config",
      );
    }
    // The version check before any change: a service newer than this update is never touched.
    const look = restartOlderPulseWatch(restartInput(true));
    if (look.action === "newer") {
      return leave(
        "left",
        `the ${label} ${place.path} is left as it is: its service runs ${look.version}, newer ` +
          `than this update's ${input.running}`,
      );
    }
    // A running unit is changed only with this store's state naming its main process.
    if (!input.dryRun) {
      const main = unitMainOf(place, input);
      if (main === null) {
        return leave(
          "left",
          `the ${label} ${place.path} is left as it is: the service manager does not say ` +
            "whether it runs",
        );
      }
      if (main.active) {
        const state = runningPulseWatch(store);
        if (main.pid === null) {
          return leave(
            "left",
            `the ${label} ${place.path} is left as it is: it runs, and the service manager ` +
              "names no main process of it",
          );
        }
        if (state === null) {
          return leave(
            "left",
            `the ${label} ${place.path} is left as it is: it runs pid ${main.pid}, and this ` +
              "store's watch state names no running service, so that process is not confirmed " +
              "as this store's",
          );
        }
        if (main.pid !== state.pid) {
          return leave(
            "left",
            `the ${label} ${place.path} is left as it is: it runs pid ${main.pid}, but this ` +
              `store's service is pid ${state.pid}`,
            restartOlderPulseWatch(restartInput(false)),
          );
        }
      }
    }
  }
  const unit = keepPulseWatchUnit({
    dirs: input.dirs,
    need: input.need,
    command: input.command === undefined ? null : input.command,
    configPath: resolve(input.configPath),
    runtimeDir: input.runtimeDir === undefined ? null : input.runtimeDir,
    uid: input.uid,
    runner: input.runner,
    dryRun: input.dryRun,
    serviceAnswers: input.serviceAnswers ?? (() => false),
  });
  if (store === null)
    return { unit, restart: { action: "none", version: null, detail: "no service runs" } };
  return { unit, restart: restartOlderPulseWatch(restartInput(input.dryRun)) };
}

/**
 * Both steps on this machine, as `o2b update` runs them: the store of the
 * machine config at `configPath`, this machine's folders, service manager
 * and installed command. Never throws.
 */
export async function pulseWatchUpkeepOnMachine(options: {
  readonly configPath: string;
  readonly dryRun: boolean;
  readonly running: string;
}): Promise<PulseWatchUpkeep> {
  try {
    const configPath = resolve(options.configPath);
    const dirs = processDirsEnv();
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    return pulseWatchUpkeep({
      store: openPulseStore(configPath, { deviceId: readDeviceId }).store,
      configPath,
      dirs,
      uid,
      runner: SYSTEM_UNIT_RUNNER,
      running: options.running,
      dryRun: options.dryRun,
      need: await pulseWatchNeedOf(configPath),
      command: installedO2bCommand(dirs),
      runtimeDir: runtimeDirOf(),
      serviceAnswers: () => serviceAnswersWithin(configPath, UNIT_ANSWER_WAIT_MS),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      unit: {
        action: "failed",
        kind: null,
        path: null,
        detail: `the unit could not be kept: ${detail}`,
      },
      restart: {
        action: "failed",
        version: null,
        detail: `the running service could not be looked at: ${detail}`,
      },
    };
  }
}

/** The step on this machine, with `need` (by default {@link pulseWatchNeedOf}). */
export async function pulseWatchUnitUpkeep(options: {
  readonly configPath: string;
  readonly dryRun: boolean;
  readonly need?: PulseWatchNeed;
}): Promise<PulseWatchUnitResult> {
  const need = options.need ?? (await pulseWatchNeedOf(options.configPath));
  return pulseWatchUnitStep({ ...options, need });
}

/** The step on this machine with a need already known. */
function pulseWatchUnitStep(options: {
  readonly configPath: string;
  readonly dryRun: boolean;
  readonly need: PulseWatchNeed;
}): PulseWatchUnitResult {
  const dirs = processDirsEnv();
  return keepPulseWatchUnit({
    dirs,
    need: options.need,
    command: installedO2bCommand(dirs),
    configPath: resolve(options.configPath),
    runtimeDir: runtimeDirOf(),
    uid: typeof process.getuid === "function" ? process.getuid() : null,
    runner: SYSTEM_UNIT_RUNNER,
    dryRun: options.dryRun,
    serviceAnswers: () => serviceAnswersWithin(options.configPath, UNIT_ANSWER_WAIT_MS),
  });
}

/** How long the installer waits for the service its unit started to answer. */
const UNIT_ANSWER_WAIT_MS = 3000;

/**
 * Whether a service answers for the store of the machine config at
 * `configPath` within `waitMs`: its fresh state file names a live process.
 * Never throws.
 */
function serviceAnswersWithin(configPath: string, waitMs: number): boolean {
  const opened = openPulseStore(configPath, { deviceId: readDeviceId });
  if (opened.store === null) return false;
  const end = Date.now() + waitMs;
  for (;;) {
    if (runningPulseWatch(opened.store) !== null) return true;
    if (Date.now() >= end) return false;
    Bun.sleepSync(100);
  }
}

/** What `o2b uninstall --apply-local` did with the watch service. */
export interface PulseWatchUninstall {
  /** The lines the run prints. */
  readonly lines: ReadonlyArray<string>;
  /**
   * The store's service still runs after the request to stop and the kill,
   * or a process that may be it runs and cannot be confirmed: the uninstall
   * keeps the machine-local config folder and exits non-zero, so the owner
   * can see and stop it.
   */
  readonly serviceStillRuns: boolean;
}

/**
 * `o2b uninstall --apply-local` for the watch service (design D10.1):
 * the unit is unloaded, disabled and removed first, so its manager cannot
 * start the service again; then the service of this machine's store, when
 * one runs by the running rule, is stopped by the process its state file
 * names while its identity is confirmed (never by a name; SIGTERM, then
 * SIGKILL). A store that cannot be opened leaves its service, if one runs,
 * to stop by itself within ten minutes of its store root going.
 */
export function pulseWatchUninstall(configPath: string): PulseWatchUninstall {
  const lines: string[] = [];
  let serviceStillRuns = false;
  // The unit first: unloaded and disabled before the service is signalled,
  // so its manager cannot start it again in between.
  const unit = pulseWatchUnitStep({
    configPath,
    dryRun: false,
    need: { need: "no", reason: "o2b uninstall --apply-local" },
  });
  lines.push(unit.detail);
  const opened = openPulseStore(configPath, { deviceId: readDeviceId });
  if (opened.store === null) {
    lines.push(
      `this machine's store cannot be opened (${opened.cause}); a service of that store, if one ` +
        "runs, stops by itself within ten minutes of its store root going",
    );
  } else {
    const stop = stopPulseWatchService(opened.store);
    if (stop.kind === "stopped") {
      lines.push(
        stop.killed
          ? `stopped the service (pid ${stop.pid}): it ignored the request to stop and was killed`
          : `stopped the service (pid ${stop.pid})`,
      );
    } else if (stop.kind === "still-running") {
      serviceStillRuns = true;
      lines.push(
        `the service (pid ${stop.pid}) still runs after it was asked to stop and killed; the ` +
          "machine-local config folder is kept: stop that process and run this again",
      );
    } else if (stop.kind === "unconfirmed") {
      // Running by the rule, its identity not confirmed: no signal, and the
      // configuration stays while it may run, as for a service that survives.
      serviceStillRuns = true;
      lines.push(
        `process ${stop.pid} may be this store's service and must be stopped by hand (its start ` +
          "identity cannot be confirmed, so no signal was sent); the machine-local config folder " +
          "is kept: stop that process and run this again",
      );
    }
  }
  return { lines: lines.map((line) => `pulse watch service: ${line}`), serviceStillRuns };
}

/** Why a run that names its config with `--config` leaves the machine's unit alone. */
export const PULSE_WATCH_UNIT_LEFT_FOR_CONFIG =
  "the machine's unit is left alone: this run names its machine config with --config, and the " +
  "unit belongs to the machine's own configuration";

/** The outcome of a run that names its config with `--config`: the unit is not touched. */
export function pulseWatchUnitLeftAlone(): PulseWatchUnitResult {
  return { action: "left", kind: null, path: null, detail: PULSE_WATCH_UNIT_LEFT_FOR_CONFIG };
}

/** What the plan of `o2b install --target <t> --apply` shows of the unit: a step, or a note. */
export interface PulseWatchUnitPlan {
  readonly step: InstallStep | null;
  readonly note: string | null;
}

/** The listener the unit's service starts, in the words of the plan. */
function listenerWords(configPath: string): string {
  try {
    const settings = readPulseWebSettings(configPath);
    if (!settings.enabled) return "it serves no web page (pulse_web: off)";
    if (settings.refusal !== null) return `its web page will not listen: ${settings.refusal}`;
    return (
      `its web page listens on ${settings.bind}, port ${PULSE_WEB_PORT} or the next free one ` +
      "(the port it bound last first)"
    );
  } catch (err) {
    return `its web page settings cannot be read (${err instanceof Error ? err.message : String(err)})`;
  }
}

/**
 * The unit's part of the install plan (design D10.1), as the operator
 * consents to it: the step the apply would take on this machine, with the
 * listener its service starts, or a note when it takes none. Writes and
 * runs nothing.
 */
export async function planPulseWatchUnit(configPath: string): Promise<PulseWatchUnitPlan> {
  const plan = await pulseWatchUnitUpkeep({ configPath, dryRun: true });
  const label =
    plan.kind === "systemd"
      ? "a systemd user unit"
      : plan.kind === "launchd"
        ? "a launchd agent"
        : "";
  const what =
    `the login unit of the pulse board's watch service (${label} that starts ` +
    `\`o2b brain pulse watch\` at login; ${listenerWords(configPath)})`;
  const step = (preview: string): PulseWatchUnitPlan => ({
    step: { kind: "service-unit", path: plan.path, preview },
    note: null,
  });
  switch (plan.action) {
    case "would-install":
      return step(`install ${what}`);
    case "would-update":
      return step(`rewrite ${what}`);
    case "would-remove":
      return step(`remove ${what.replace(/ \(.*$/, "")}: the machine needs the service no more`);
    case "kept":
      return step(`${what} is current (no change)`);
    default:
      return { step: null, note: describePulseWatchUnit(plan) };
  }
}

/** The line a run prints for the step's outcome. */
export function describePulseWatchUnit(result: PulseWatchUnitResult): string {
  return `pulse watch service: ${result.detail}`;
}
