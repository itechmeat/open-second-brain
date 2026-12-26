/**
 * The installer's unit of the pulse board's watch service (design D10.1;
 * spec `pulse-watch` "The installer keeps a service while the machine
 * needs one").
 *
 * One unit per machine, kept by `o2b install --target <t> --apply` and by
 * the upkeep run `o2b update`, removed by `o2b uninstall --apply-local`:
 *
 *  - Linux: a systemd user unit (`Restart=on-failure`, but not on the
 *    configuration exit 78, `KillMode=process`,
 *    `WantedBy=default.target`), enabled and started;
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

import {
  discoverConfig,
  machineVaultSetting,
  projectPointers,
  readDeviceId,
} from "../../core/config.ts";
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

/** The clock the waits for the service manager and the service read. */
export interface PulseWatchClock {
  /** Milliseconds from a fixed point that never goes back. */
  now(): number;
  /** Block for `ms` milliseconds. */
  sleep(ms: number): void;
}

/** This process's clock. */
const SYSTEM_CLOCK: PulseWatchClock = Object.freeze({
  now: () => performance.now(),
  sleep: (ms: number) => Bun.sleepSync(ms),
});

/**
 * One word of a command as the owner's shell reads it (`shellWord` of
 * `core/shell-quote.ts`). Handed in, so that a run that prints no command
 * loads no file for it.
 */
export type ShellWord = (word: string) => string;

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
  readonly shellWord: ShellWord;
  /** The clock of the waits (by default this process's). */
  readonly clock?: PulseWatchClock;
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
    // The service may be the process the sessions share. Work one of them started
    // detached (a reindex, a store migration, the nightly pass) stays in the unit's
    // control group whatever session it leads, and goes on when the service ends.
    "KillMode=process",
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
    // No `AbandonProcessGroup`: launchd ends what is left in the agent's process group,
    // and work started detached leads a session, so a process group, of its own
    // (`detachedSpawnOptions` of `core/maintenance/o2b-command.ts`).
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
  load(): UnitFailure | null;
  /** The file is unchanged: make sure it is enabled and runs. */
  keep(): UnitFailure | null;
  /** Before the file goes: stop it and stop starting it; the failure when it may still be loaded. */
  unload(): UnitFailure | null;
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

/**
 * Where a failed load left the agent in launchd: unknown to it, still
 * ending after an accepted stop, or known to it.
 */
type AgentLeft = "gone" | "ending" | "loaded";

/** A command of the service manager that failed. */
interface UnitFailure {
  readonly argv: ReadonlyArray<string>;
  readonly error: string;
  /** Where the agent was left; `null` for a systemd unit. */
  readonly left: AgentLeft | null;
}

/** The first failed command of `argvs`, run in order until one fails; `null` when all succeeded. */
function runAll(
  runner: UnitCommandRunner,
  argvs: ReadonlyArray<ReadonlyArray<string>>,
): (UnitCommandResult & { readonly argv: ReadonlyArray<string> }) | null {
  for (const argv of argvs) {
    const result = runner.run(argv);
    if (result.exitCode !== 0) return { ...result, argv };
  }
  return null;
}

/** `argv` as a command the owner can paste into a shell. */
const commandLine = (argv: ReadonlyArray<string>, word: ShellWord): string =>
  argv.map(word).join(" ");

/** One command of the user's systemd service manager. */
const sc = (...args: string[]): string[] => ["systemctl", "--user", ...args];

/** Run commands of systemd in order; the first that failed. */
function runSystemd(
  runner: UnitCommandRunner,
  argvs: ReadonlyArray<ReadonlyArray<string>>,
): UnitFailure | null {
  const failed = runAll(runner, argvs);
  return failed === null ? null : { argv: failed.argv, error: errorOf(failed), left: null };
}

/** What `launchctl bootout` answers while the end is under way. */
export const LAUNCHD_IN_PROGRESS = 36;
/** What `launchctl print` answers for an agent launchd does not know. */
export const LAUNCHD_NO_SERVICE = 113;
/**
 * What `launchctl print` answers, with the words "Could not find domain",
 * when launchd has no domain for the user. Its manual names no code but 0,
 * so every other one says nothing of the domain: a call that ran out of
 * time or could not be started ends with a code too.
 */
const LAUNCHD_NO_DOMAIN = 112;

