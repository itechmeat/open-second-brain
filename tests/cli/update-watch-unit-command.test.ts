/**
 * `o2b update` itself and the unit of the watch service (change
 * stale-session-after-update, design D7.6; spec `pulse-owner-asks` "An
 * update restarts an older service its unit runs"): the command, run as a
 * process of its own, finds the ordinary machine's unit (one vault, its
 * vault-local store, no store root or vault in any environment) to serve
 * its own store, keeps it, and restarts its older service through the
 * manager; when the service ran before the update and is down after it,
 * the command ends with 1. This is the wiring from the command's entry to
 * the step; `update-watch-unit-store.test.ts` holds the step's cases.
 *
 * The service manager is a scripted `systemctl` first on the child's PATH
 * that records its arguments; the child's user bus and runtime folder are
 * folders of the test, so no real manager can be reached even by name.
 * Linux only: the child runs on this host's platform, and only systemd
 * has a scripted stand-in here.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  renderPulseWatchSystemdUnit,
  type PulseWatchUnitResult,
  type PulseWatchRestart,
} from "../../src/cli/install/pulse-watch-unit.ts";
import {
  pulseWatchUnitEnvironment,
  pulseWatchUnitPlace,
} from "../../src/core/pages/pulse/watch-unit.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
} from "../../src/core/pages/pulse/watch-state.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { vaultStoreRoot } from "../../src/core/store/store-paths.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../src/core/version.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const started: number[] = [];
afterEach(() => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already ended
    }
  }
});

const CLI_ENTRY = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");

/** A process that lives until it is stopped and is no child of the test, as a service is. */
function liveProcess(): number {
  const program = `${JSON.stringify(process.execPath)} -e "setInterval(() => {}, 1000)"`;
  const spawned = Bun.spawnSync(["sh", "-c", `${program} >/dev/null 2>&1 & echo $!`]);
  const pid = Number(spawned.stdout.toString().trim());
  started.push(pid);
  return pid;
}

/** The watch state of a service `pid` of `version`, as the service writes it. */
function serviceState(pid: number, version: string): Record<string, unknown> {
  return {
    schema: PULSE_WATCH_STATE_SCHEMA,
    pid,
    started: processStartIdentity(pid),
    instance: `service-${pid}`,
    since: new Date().toISOString(),
    interval_s: 60,
    writer: true,
    last_check_at: new Date().toISOString(),
    snapshot: "complete",
    web: "off",
    web_address: null,
    web_message: null,
    version,
  };
}

/**
 * A `systemctl` that records each call in `log` and answers from `control`:
 * the unit is active with the pid the control names; a restart ends that
 * process and writes the state of the next service, which the control
 * names too; when it names none the restart fails and the unit is down.
 */
