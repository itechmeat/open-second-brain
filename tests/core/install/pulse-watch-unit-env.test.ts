/**
 * What the watch service's unit carries and how it behaves when the
 * service cannot start (review of design D10.1): the variables of the
 * installer run's environment that decide which config, store, device,
 * vault, view folder and per-user folders the service uses, and no other;
 * a start that fails on its configuration exits with one code the systemd
 * unit does not restart, and the launchd agent restarts at most once a
 * minute; the outcome line says the service runs only once it answered.
 * Removing the unit with no service manager to ask takes its wants link
 * too, and a relative `XDG_CONFIG_HOME` is ignored as systemd ignores it.
 * Every file goes into the test's own folders and every command to a
 * recording runner.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { keepPulseWatchUnit } from "../../../src/cli/install/pulse-watch-unit.ts";
import {
  PULSE_WATCH_CONFIG_EXIT,
  PULSE_WATCH_SYSTEMD_UNIT,
  pulseWatchUnitPlace,
} from "../../../src/core/pages/pulse/watch-unit.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  FakeLaunchd,
  machineDirs,
  noManager,
  RecordingRunner,
  SteppedClock,
  unitInput,
} from "./fixtures/pulse-watch-unit.ts";

const mkTemp = tempDirs();

/** A machine whose installer run names its store, device, vault and folders by variables. */
function configuredDirs(platform: NodeJS.Platform) {
  const dirs = machineDirs(mkTemp, platform);
  const env = {
    ...dirs.env,
    // A leading `~` or `~/` is expanded against the installer run's home, as
    // the product's readers expand it; every other form is carried as set.
    OPEN_SECOND_BRAIN_STORE_ROOT: "~/brain store",
    O2B_DEVICE_ID: "dev-a",
    VAULT_DIR: "~",
    OPEN_SECOND_BRAIN_VIEW_TARGET: "off",
    XDG_DATA_HOME: "~other/data",
    XDG_STATE_HOME: "/srv/state",
    // A value with a control character cannot be a unit line: left out.
    XDG_CACHE_HOME: "/srv/cache\nExecStartPre=/bin/false",
    // Neither decides where the service looks: never carried.
    OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE: "not-for-the-unit",
    EDITOR: "vi",
  };
  return { ...dirs, env };
}

/**
 * A path as a systemd unit line holds it: a backslash is written twice
 * there, which shows only where the test's own temp folder has one (on
 * Windows; no unit is installed there, the rendering is still tested).
 */
const inUnit = (path: string): string => path.replaceAll("\\", "\\\\");

describe("the variables the unit carries", () => {
  test("the systemd unit carries every location variable that is set, and nothing else", () => {
    const dirs = configuredDirs("linux");
    const result = keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const unit = readFileSync(result.path!, "utf8");
    for (const line of [
      `Environment="OPEN_SECOND_BRAIN_STORE_ROOT=${inUnit(join(dirs.home, "brain store"))}"`,
      'Environment="O2B_DEVICE_ID=dev-a"',
      `Environment="VAULT_DIR=${inUnit(dirs.home)}"`,
      'Environment="OPEN_SECOND_BRAIN_VIEW_TARGET=off"',
      'Environment="XDG_STATE_HOME=/srv/state"',
      'Environment="XDG_DATA_HOME=~other/data"',
      `Environment="XDG_CONFIG_HOME=${inUnit(dirs.env.XDG_CONFIG_HOME)}"`,
    ]) {
      expect(unit).toContain(`${line}\n`);
    }
    expect(unit).not.toContain("XDG_CACHE_HOME");
    expect(unit).not.toContain("ExecStartPre");
    expect(unit).not.toContain('Environment="HOME=');
    expect(unit).not.toContain("SECRETS_PASSPHRASE");
    expect(unit).not.toContain("EDITOR");
  });

  test("the launchd agent carries the same variables", () => {
    const dirs = configuredDirs("darwin");
    const result = keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const plist = readFileSync(result.path!, "utf8");
    expect(plist).toContain(
      `    <key>OPEN_SECOND_BRAIN_STORE_ROOT</key>\n    <string>${join(dirs.home, "brain store")}</string>`,
    );
    expect(plist).toContain(`    <key>VAULT_DIR</key>\n    <string>${dirs.home}</string>`);
    expect(plist).not.toContain("SECRETS_PASSPHRASE");
  });
});