/** How long launchd may take to forget a stopped agent; it gives the service itself 20 s to end. */
const LAUNCHD_GONE_WAIT_MS = 30_000;
/** How often launchd is asked during that wait. */
const LAUNCHD_GONE_POLL_MS = 100;
/** How often an agent is loaded before the load counts as failed, and the pause between two loads. */
const LAUNCHD_LOAD_ATTEMPTS = 5;
const LAUNCHD_LOAD_PAUSE_MS = 1000;

/** The commands of launchd for the agent at `place`. */
function launchdCommands(place: PulseWatchUnitPlace, uid: number | null) {
  const domain = `gui/${uid ?? "<uid>"}`;
  const service = `${domain}/${place.name}`;
  return {
    printDomain: ["launchctl", "print", domain],
    print: ["launchctl", "print", service],
    bootout: ["launchctl", "bootout", service],
    enable: ["launchctl", "enable", service],
    bootstrap: ["launchctl", "bootstrap", domain, place.path],
    kickstart: ["launchctl", "kickstart", "-k", service],
  } as const;
}

/** Whether what `launchctl print` said of an agent shows it running. */
const agentRuns = (printed: UnitCommandResult): boolean =>
  /^\s*state = running$/m.test(printed.stdout);

/** What a failed command said, or its exit code when it said nothing. */
const errorOf = (result: UnitCommandResult): string =>
  firstLine(result.stderr) || `exit ${result.exitCode}`;

/**
 * Load the agent, with `stop` after stopping a copy launchd already knows.
 * launchd forgets a stopped agent only once its process ended, and refuses
 * a load until then, so no load is tried before `print` says that the
 * service is unknown. A failed load is tried again after a pause, unless
 * the agent runs all the same: the copy before it is gone by then, so what
 * runs is the one this load brought.
 */
function loadAgent(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchUnitInput, "runner" | "uid" | "clock">,
  stop: boolean,
): UnitFailure | null {
  const { runner, clock = SYSTEM_CLOCK } = input;
  const commands = launchdCommands(place, input.uid);
  const stopped = stop ? runner.run(commands.bootout) : null;
  // The answer to an agent that is not loaded is a failure too: only `print` tells the two apart.
  const refused =
    stopped !== null && stopped.exitCode !== 0 && stopped.exitCode !== LAUNCHD_IN_PROGRESS
      ? stopped
      : null;

  /**
   * Wait until launchd does not know the service ("gone") or knows it in a
   * way that ends the wait ("known"). An answer that proves neither is
   * asked for again.
   */
  const waitGone = (
    endsWhenKnown: (printed: UnitCommandResult) => boolean,
  ): "gone" | "known" | "no-answer" => {
    const end = clock.now() + LAUNCHD_GONE_WAIT_MS;
    for (;;) {
      const printed = runner.run(commands.print);
      if (printed.exitCode === LAUNCHD_NO_SERVICE) return "gone";
      if (printed.exitCode === 0 && endsWhenKnown(printed)) return "known";
      if (clock.now() >= end) return "no-answer";
      clock.sleep(LAUNCHD_GONE_POLL_MS);
    }
  };

  // Only a stop that went through is waited for while launchd still knows the service.
  const before = waitGone(() => stopped === null || refused !== null);
  if (before !== "gone") {
    if (refused !== null)
      return { argv: commands.bootout, error: errorOf(refused), left: "loaded" };
    if (before === "known") return null;
    const seconds = LAUNCHD_GONE_WAIT_MS / 1000;
    return stopped === null
      ? {
          argv: commands.print,
          error: `launchd did not say within ${seconds} s that it does not know the service`,
          left: "loaded",
        }
      : {
          argv: commands.bootout,
          error: `launchd still knows the service after ${seconds} s`,
          left: "ending",
        };
  }
  for (let attempt = 1; ; attempt++) {
    const failed = runAll(runner, [commands.enable, commands.bootstrap]);
    if (failed === null) return null;
    const failure = { argv: failed.argv, error: `${errorOf(failed)} (attempt ${attempt})` };
    clock.sleep(LAUNCHD_LOAD_PAUSE_MS);
    const after = waitGone(agentRuns);
    if (after === "known") return null;
    if (after === "no-answer") return { ...failure, left: "loaded" };
    if (attempt === LAUNCHD_LOAD_ATTEMPTS) return { ...failure, left: "gone" };
  }
}

