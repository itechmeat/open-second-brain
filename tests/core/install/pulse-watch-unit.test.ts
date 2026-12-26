/**
 * The installer's unit of the pulse board's watch service (design D10.1;
 * spec `pulse-watch` "The installer keeps a service while the machine
 * needs one"): a systemd user unit on Linux and a launchd agent on macOS,
 * started at login and restarted on failure, running the installed `o2b`
 * with `brain pulse watch`; installed and enabled while the machine needs
 * the service, kept while it does, removed when it no longer does;
 * nothing on Windows, nothing where no user service manager answers, and
 * nothing while the machine switch keeps the service from starting by
 * itself. Every file goes into the test's own folders and every command
 * to a recording runner: no real `systemctl` or `launchctl` runs.
 */
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  installedO2bCommand,
  keepPulseWatchUnit,
} from "../../../src/cli/install/pulse-watch-unit.ts";
import {
  PULSE_WATCH_AUTO_ENV,
  PULSE_WATCH_LAUNCHD_LABEL,
  PULSE_WATCH_SYSTEMD_UNIT,
  pulseWatchUnitInstalled,
  pulseWatchUnitPlace,
} from "../../../src/core/pages/pulse/watch-unit.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  FakeLaunchd,
  INSTALLED_O2B,
  machineDirs,
  noManager,
  RecordingRunner,
  SteppedClock,
  unitInput,
} from "./fixtures/pulse-watch-unit.ts";

const mkTemp = tempDirs();
const U = PULSE_WATCH_SYSTEMD_UNIT;
const L = PULSE_WATCH_LAUNCHD_LABEL;

describe.skipIf(IS_WINDOWS)("the installed command behind a launcher", () => {
  test("with ~/.local/bin/o2b leading to the launcher, the unit names the bin entry, not the launcher file or a cache folder", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const bin = join(dirs.home, ".local", "bin");
    const launcher = join(dirs.home, "data", "open-second-brain", "launcher");
    const cache = join(
      dirs.home,
      ".claude",
      "plugins",
      "cache",
      "market",
      "open-second-brain",
      "2.3.1",
    );
    mkdirSync(bin, { recursive: true });
    mkdirSync(launcher, { recursive: true });
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(launcher, "pointer"), `${cache}\n`);
    writeFileSync(join(launcher, "o2b"), "#!/usr/bin/env bash\n");
    symlinkSync(join(launcher, "o2b"), join(bin, "o2b"));
    const command = installedO2bCommand({ ...dirs, env: { ...dirs.env, PATH: "" } });
    expect(command).toBe(join(bin, "o2b"));
    const result = keepPulseWatchUnit(
      unitInput(dirs, new RecordingRunner(), { command: command! }),
    );
    const unit = readFileSync(result.path!, "utf8");
    expect(unit).toContain(`ExecStart="${inUnit(join(bin, "o2b"))}" brain pulse watch\n`);
    expect(unit).not.toContain(launcher);
    expect(unit).not.toContain("plugins/cache");
  });
});

/**
 * A path as a systemd unit line holds it: a backslash is written twice
 * there, which shows only where the test's own temp folder has one (on
 * Windows; no unit is installed there, the rendering is still tested).
 */
const inUnit = (path: string): string => path.replaceAll("\\", "\\\\");

