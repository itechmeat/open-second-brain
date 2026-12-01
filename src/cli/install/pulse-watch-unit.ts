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
 * callers hand it this machine's ({@link pulseWatchUnitUpkeep}). The step
 * never changes an exit code: its outcome is one line of the run.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { atomicWriteText } from "../../core/fs-atomic.ts";
import { processDirsEnv, userBinDir, type PlatformDirsEnv } from "../../core/platform-dirs.ts";
import { openPulseStore } from "../../core/pulse/handler.ts";
import { pulseViewWriterRole } from "../../core/pulse/snapshot.ts";
import {
  PULSE_WATCH_AUTO_ENV,
  PULSE_WATCH_CONFIG_EXIT,
  pulseWatchAutoOff,
  holdsControlCharacter,
  pulseWatchUnitEnvironment,
  pulseWatchUnitPlace,
  pulseWatchUnitWantsLink,
  type PulseWatchUnitPlace,
} from "../../core/pulse/watch-unit.ts";
import { runningPulseWatch, stopPulseWatchService } from "../../core/pulse/watch-state.ts";
import { PULSE_WEB_PORT } from "../../core/pulse/web-port.ts";
import { readPulseWebSettings } from "../../core/pulse/web-settings.ts";
import type { InstallStep } from "../../core/install/types.ts";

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

function unitPath(platform: string, runtimeDir: string | null): string {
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

function xmlText(text: string): string {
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

function managerOf(place: PulseWatchUnitPlace, input: PulseWatchUnitInput): Manager {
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
  return {
    available: () =>
      input.uid !== null && runner.run(["launchctl", "print", domain]).exitCode === 0,
    load: () => {
      // An earlier copy is unloaded first: a loaded agent is not read again.
      runner.run(["launchctl", "bootout", service]);
      return runAll(runner, [
        ["launchctl", "enable", service],
        ["launchctl", "bootstrap", domain, place.path],
      ]);
    },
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
// This machine
// ---------------------------------------------------------------------------

/**
 * Whether this machine needs the watch service (design D10.1): on the
 * brain store, and serving the web page (`pulse_web`, on by default) or
 * writing the Markdown page (the writer role of the `settings` stream).
 * A writer role that cannot be read whole while the page is off is
 * `unknown`. Never throws.
 */
export function pulseWatchNeedOf(configPath: string): PulseWatchNeed {
  const opened = openPulseStore(configPath);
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
    writer = pulseViewWriterRole(opened.store);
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
function runtimeDirOf(): string | null {
  return typeof process.versions["bun"] === "string" && isAbsolute(process.execPath)
    ? dirname(process.execPath)
    : null;
}

/** The step on this machine, with `need` (by default {@link pulseWatchNeedOf}). */
export function pulseWatchUnitUpkeep(options: {
  readonly configPath: string;
  readonly dryRun: boolean;
  readonly need?: PulseWatchNeed;
}): PulseWatchUnitResult {
  const dirs = processDirsEnv();
  return keepPulseWatchUnit({
    dirs,
    need: options.need ?? pulseWatchNeedOf(options.configPath),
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
  const opened = openPulseStore(configPath);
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
  const unit = pulseWatchUnitUpkeep({
    configPath,
    dryRun: false,
    need: { need: "no", reason: "o2b uninstall --apply-local" },
  });
  lines.push(unit.detail);
  const opened = openPulseStore(configPath);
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
export function planPulseWatchUnit(configPath: string): PulseWatchUnitPlan {
  const plan = pulseWatchUnitUpkeep({ configPath, dryRun: true });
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