/**
 * What the owner runs to start the agent, by where it was left. An agent
 * launchd knows is stopped first: launchd refuses to load it a second time
 * and reads a changed definition only when it loads.
 */
function agentStartAdvice(
  place: PulseWatchUnitPlace,
  uid: number | null,
  left: AgentLeft,
  word: ShellWord,
): string {
  const commands = launchdCommands(place, uid);
  const load = `start it with \`${commandLine(commands.bootstrap, word)}\``;
  if (left === "gone") return load;
  return left === "ending"
    ? `once \`${commandLine(commands.print, word)}\` no longer finds it, ${load}`
    : `stop it with \`${commandLine(commands.bootout, word)}\`, then ${load}`;
}

function managerOf(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchUnitInput, "runner" | "uid" | "clock">,
): Manager {
  const { runner } = input;
  if (place.kind === "systemd") {
    return {
      available: () => runner.run(sc("show-environment")).exitCode === 0,
      load: () =>
        runSystemd(runner, [
          sc("daemon-reload"),
          sc("enable", place.name),
          sc("restart", place.name),
        ]),
      keep: () => runSystemd(runner, [sc("enable", "--now", place.name)]),
      unload: () => {
        runner.run(sc("disable", "--now", place.name));
        return null;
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
  const commands = launchdCommands(place, input.uid);
  return {
    available: () => input.uid !== null && runner.run(commands.printDomain).exitCode === 0,
    load: () => loadAgent(place, input, true),
    keep: () => (runner.run(commands.print).exitCode === 0 ? null : loadAgent(place, input, false)),
    unload: () => {
      const stopped = runner.run(commands.bootout);
      if (stopped.exitCode === 0 || stopped.exitCode === LAUNCHD_IN_PROGRESS) return null;
      // An agent that is not loaded fails too.
      return unitMainOf(place, input)?.loaded === false
        ? null
        : { argv: commands.bootout, error: errorOf(stopped), left: "loaded" };
    },
    forget: () => undefined,
    whyNotRunning: () => {
      const shown = runner.run(commands.print);
      if (shown.exitCode !== 0) return null;
      const code = Number(/last exit code = (\d+)/.exec(shown.stdout)?.[1] ?? "0");
      return exitReason(code, `; see \`${commands.print.join(" ")}\``);
    },
  };
}

const NO_MANAGER: Readonly<Record<PulseWatchUnitPlace["kind"], string>> = Object.freeze({
  systemd:
    "no unit: this machine's systemd user service manager does not answer; run " +
    "`o2b brain pulse watch` yourself, or let a session start it",
  launchd:
    "no agent: launchd answers for no domain of this user here (is there a login session?); run " +
    "`o2b brain pulse watch` yourself, or let a session start it",
});

/** A unit whose file is in place and which its manager did not start, or did not stop. */
interface UnitNotStarted {
  readonly place: PulseWatchUnitPlace;
  /** The file, as the line of the run names it; "kept" is one that goes once its agent is stopped. */
  readonly file: "in place" | "written" | "kept";
  readonly failure: UnitFailure;
}

/** The outcome of {@link keepUnit}, with the commands of a failure written by `word`. */
function unitResultOf(
  kept: PulseWatchUnitResult | UnitNotStarted,
  uid: number | null,
  word: ShellWord,
): PulseWatchUnitResult {
  if (!("failure" in kept)) return kept;
  const { place, failure } = kept;
  const command = `\`${commandLine(failure.argv, word)}\` failed: ${failure.error}`;
  if (kept.file === "kept") {
    return {
      action: "failed",
      kind: place.kind,
      path: place.path,
      detail:
        `the ${kindLabel(place)} ${place.path} is kept, because it may still be loaded: ` +
        `${command}; run that command, then run this again`,
    };
  }
  const advice =
    failure.left === null ? "" : `; ${agentStartAdvice(place, uid, failure.left, word)}`;
  return {
    action: "failed",
    kind: place.kind,
    path: place.path,
    detail: `the ${kindLabel(place)} ${place.path} is ${kept.file}, but ${command}${advice}`,
  };
}

/** What the machine needs, once its switch had its say. */
function pulseWatchNeedHere(dirs: PlatformDirsEnv, need: PulseWatchNeed): PulseWatchNeed {
  return pulseWatchAutoOff(dirs.env)
    ? { need: "no", reason: `${PULSE_WATCH_AUTO_ENV} is false on this machine` }
    : need;
}

/**
 * Keep the unit of the watch service on the machine `input.dirs` names
 * (see the module docblock). Writes only the unit's file and runs only the
 * commands of `input.runner`; never throws for a file or a command, whose
 * failure is the outcome `failed`.
 */
export function keepPulseWatchUnit(input: PulseWatchUnitInput): PulseWatchUnitResult {
  return unitResultOf(keepUnit(input), input.uid, input.shellWord);
}

/** {@link keepPulseWatchUnit}, with a unit its manager did not start as the failure itself. */
function keepUnit(
  input: Omit<PulseWatchUnitInput, "shellWord">,
): PulseWatchUnitResult | UnitNotStarted {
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
  const need = pulseWatchNeedHere(input.dirs, input.need);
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
    // launchd may run the agent and only not have answered for the domain.
    const failed = answers || place.kind === "launchd" ? manager.unload() : null;
    // A later run finds the agent by its file alone, so the file stays until the agent is gone.
    if (failed !== null) return { place, file: "kept", failure: failed };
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
    if (failed !== null) return { place, file: "in place", failure: failed };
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
  if (failed !== null) return { place, file: "written", failure: failed };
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
  /** No service runs for the store, or none was looked at: the unit was left, or its own step failed. */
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
  readonly shellWord: ShellWord;
  /** The clock of the waits (by default this process's). */
  readonly clock?: PulseWatchClock;
}

/** What the service manager says of the unit: whether it is loaded and active, and its main process. */
interface UnitMain {
  readonly loaded: boolean;
  readonly active: boolean;
  /** It is down for certain: not on its way up or down, or ended and waiting for its next start. */
  readonly down: boolean;
  readonly pid: number | null;
}

/** The unit's state as `systemctl --user show` or `launchctl print` tells it; `null` when the manager does not answer. */
function unitMainOf(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchRestartInput, "runner" | "uid">,
): UnitMain | null {
  if (place.kind === "systemd") {
    const shown = input.runner.run(
      sc("show", "-p", "ActiveState", "-p", "SubState", "-p", "MainPID", place.name),
    );
    if (shown.exitCode !== 0) return null;
    const pid = Number(/^MainPID=(\d+)$/m.exec(shown.stdout)?.[1] ?? "0");
    return {
      loaded: true,
      active: /^ActiveState=active$/m.test(shown.stdout),
      down: /^(?:ActiveState=(?:inactive|failed)|SubState=auto-restart(?:-queued)?)$/m.test(
        shown.stdout,
      ),
      pid: Number.isInteger(pid) && pid > 0 ? pid : null,
    };
  }
  if (input.uid === null) return null;
  const commands = launchdCommands(place, input.uid);
  const shown = input.runner.run(commands.print);
  if (shown.exitCode !== 0) {
    // Not loaded: launchd knows no such service, or has no domain for this user that could hold it.
    // Any other answer says nothing of the service.
    const unknown =
      shown.exitCode === LAUNCHD_NO_SERVICE ||
      input.runner.run(commands.printDomain).exitCode === LAUNCHD_NO_DOMAIN;
    return unknown ? { loaded: false, active: false, down: true, pid: null } : null;
  }
  const pid = Number(/^\s*pid = (\d+)$/m.exec(shown.stdout)?.[1] ?? "0");
  const active = agentRuns(shown);
  return {
    loaded: true,
    active,
    down: !active,
    pid: Number.isInteger(pid) && pid > 0 ? pid : null,
  };
}

/**
 * The command that starts a unit this run did not touch, as the owner
 * types it: on macOS an agent that is not loaded is bootstrapped, a loaded
 * one kickstarted.
 */
function restartCommandOf(
  place: PulseWatchUnitPlace,
  uid: number | null,
  loaded: boolean,
  word: ShellWord,
): string {
  if (place.kind === "systemd") return `systemctl --user restart ${place.name}`;
  const commands = launchdCommands(place, uid);
  return commandLine(loaded ? commands.kickstart : commands.bootstrap, word);
}

/** What the owner runs to start a unit this run could not start, by where an agent was left. */
function startAdviceOf(
  place: PulseWatchUnitPlace,
  uid: number | null,
  left: AgentLeft,
  word: ShellWord,
): string {
  return place.kind === "systemd"
    ? `start it with \`${restartCommandOf(place, uid, true, word)}\``
    : agentStartAdvice(place, uid, left, word);
}

/** The command that stops a process by its id, as the owner types it on `platform`. */
function stopCommandOf(platform: string, pid: number): string {
  return platform === "win32" ? `Stop-Process -Id ${pid}` : `kill ${pid}`;
}

/** The service's state once it names another process than `pid`, or the last one read when the wait ends. */
function stateAfterRestart(
  store: Pick<StoreHandle, "deviceStateDir">,
  pid: number,
  waitMs: number,
  clock: PulseWatchClock,
): PulseWatchState | null {
  const end = clock.now() + waitMs;
  for (;;) {
    const state = runningPulseWatch(store);
    if (state !== null && state.pid !== pid) return state;
    if (clock.now() >= end) return state;
    clock.sleep(100);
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
 * the unit (on macOS by {@link loadAgent}, which stops and loads it) and
 * reads the state again: `restarted` only when a new process
 * answers naming this update's version, else `did-not-take` with the
 * command to run. In every other case it runs nothing but the manager's
 * read of the unit and says what it found and what the owner can run. A
 * dry run asks the manager nothing. Never throws for a command, whose
 * failure is the outcome `failed`.
 */
export function restartOlderPulseWatch(input: PulseWatchRestartInput): PulseWatchRestart {
  return restartOlder(input).restart;
}

/** An older service of this store that an active unit of this product runs. */
interface OlderUnitService {
  readonly place: PulseWatchUnitPlace;
  readonly pid: number;
  /** The version its state names, `null` when it names none. */
  readonly version: string | null;
}

/** The older service {@link restartOlderPulseWatch} restarts, or why it restarts none. */
function olderServiceOf(input: PulseWatchRestartInput): OlderUnitService | PulseWatchRestart {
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
  const ran = ranVersion(version, input.running);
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
  if (main === null) {
    return {
      action: "not-the-unit",
      version,
      detail:
        `a service of ${ran} runs (pid ${state.pid}), and the service manager does not say ` +
        `whether the ${label} ${place.path} runs it; left as it is: stop that process with ` +
        `\`${stop}\`; for the unit, ` +
        startAdviceOf(place, input.uid, leftBy(main), input.shellWord),
    };
  }
  const restart = restartCommandOf(place, input.uid, main.loaded, input.shellWord);
  if (!main.active || main.pid === null) {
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
  return { place, pid: state.pid, version };
}

/** The version a service ran, in the words of the run. */
const ranVersion = (version: string | null, running: string): string =>
  version ?? `a version before ${running}`;

/** {@link restartOlderPulseWatch}, with where a restart that failed left the agent. */
function restartOlder(input: PulseWatchRestartInput): {
  readonly restart: PulseWatchRestart;
  readonly left: AgentLeft | null;
} {
  const older = olderServiceOf(input);
  if ("action" in older) return { restart: older, left: null };
  const { place, pid, version } = older;
  const word = input.shellWord;
  const label = kindLabel(place);
  const ran = ranVersion(version, input.running);
  const failed =
    place.kind === "systemd"
      ? runSystemd(input.runner, [sc("restart", place.name)])
      : loadAgent(place, input, true);
  if (failed !== null) {
    const after = unitMainOf(place, input);
    const runs = failed.left !== "ending" && after !== null && after.active && after.pid !== null;
    // What the failed load itself learned stands without a further answer.
    const unsaid = after === null && (failed.left === null || failed.left === "loaded");
    const down = unsaid
      ? "the service manager does not say whether the service runs"
      : "the service is not running";
    return {
      left: failed.left,
      restart: {
        action: "failed",
        version,
        detail:
          `the ${label} ${place.path} ran the service of ${ran}, but ` +
          `\`${commandLine(failed.argv, word)}\` failed: ${failed.error}; ` +
          (runs
            ? "the service is running"
            : `${down}: ${startAdviceOf(place, input.uid, failed.left ?? "gone", word)}`),
      },
    };
  }
  const now = stateAfterRestart(input.store, pid, input.answerWaitMs, input.clock ?? SYSTEM_CLOCK);
  if (now !== null && now.pid !== pid && now.version === input.running) {
    return {
      left: null,
      restart: {
        action: "restarted",
        version,
        detail:
          `restarted the ${label} ${place.path}; its service ran ${ran} and now runs ` +
          `${input.running} (pid ${now.pid})`,
      },
    };
  }
  const found =
    now === null
      ? "no service answers"
      : now.pid === pid
        ? `the service of ${ran} (pid ${now.pid}) still runs`
        : `the service runs ${now.version ?? "a version before 2.3.1"} (pid ${now.pid})`;
  const next =
    place.kind === "systemd"
      ? `run \`${restartCommandOf(place, input.uid, true, word)}\``
      : agentStartAdvice(place, input.uid, agentLeftNow(place, input), word);
  return {
    left: null,
    restart: {
      action: "did-not-take",
      version,
      detail:
        `restarted the ${label} ${place.path}, but the restart did not take: ${found}; ${next}, ` +
        "then `o2b brain pulse watch status`",
    },
  };
}

/**
 * Where the agent is after this run, for the advice. With no answer it
 * counts as loaded: that advice stops it first, and so holds in both cases.
 */
const leftBy = (main: UnitMain | null): AgentLeft => (main?.loaded === false ? "gone" : "loaded");

/** {@link leftBy} what launchd says of the agent now. */
function agentLeftNow(
  place: PulseWatchUnitPlace,
  input: Pick<PulseWatchRestartInput, "runner" | "uid">,
): AgentLeft {
  return leftBy(unitMainOf(place, input));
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
  "KillMode",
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
 * sections, its settings, one `ExecStart` of a quoted command and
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
  /**
   * A vault or a store root as its process reads it. Their reader trims, so a
   * blank one names none, least of all the start folder; the readers of the
   * config path and of the base folders take blanks for a name.
   */
  const unlessBlank = (value: string): string => (value.trim() === "" ? value : at(value, true));
  const env: Record<string, string> = { ...facts.environment };
  for (const name of [STORE_ROOT_ENV, "VAULT_DIR"]) {
    if (env[name]) env[name] = unlessBlank(env[name]);
  }
  if (env["OPEN_SECOND_BRAIN_CONFIG"]) {
    env["OPEN_SECOND_BRAIN_CONFIG"] = at(env["OPEN_SECOND_BRAIN_CONFIG"], true);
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
    // above its start folder that this machine linked, then the config's.
    let vault: string | null = env["VAULT_DIR"] || projectPointers(configPath, start).vault;
    if (vault === null) {
      const configured = machineVaultSetting(discovery);
      vault = configured === null ? null : unlessBlank(configured);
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
  readonly shellWord: ShellWord;
  /** The clock of the waits (by default this process's). */
  readonly clock?: PulseWatchClock;
}

/** What the two steps did: one line each. */
export interface PulseWatchUpkeep {
  readonly unit: PulseWatchUnitResult;
  readonly restart: PulseWatchRestart;
  /**
   * The sentence of a service that ran under its unit before both steps
   * and does not after them, with the command that starts it; `null` when
   * it runs, did not run before, or was stopped because the machine needs
   * it no more.
   */
  readonly lost: string | null;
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
    shellWord: input.shellWord,
    ...(input.clock === undefined ? {} : { clock: input.clock }),
  });
  /** The process the unit ran before both steps, `null` when it ran none. */
  let ranBefore: number | null = null;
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
      lost: null,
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
        ranBefore = main.pid;
      }
    }
  }
  const kept = keepUnit({
    dirs: input.dirs,
    need: input.need,
    command: input.command === undefined ? null : input.command,
    configPath: resolve(input.configPath),
    runtimeDir: input.runtimeDir === undefined ? null : input.runtimeDir,
    uid: input.uid,
    runner: input.runner,
    dryRun: input.dryRun,
    serviceAnswers: input.serviceAnswers ?? (() => false),
    ...(input.clock === undefined ? {} : { clock: input.clock }),
  });
  const unit = unitResultOf(kept, input.uid, input.shellWord);
  if (store === null || place === null) {
    const restart =
      store === null
        ? ({ action: "none", version: null, detail: "no service runs" } as const)
        : restartOlderPulseWatch(restartInput(input.dryRun));
    return { unit, restart, lost: null };
  }
  const unitLeft = "failure" in kept ? kept.failure.left : null;
  // An agent the first step could not load is not stopped and loaded a second time.
  const { restart, left } =
    unitLeft === null
      ? restartOlder(restartInput(input.dryRun))
      : {
          restart: { action: "none", version: null, detail: NOT_RESTARTED } as const,
          left: unitLeft,
        };
  const wanted = pulseWatchNeedHere(input.dirs, input.need).need !== "no";
  return {
    unit,
    restart,
    lost: ranBefore !== null && wanted ? lostService(place, input, store, ranBefore, left) : null,
  };
}

/** Why the restart of an older service was left out after a step of the unit that failed. */
const NOT_RESTARTED = "no restart was tried, because the step of the unit failed";

/**
 * The sentence of a service that ran as `before` under the unit at `place`
 * and is not found running after the update's steps, else `null`. A
 * systemd unit counts only when systemd says that it is down, or that it
 * ended and waits for its next start; an agent, when launchd does not
 * report it as running. Where the manager gives no answer, the service
 * counts only when it does not answer either.
 */
function lostService(
  place: PulseWatchUnitPlace,
  input: PulseWatchUpkeepInput,
  store: Pick<StoreHandle, "deviceStateDir">,
  before: number,
  left: AgentLeft | null,
): string | null {
  const lost = (at: AgentLeft, what = "does not run after it"): string =>
    `the service ran before this update and ${what}: ` +
    startAdviceOf(place, input.uid, at, input.shellWord);
  // An agent on its way out may still be reported, and its process may still answer.
  if (left === "ending") return lost(left);
  const now = runningPulseWatch(store);
  if (now !== null && now.pid !== before) return null;
  const main = unitMainOf(place, input);
  if (main === null) {
    return now === null
      ? lost(
          leftBy(main),
          "does not answer after it, and the service manager does not say whether it runs",
        )
      : null;
  }
  if (main.active || (place.kind === "systemd" && !main.down)) return null;
  return lost(leftBy(main));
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
  readonly shellWord: ShellWord;
}): Promise<PulseWatchUpkeep> {
  try {
    const configPath = resolve(options.configPath);
    const dirs = processDirsEnv();
    return pulseWatchUpkeep({
      store: openPulseStore(configPath, { deviceId: readDeviceId }).store,
      configPath,
      dirs,
      uid: userId(),
      runner: SYSTEM_UNIT_RUNNER,
      running: options.running,
      dryRun: options.dryRun,
      need: await pulseWatchNeedOf(configPath),
      command: installedO2bCommand(dirs),
      runtimeDir: runtimeDirOf(),
      serviceAnswers: () => serviceAnswersWithin(configPath, UNIT_ANSWER_WAIT_MS),
      shellWord: options.shellWord,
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
      lost: null,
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
  const kept = pulseWatchUnitStep({ ...options, need });
  if (!("failure" in kept)) return kept;
  const { shellWord } = await import("../../core/shell-quote.ts");
  return unitResultOf(kept, userId(), shellWord);
}

/** The user's id, `null` where there is none. */
const userId = (): number | null =>
  typeof process.getuid === "function" ? process.getuid() : null;

/** The step on this machine with a need already known. */
function pulseWatchUnitStep(options: {
  readonly configPath: string;
  readonly dryRun: boolean;
  readonly need: PulseWatchNeed;
}): PulseWatchUnitResult | UnitNotStarted {
  const dirs = processDirsEnv();
  return keepUnit({
    dirs,
    need: options.need,
    command: installedO2bCommand(dirs),
    configPath: resolve(options.configPath),
    runtimeDir: runtimeDirOf(),
    uid: userId(),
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
   * a process that may be it runs and cannot be confirmed, or its agent may
   * still be loaded and start it again: the uninstall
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
  // A removal starts nothing: the command of a failure names the agent alone, one word of a shell.
  const { detail } = unitResultOf(unit, userId(), String);
  // Its file left behind would start the service again, without its configuration.
  if ("failure" in unit || unit.action === "failed") {
    serviceStillRuns = true;
    lines.push(`${detail}; the machine-local config folder is kept`);
  } else {
    lines.push(detail);
  }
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