describe("a machine config path the unit cannot name", () => {
  test("a config path with a control character renders no unit, and the line says so", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const dirs = machineDirs(mkTemp, platform);
      const runner = new RecordingRunner();
      const result = keepPulseWatchUnit(
        unitInput(dirs, runner, { configPath: join(dirs.home, "o2b\nconfig", "config.yaml") }),
      );
      expect(result.action).toBe("config-path");
      expect(result.detail).toContain("cannot name this machine config path");
      expect(existsSync(pulseWatchUnitPlace(dirs)!.path)).toBe(false);
      expect(runner.calls).toEqual([]);
    }
  });
});

describe("a start that fails on its configuration", () => {
  test("the systemd unit does not restart it, the launchd agent at most once a minute", () => {
    const linux = keepPulseWatchUnit(
      unitInput(machineDirs(mkTemp, "linux"), new RecordingRunner()),
    );
    const unit = readFileSync(linux.path!, "utf8");
    expect(unit).toContain("Restart=on-failure\n");
    expect(unit).toContain(`RestartPreventExitStatus=${PULSE_WATCH_CONFIG_EXIT}\n`);
    const mac = keepPulseWatchUnit(
      unitInput(machineDirs(mkTemp, "darwin"), new FakeLaunchd(new SteppedClock())),
    );
    expect(readFileSync(mac.path!, "utf8")).toContain(
      "<key>ThrottleInterval</key>\n  <integer>60</integer>",
    );
  });

  test("the line says the service runs only once it answered", () => {
    const answered = keepPulseWatchUnit(
      unitInput(machineDirs(mkTemp, "linux"), new RecordingRunner()),
    );
    expect(answered.detail).toContain("runs now");
    const runner = new RecordingRunner((argv) =>
      argv.includes("show")
        ? {
            exitCode: 0,
            stdout: `ActiveState=failed\nExecMainStatus=${PULSE_WATCH_CONFIG_EXIT}\n`,
            stderr: "",
          }
        : { exitCode: 0, stdout: "", stderr: "" },
    );
    const silent = keepPulseWatchUnit(
      unitInput(machineDirs(mkTemp, "linux"), runner, { serviceAnswers: () => false }),
    );
    expect(silent.action).toBe("installed");
    expect(silent.detail).not.toContain("runs now");
    expect(silent.detail).toContain("not running yet");
    expect(silent.detail).toContain(`exit ${PULSE_WATCH_CONFIG_EXIT}`);
    const unknown = keepPulseWatchUnit(
      unitInput(machineDirs(mkTemp, "linux"), new RecordingRunner(), {
        serviceAnswers: () => false,
      }),
    );
    expect(unknown.detail).toMatch(/not running yet$/);
  });
});

describe("the unit's folder and its links", () => {
  test("removing the unit with no manager to ask removes its wants link too", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const installed = keepPulseWatchUnit(unitInput(dirs, new RecordingRunner()));
    const link = join(dirname(installed.path!), "default.target.wants", PULSE_WATCH_SYSTEMD_UNIT);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(installed.path!, link);
    const result = keepPulseWatchUnit(
      unitInput(dirs, noManager(), { need: { need: "no", reason: "pulse_web is off" } }),
    );
    expect(result.action).toBe("removed");
    expect(existsSync(installed.path!)).toBe(false);
    expect(() => lstatSync(link)).toThrow();
  });

  test("a relative XDG_CONFIG_HOME is ignored, as systemd ignores it", () => {
    const dirs = machineDirs(mkTemp, "linux");
    const relative = { ...dirs, env: { ...dirs.env, XDG_CONFIG_HOME: "config" } };
    expect(pulseWatchUnitPlace(relative)!.path).toBe(
      join(dirs.home, ".config", "systemd", "user", PULSE_WATCH_SYSTEMD_UNIT),
    );
  });
});