describe("the systemd user unit on Linux", () => {
  test("is rendered with a login start and a restart on failure, installed, enabled and started", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(unitInput(dirs, runner));
    const path = join(dirs.env.XDG_CONFIG_HOME, "systemd", "user", U);
    expect(result).toMatchObject({ action: "installed", kind: "systemd", path });
    const unit = readFileSync(path, "utf8");
    expect(unit).toContain(`ExecStart="${INSTALLED_O2B}" brain pulse watch\n`);
    expect(unit).toContain("Restart=on-failure\n");
    // Work a session started detached stays in the unit's control group and outlives the service.
    expect(unit).toContain("KillMode=process\n");
    expect(unit).toContain("WantedBy=default.target\n");
    expect(unit).toContain(
      `Environment="OPEN_SECOND_BRAIN_CONFIG=${inUnit(join(dirs.home, "o2b config", "config.yaml"))}"\n`,
    );
    expect(unit).toContain('Environment="PATH=/opt/bun/bin:/usr/local/bin:/usr/bin:/bin"\n');
    expect(runner.lines()).toEqual([
      "systemctl --user show-environment",
      "systemctl --user daemon-reload",
      `systemctl --user enable ${U}`,
      `systemctl --user restart ${U}`,
    ]);
    expect(pulseWatchUnitInstalled(dirs)).toBe(true);
  });

  test("is kept while the machine needs it: no rewrite, enabled and started again", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const path = pulseWatchUnitPlace(dirs)!.path;
    const before = readFileSync(path, "utf8");
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(
      unitInput(dirs, runner, { need: { need: "yes", reason: "this machine writes the page" } }),
    );
    expect(result.action).toBe("kept");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(runner.lines()).toEqual([
      "systemctl --user show-environment",
      `systemctl --user enable --now ${U}`,
    ]);
  });

  test("is rewritten and restarted when the installed command moved", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(unitInput(dirs, runner, { command: "/usr/local/bin/o2b" }));
    expect(result.action).toBe("updated");
    expect(readFileSync(result.path!, "utf8")).toContain(
      'ExecStart="/usr/local/bin/o2b" brain pulse watch\n',
    );
    expect(runner.lines()).toContain(`systemctl --user restart ${U}`);
  });

  test("a unit without KillMode, as an earlier release wrote it, gets it before the service is stopped", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const path = pulseWatchUnitPlace(dirs)!.path;
    const current = readFileSync(path, "utf8");
    writeFileSync(path, current.replace("KillMode=process\n", ""));
    const runner = new RecordingRunner();
    expect(keepPulseWatchUnit(unitInput(dirs, runner)).action).toBe("updated");
    expect(readFileSync(path, "utf8")).toBe(current);
    // systemd stops the old service by the text it read last.
    expect(runner.lines().slice(1)).toEqual([
      "systemctl --user daemon-reload",
      `systemctl --user enable ${U}`,
      `systemctl --user restart ${U}`,
    ]);
  });

  test("is removed when neither reason holds", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(
      unitInput(dirs, runner, {
        need: { need: "no", reason: "this machine writes no page and pulse_web is off" },
      }),
    );
    expect(result.action).toBe("removed");
    expect(existsSync(result.path!)).toBe(false);
    expect(runner.lines()).toEqual([
      "systemctl --user show-environment",
      `systemctl --user disable --now ${U}`,
      "systemctl --user daemon-reload",
    ]);
    expect(pulseWatchUnitInstalled(dirs)).toBe(false);
  });

  test("nothing is done, and no command runs, when the machine needs no unit and has none", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(
      unitInput(dirs, runner, { need: { need: "no", reason: "not on the brain store" } }),
    );
    expect(result.action).toBe("none");
    expect(runner.calls).toEqual([]);
    expect(existsSync(pulseWatchUnitPlace(dirs)!.path)).toBe(false);
  });

  test("a writer role that cannot be read whole leaves the unit as it is", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(
      unitInput(dirs, runner, { need: { need: "unknown", reason: "the settings are syncing" } }),
    );
    expect(result.action).toBe("left");
    expect(runner.calls).toEqual([]);
    expect(pulseWatchUnitInstalled(dirs)).toBe(true);
  });

  test("a machine without systemd user services gets no unit and no error", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const runner = noManager();
    const result = keepPulseWatchUnit(unitInput(dirs, runner));
    expect(result.action).toBe("unavailable");
    expect(runner.lines()).toEqual(["systemctl --user show-environment"]);
    expect(existsSync(pulseWatchUnitPlace(dirs)!.path)).toBe(false);
  });

  test("a failed command is reported and the file stays in place for the next run", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const runner = new RecordingRunner((argv) =>
      argv.includes("restart")
        ? { exitCode: 1, stdout: "", stderr: "Job failed.\nSee the journal." }
        : { exitCode: 0, stdout: "", stderr: "" },
    );
    const result = keepPulseWatchUnit(unitInput(dirs, runner));
    expect(result.action).toBe("failed");
    expect(result.detail).toContain("Job failed.");
    expect(pulseWatchUnitInstalled(dirs)).toBe(true);
  });

  test("a dry run writes nothing and runs nothing", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(unitInput(dirs, runner, { dryRun: true }));
    expect(result.action).toBe("would-install");
    expect(runner.calls).toEqual([]);
    expect(existsSync(result.path!)).toBe(false);
  });

  test("no installed command: no unit, and the line says how to get one", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(unitInput(dirs, runner, { command: null }));
    expect(result.action).toBe("no-command");
    expect(result.detail).toContain("o2b install-cli");
    expect(runner.calls).toEqual([]);
  });

  test("the machine switch removes the unit and installs none", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const off = { ...dirs, env: { ...dirs.env, [PULSE_WATCH_AUTO_ENV]: "false" } };
    const runner = new RecordingRunner();
    expect(keepPulseWatchUnit(unitInput(off, runner)).action).toBe("removed");
    expect(pulseWatchUnitInstalled(off)).toBe(false);
    const again = new RecordingRunner();
    const result = keepPulseWatchUnit(unitInput(off, again));
    expect(result.action).toBe("none");
    expect(result.detail).toContain(PULSE_WATCH_AUTO_ENV);
    expect(again.calls).toEqual([]);
  });

  test("a unit file of another shape at the path is replaced by the installer's", () => {
    const dirs = machineDirs(mkTemp, "linux");
    keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const path = pulseWatchUnitPlace(dirs)!.path;
    writeFileSync(path, "[Service]\nExecStart=/somewhere/else\n");
    const result = keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    expect(result.action).toBe("updated");
    expect(readFileSync(path, "utf8")).toContain(INSTALLED_O2B);
  });
});