function scriptedSystemctl(bin: string, control: string, log: string): void {
  const path = join(bin, "systemctl");
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const control = JSON.parse(fs.readFileSync(${JSON.stringify(control)}, "utf8"));
if (args[0] !== "--user") process.exit(1);
if (args[1] === "show") {
  const state = control.pid === 0 ? "failed" : "active";
  process.stdout.write("ActiveState=" + state + "\\nMainPID=" + control.pid + "\\nExecMainStatus=0\\n");
} else if (args[1] === "restart") {
  try { process.kill(control.pid, "SIGKILL"); } catch {}
  if (control.next !== null) fs.writeFileSync(control.state, JSON.stringify(control.next) + "\\n");
  control.pid = control.next === null ? 0 : control.next.pid;
  fs.writeFileSync(${JSON.stringify(control)}, JSON.stringify(control));
  if (control.next === null) process.exit(1);
}
process.exit(0);
`,
  );
  chmodSync(path, 0o755);
}

/** The ordinary machine, whose restart starts a service of this version, or with `down` none. */
function ordinaryMachine(down: boolean) {
  const root = mkTemp("o2b-update-unit-command-");
  const home = join(root, "home");
  const bin = join(root, "bin");
  const runtime = join(root, "runtime");
  for (const dir of [home, bin, runtime]) mkdirSync(dir, { recursive: true });
  // One vault named by the machine config, its store in the vault's own folder.
  const vault = join(root, "vault");
  mkdirSync(vault, { recursive: true });
  const storeRoot = vaultStoreRoot(vault);
  initStore({ root: storeRoot, partitions: ["shared", "private"] });
  const config = join(root, "config.yaml");
  writeFileSync(config, `vault: ${vault}\n`);
  // The installed command the unit runs.
  const o2b = join(bin, "o2b");
  writeFileSync(o2b, "#!/bin/sh\nexit 0\n");
  chmodSync(o2b, 0o755);
  // The child's environment: no store root, no vault, the state folders of this run.
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_STATE_HOME: process.env["XDG_STATE_HOME"]!,
    XDG_DATA_HOME: process.env["XDG_DATA_HOME"]!,
    XDG_RUNTIME_DIR: runtime,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(runtime, "no-bus")}`,
    OPEN_SECOND_BRAIN_CONFIG: config,
    O2B_DEVICE_ID: process.env["O2B_DEVICE_ID"]!,
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "false",
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND: "none",
  };
  const store: StoreHandle = openStore({ root: storeRoot, device: env["O2B_DEVICE_ID"]! });
  // The unit as this product writes it for that machine, and its older service.
  const dirs = { platform: "linux", home, env };
  const place = pulseWatchUnitPlace(dirs)!;
  mkdirSync(dirname(place.path), { recursive: true });
  writeFileSync(
    place.path,
    renderPulseWatchSystemdUnit({
      command: o2b,
      configPath: resolve(config),
      runtimeDir: dirname(process.execPath),
      environment: pulseWatchUnitEnvironment(dirs),
    }),
  );
  const unitText = readFileSync(place.path, "utf8");
  const old = liveProcess();
  const files = pulseWatchFiles(store);
  mkdirSync(files.dir, { recursive: true });
  writeFileSync(files.state, `${JSON.stringify(serviceState(old, "2.3.0"))}\n`);
  // After the restart the service of this update's version is this test's process.
  const control = join(root, "control.json");
  const log = join(root, "systemctl.log");
  writeFileSync(
    control,
    JSON.stringify({
      pid: old,
      state: files.state,
      next: down ? null : serviceState(process.pid, OPEN_SECOND_BRAIN_VERSION),
    }),
  );
  scriptedSystemctl(bin, control, log);

  const cli = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, CLI_ENTRY, ...args], {
      cwd: root,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { code: await child.exited, stdout, stderr };
  };
  const update = () => cli("update", "--json", "--skip-store-migration");
  return { home, vault, place, unitText, log, cli, update };
}

describe.skipIf(process.platform !== "linux")("o2b update and the ordinary machine's unit", () => {
  test("the command keeps the unit of its own vault-local store and restarts its older service", async () => {
    const { place, unitText, log, update } = ordinaryMachine(false);
    const { code, stdout, stderr } = await update();
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    const report = JSON.parse(stdout) as {
      readonly pulse_watch_unit: PulseWatchUnitResult;
      readonly pulse_watch_restart: PulseWatchRestart;
      readonly pulse_watch_lost: string | null;
    };
    expect(report.pulse_watch_lost).toBeNull();
    expect(report.pulse_watch_unit.action).toBe("kept");
    expect(report.pulse_watch_restart.action).toBe("restarted");
    expect(report.pulse_watch_restart.detail).toEndWith(
      `now runs ${OPEN_SECOND_BRAIN_VERSION} (pid ${process.pid})`,
    );
    const calls = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);
    expect(calls).toContainEqual(["--user", "restart", place.name]);
    // The unit was the update's to keep, not to rewrite.
    expect(readFileSync(place.path, "utf8")).toBe(unitText);
  }, 60_000);

  test("a service the restart left down ends the update with 1, after a registration changed by hand with 4", async () => {
    for (const changed of [false, true]) {
      const { home, vault, place, cli, update } = ordinaryMachine(true);
      if (changed) {
        // oxlint-disable-next-line no-await-in-loop -- one machine after the other
        const install = await cli(
          "install",
          "--target",
          "grok",
          "--vault",
          vault,
          "--apply",
          "--yes",
        );
        expect(install).toMatchObject({ code: 0 });
        const grok = join(home, ".grok", "config.toml");
        const text = readFileSync(grok, "utf8");
        writeFileSync(grok, text.replace(/^command = ".*"$/m, 'command = "/opt/with-proxy"'));
      }
      // oxlint-disable-next-line no-await-in-loop -- one machine after the other
      const { code, stdout, stderr } = await update();
      const lost =
        "the service ran before this update and does not run after it: start it with " +
        `\`systemctl --user restart ${place.name}\``;
      expect({ code, stderr }).toEqual({
        code: changed ? 4 : 1,
        stderr: `error: pulse watch service: ${lost}\n`,
      });
      expect(JSON.parse(stdout)).toMatchObject({ pulse_watch_lost: lost });
    }
  }, 120_000);
});