describe("the launchd agent on macOS", () => {
  test("is rendered to start at login and restart on failure, and loaded into the user's domain", () => {
    const dirs = machineDirs(mkTemp, "darwin");
    const runner = new FakeLaunchd(new SteppedClock());
    const result = keepPulseWatchUnit(unitInput(dirs, runner));
    const path = join(dirs.home, "Library", "LaunchAgents", `${L}.plist`);
    expect(result).toMatchObject({ action: "installed", kind: "launchd", path });
    const plist = readFileSync(path, "utf8");
    expect(plist).toContain(`<key>Label</key>\n  <string>${L}</string>`);
    expect(plist).toContain(
      `<key>ProgramArguments</key>\n  <array>\n    <string>${INSTALLED_O2B}</string>\n` +
        "    <string>brain</string>\n    <string>pulse</string>\n    <string>watch</string>\n  </array>",
    );
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(plist).toContain(
      "<key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>",
    );
    expect(plist).not.toContain("DOCTYPE");
    expect(runner.lines()).toEqual([
      "launchctl print gui/501",
      `launchctl bootout gui/501/${L}`,
      `launchctl print gui/501/${L}`,
      `launchctl enable gui/501/${L}`,
      `launchctl bootstrap gui/501 ${path}`,
    ]);
  });

  test("is kept loaded, and removed when neither reason holds", () => {
    const dirs = machineDirs(mkTemp, "darwin");
    keepPulseWatchUnit(unitInput(dirs, new FakeLaunchd(new SteppedClock())));
    const kept = new FakeLaunchd(new SteppedClock(), { runs: 7 });
    expect(keepPulseWatchUnit(unitInput(dirs, kept)).action).toBe("kept");
    expect(kept.lines()).toEqual(["launchctl print gui/501", `launchctl print gui/501/${L}`]);
    const runner = new FakeLaunchd(new SteppedClock(), { runs: 7 });
    const result = keepPulseWatchUnit(
      unitInput(dirs, runner, { need: { need: "no", reason: "pulse_web is off" } }),
    );
    expect(result.action).toBe("removed");
    expect(existsSync(result.path!)).toBe(false);
    expect(runner.lines()).toEqual(["launchctl print gui/501", `launchctl bootout gui/501/${L}`]);
  });

  test("no launchd domain for the user: no agent and no error", () => {
    const dirs = machineDirs(mkTemp, "darwin");
    const result = keepPulseWatchUnit(unitInput(dirs, noManager()));
    expect(result.action).toBe("unavailable");
    expect(existsSync(pulseWatchUnitPlace(dirs)!.path)).toBe(false);
  });
});

describe("Windows", () => {
  test("gets no unit: nothing is written and no command runs", () => {
    const dirs = machineDirs(mkTemp, "win32");
    const runner = new RecordingRunner();
    const result = keepPulseWatchUnit(unitInput(dirs, runner));
    expect(result.action).toBe("unsupported");
    expect(result.detail).toContain("scheduled task");
    expect(runner.calls).toEqual([]);
    expect(readdirSync(dirs.home)).toEqual(["xdg-config"]);
    expect(readdirSync(dirs.env.XDG_CONFIG_HOME)).toEqual([]);
    expect(pulseWatchUnitPlace(dirs)).toBeNull();
    expect(pulseWatchUnitInstalled(dirs)).toBe(false);
  });
});
