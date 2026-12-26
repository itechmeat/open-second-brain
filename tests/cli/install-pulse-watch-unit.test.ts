/**
 * The installer keeps the pulse board watch service's unit (design D10.1;
 * spec `pulse-watch` "The installer keeps a service while the machine
 * needs one"): `o2b install --target <t> --apply` installs and enables it
 * on a machine that needs the service, `o2b brain pulse watch status`
 * then reports `installed` from the file on the machine, the upkeep run
 * `o2b update` removes it once neither reason holds, and
 * `o2b uninstall --apply-local` removes it. Each run is a process of its
 * own whose PATH holds only fake `systemctl`, `launchctl` and `o2b`
 * programs that write down what they are given, so the real service
 * manager is never reached; every file goes under the test's home.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  PULSE_WATCH_AUTO_ENV,
  PULSE_WATCH_LAUNCHD_LABEL,
  PULSE_WATCH_SYSTEMD_UNIT,
  pulseWatchUnitPlace,
} from "../../src/core/pages/pulse/watch-unit.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
} from "../../src/core/pages/pulse/watch-state.ts";
import { processAlive } from "../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { until } from "../core/pulse/fixtures/watch.ts";
import { cliMachine, spawnWatch, stopPid, type CliMachine } from "./fixtures/pulse-watch.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const CLI_ENTRY = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");
const SERVICE_LOG_ENV = "O2B_TEST_SERVICE_LOG";
const SERVICE_STOP_MARKER = "service SIGTERM";
const SERVICE_STOP_SCRIPT = [
  "process.on('SIGTERM', () => {",
  `  require('node:fs').appendFileSync(process.env.${SERVICE_LOG_ENV}, '${SERVICE_STOP_MARKER}\\n');`,
  "  process.exit(0);",
  "});",
  "setInterval(() => {}, 1000);",
].join("\n");
afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/**
 * A folder of fake programs that each append their arguments to `log`,
 * beside the runtime the CLI runs under; the folder and the log.
 */
function fakePrograms(): { readonly bin: string; readonly log: string } {
  const bin = mkTemp("o2b-pulse-unit-bin-");
  const log = join(bin, "calls.log");
  symlinkSync(process.execPath, join(bin, "bun"));
  for (const name of ["systemctl", "launchctl", "o2b"]) {
    const script = join(bin, name);
    // launchd loads nothing here, so it knows no service of a domain (`print gui/<uid>/<label>`).
    const unknown = name === "launchctl" ? 'case "$*" in "print gui/"*/*) exit 113;; esac\n' : "";
    writeFileSync(script, `#!/bin/sh\nprintf '%s %s\\n' '${name}' "$*" >> '${log}'\n${unknown}`);
    chmodSync(script, 0o755);
  }
  return { bin, log };
}

function calls(log: string): string[] {
  try {
    return readFileSync(log, "utf8")
      .split("\n")
      .filter((line) => line !== "" && !line.startsWith("o2b "));
  } catch {
    return [];
  }
}

interface UnitMachine {
  readonly m: CliMachine;
  readonly env: Record<string, string>;
  readonly vault: string;
  readonly log: string;
  readonly unit: string;
}

function unitMachine(keys: Readonly<Record<string, string>> = {}): UnitMachine {
  const m = cliMachine(stores, mkTemp, { keys });
  const vault = mkTemp("o2b-pulse-unit-vault-");
  const { bin, log } = fakePrograms();
  const home = m.env["HOME"]!;
  const xdg = join(home, ".config");
  mkdirSync(xdg, { recursive: true });
  const env = {
    ...m.env,
    PATH: bin,
    XDG_CONFIG_HOME: xdg,
    VAULT_DIR: vault,
    // The suite keeps the service from starting by itself; this machine lets it.
    [PULSE_WATCH_AUTO_ENV]: "",
  };
  const place = pulseWatchUnitPlace({ platform: process.platform, home, env });
  return { m, env, vault, log, unit: place!.path };
}

const run = (u: UnitMachine, argv: string[]) => runCli(argv, { env: u.env, subprocess: true });

/**
 * A state file of `u`'s store naming `pid`, by default under its start
 * identity and last written an hour ago.
 */
function writeServiceState(
  u: UnitMachine,
  pid: number,
  options: { readonly started?: string | null; readonly ageMs?: number } = {},
): void {
  const ageMs = options.ageMs ?? 3_600_000;
  const files = pulseWatchFiles(u.m.store);
  mkdirSync(files.dir, { recursive: true });
  writeFileSync(
    files.state,
    `${JSON.stringify({
      schema: PULSE_WATCH_STATE_SCHEMA,
      pid,
      started: options.started === undefined ? processStartIdentity(pid) : options.started,
      instance: "a service of the test",
      since: new Date(Date.now() - ageMs).toISOString(),
      interval_s: 60,
      writer: false,
      last_check_at: null,
      snapshot: "complete",
      web: "off",
      web_address: null,
      web_message: null,
    })}\n`,
  );
  const at = (Date.now() - ageMs) / 1000;
  utimesSync(files.state, at, at);
}

async function installed(u: UnitMachine): Promise<boolean> {
  const status = await run(u, ["brain", "pulse", "watch", "status", "--json"]);
  expect(status.returncode).toBe(0);
  return (JSON.parse(status.stdout) as { installed: boolean }).installed;
}

describe.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "the installer's unit of the watch service",
  () => {
    test("install applies it, status reports it, update removes it once nothing needs it", async () => {
      const u = unitMachine();
      expect(await installed(u)).toBe(false);
      const apply = await run(u, ["install", "--target", "cursor", "--apply", "--yes"]);
      expect({ code: apply.returncode, stderr: apply.stderr }).toEqual({ code: 0, stderr: "" });
      expect(apply.stdout).toContain(`pulse watch service: installed the`);
      // The fake manager starts nothing: no service answers, and the line says so.
      expect(apply.stdout).toContain("not running yet");
      expect(apply.stdout).not.toContain("runs now");
      const text = readFileSync(u.unit, "utf8");
      expect(text).toContain(join(u.log, "..", "o2b"));
      // The variables that told the installer where the store, device and vault are.
      for (const name of ["OPEN_SECOND_BRAIN_STORE_ROOT", "O2B_DEVICE_ID", "VAULT_DIR"]) {
        expect(text).toContain(`${name}`);
        expect(text).toContain(u.env[name]!);
      }
      if (process.platform === "linux") {
        expect(text).toContain(`ExecStart="${join(u.log, "..", "o2b")}" brain pulse watch`);
        expect(calls(u.log)).toEqual([
          "systemctl --user show-environment",
          "systemctl --user daemon-reload",
          `systemctl --user enable ${PULSE_WATCH_SYSTEMD_UNIT}`,
          `systemctl --user restart ${PULSE_WATCH_SYSTEMD_UNIT}`,
          `systemctl --user show -p ActiveState -p ExecMainStatus ${PULSE_WATCH_SYSTEMD_UNIT}`,
        ]);
      } else {
        expect(calls(u.log)).toContain(`launchctl bootstrap gui/${process.getuid!()} ${u.unit}`);
        expect(text).toContain(`<string>${PULSE_WATCH_LAUNCHD_LABEL}</string>`);
      }
      expect(await installed(u)).toBe(true);

      // Neither reason holds any more: the page is off and the machine writes no page.
      writeFileSync(u.m.config, `${readFileSync(u.m.config, "utf8")}pulse_web: 'off'\n`);
      const update = await run(u, ["update"]);
      expect(update.stdout).toContain("pulse watch service: removed the");
      expect(existsSync(u.unit)).toBe(false);
      expect(await installed(u)).toBe(false);
    });

    test("uninstall --apply-local removes it", async () => {
      const u = unitMachine();
      expect((await run(u, ["install", "--target", "cursor", "--apply", "--yes"])).returncode).toBe(
        0,
      );
      expect(existsSync(u.unit)).toBe(true);
      const uninstall = await run(u, ["uninstall", "--apply-local"]);
      expect(uninstall.stdout).toContain("pulse watch service: removed the");
      expect(existsSync(u.unit)).toBe(false);
    });

    test.skipIf(CHMOD_CANNOT_DENY)(
      "uninstall --apply-local keeps the configuration when the file of the unit stays",
      async () => {
        const u = unitMachine();
        await run(u, ["install", "--target", "cursor", "--apply", "--yes"]);
        chmodSync(dirname(u.unit), 0o500);
        const uninstall = await run(u, ["uninstall", "--apply-local"]);
        chmodSync(dirname(u.unit), 0o700);
        expect(uninstall.stdout).toContain("the machine-local config folder is kept");
        expect([uninstall.returncode, existsSync(u.unit), existsSync(u.m.config)]).toEqual([
          1,
          true,
          true,
        ]);
      },
    );

    test("macOS: uninstall --apply-local keeps the configuration while launchd may still hold the agent", async () => {
      const u = unitMachine();
      const home = u.env["HOME"]!;
      const agent = pulseWatchUnitPlace({ platform: "darwin", home, env: u.env })!;
      mkdirSync(dirname(agent.path), { recursive: true });
      writeFileSync(agent.path, "an agent\n");
      // This run takes any system for a Mac, whose launchd refuses every command.
      const mac = join(home, "mac.ts");
      writeFileSync(mac, 'Object.defineProperty(process, "platform", { value: "darwin" });\n');
      writeFileSync(join(u.log, "..", "launchctl"), "#!/bin/sh\nexit 1\n");
      const child = Bun.spawnSync(
        [process.execPath, "--preload", mac, CLI_ENTRY, "uninstall", "--apply-local"],
        { env: u.env, cwd: home },
      );
      const said = child.stdout.toString();
      expect(said).toContain(`pulse watch service: the launchd agent ${agent.path} is kept`);
      expect(said).toContain("the machine-local config folder is kept");
      expect([child.exitCode, existsSync(agent.path), existsSync(u.m.config)]).toEqual([
        1,
        true,
        true,
      ]);
    });

    test("uninstall --apply-local stops the store's service that runs, then removes the unit", async () => {
      const u = unitMachine();
      const watch = await spawnWatch(u.m);
      const pid = watch.proc.pid;
      try {
        const uninstall = await run(u, ["uninstall", "--apply-local"]);
        expect(uninstall.returncode).toBe(0);
        expect(uninstall.stdout).toContain(`pulse watch service: stopped the service (pid ${pid})`);
        expect(await until(() => !processAlive(pid), 10_000)).toBe(true);
      } finally {
        await stopPid(pid);
      }
    });

    test("uninstall --apply-local finds a confirmed service however old its file, and kills one that ignores SIGTERM", async () => {
      const u = unitMachine();
      // A service that ignores the request to stop, whose file was last written an hour ago.
      const stubborn = Bun.spawn(
        [process.execPath, "-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
        { stdout: "ignore", stderr: "ignore" },
      );
      try {
        await Bun.sleep(300);
        const files = pulseWatchFiles(u.m.store);
        mkdirSync(files.dir, { recursive: true });
        writeFileSync(
          files.state,
          `${JSON.stringify({
            schema: PULSE_WATCH_STATE_SCHEMA,
            pid: stubborn.pid,
            started: processStartIdentity(stubborn.pid),
            instance: "stubborn",
            since: new Date(Date.now() - 3_600_000).toISOString(),
            interval_s: 60,
            writer: false,
            last_check_at: null,
            snapshot: "complete",
            web: "off",
            web_address: null,
            web_message: null,
          })}\n`,
        );
        const old = (Date.now() - 3_600_000) / 1000;
        utimesSync(files.state, old, old);
        const uninstall = await run(u, ["uninstall", "--apply-local"]);
        expect(uninstall.returncode).toBe(0);
        expect(uninstall.stdout).toContain(
          `pulse watch service: stopped the service (pid ${stubborn.pid})`,
        );
        expect(await until(() => !processAlive(stubborn.pid), 5000)).toBe(true);
      } finally {
        await stopPid(stubborn.pid);
      }
    }, 60_000);

    test("the plan names the login unit and the listener before anything is written", async () => {
      const u = unitMachine();
      const plan = await run(u, ["install", "--target", "cursor"]);
      expect(plan.returncode).toBe(0);
      expect(plan.stdout).toMatch(/step \d+: \[service-unit\] install the login unit/);
      expect(plan.stdout).toContain(`path: ${u.unit}`);
      expect(plan.stdout).toContain("127.0.0.1, port 7857 or the next free one");
      expect(existsSync(u.unit)).toBe(false);
      expect(calls(u.log)).toEqual([]);
    });

    test("a run that names its config with --config leaves the machine's unit alone and says so", async () => {
      const u = unitMachine();
      const apply = await run(u, [
        "install",
        "--target",
        "cursor",
        "--config",
        u.m.config,
        "--apply",
        "--yes",
      ]);
      expect(apply.returncode).toBe(0);
      expect(apply.stdout).toContain("pulse watch service: the machine's unit is left alone");
      expect(apply.stdout).toContain("--config");
      expect(existsSync(u.unit)).toBe(false);
      expect(calls(u.log)).toEqual([]);
    });

    test("uninstall --target says the service and its unit are machine-wide", async () => {
      const u = unitMachine();
      expect((await run(u, ["install", "--target", "cursor", "--apply", "--yes"])).returncode).toBe(
        0,
      );
      const uninstall = await run(u, ["uninstall", "--target", "cursor", "--apply"]);
      expect(uninstall.returncode).toBe(0);
      expect(uninstall.stdout).toContain("machine-wide");
      expect(uninstall.stdout).toContain("o2b uninstall --apply-local");
      expect(existsSync(u.unit)).toBe(true);
    });

    test("uninstall --apply-local on a machine whose store cannot be opened says what becomes of its service", async () => {
      const u = unitMachine();
      const uninstall = await runCli(["uninstall", "--apply-local"], {
        env: { ...u.env, OPEN_SECOND_BRAIN_STORE_ROOT: join(u.vault, "no-store-here") },
        subprocess: true,
      });
      expect(uninstall.stdout).toContain("stops by itself within ten minutes");
    });

    test("uninstall --apply-local unloads the unit before it signals the service", async () => {
      const u = unitMachine();
      expect((await run(u, ["install", "--target", "cursor", "--apply", "--yes"])).returncode).toBe(
        0,
      );
      // A service that writes down the request to stop, then leaves.
      const service = Bun.spawn([process.execPath, "-e", SERVICE_STOP_SCRIPT], {
        stdout: "ignore",
        stderr: "ignore",
        env: { ...process.env, [SERVICE_LOG_ENV]: u.log },
      });
      try {
        await Bun.sleep(300);
        writeServiceState(u, service.pid);
        const before = calls(u.log).length;
        const uninstall = await run(u, ["uninstall", "--apply-local"]);
        expect(uninstall.returncode).toBe(0);
        const after = calls(u.log).slice(before);
        const disable = after.findIndex(
          (line) => / disable --now /.test(line) || / bootout /.test(line),
        );
        const term = after.indexOf(SERVICE_STOP_MARKER);
        expect(disable).toBeGreaterThanOrEqual(0);
        expect(term).toBeGreaterThan(disable);
      } finally {
        await stopPid(service.pid);
      }
    });

    test("uninstall --apply-local signals no service it cannot confirm, keeps the configuration and exits 1", async () => {
      const u = unitMachine();
      const service = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000);"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        await Bun.sleep(300);
        // A fresh file whose start identity cannot be read: running by the rule, not confirmed.
        writeServiceState(u, service.pid, { started: null, ageMs: 0 });
        const uninstall = await run(u, ["uninstall", "--apply-local"]);
        expect(uninstall.returncode).toBe(1);
        expect(uninstall.stdout).toContain(
          `process ${service.pid} may be this store's service and must be stopped by hand`,
        );
        expect(uninstall.stdout).not.toContain("Apply-local results");
        expect(processAlive(service.pid)).toBe(true);
      } finally {
        await stopPid(service.pid);
      }
    });

    test("the machine switch keeps the installer from setting up a unit", async () => {
      const u = unitMachine();
      const apply = await runCli(["install", "--target", "cursor", "--apply", "--yes"], {
        env: { ...u.env, [PULSE_WATCH_AUTO_ENV]: "false" },
        subprocess: true,
      });
      expect(apply.returncode).toBe(0);
      expect(apply.stdout).toContain(`pulse watch service: no unit (${PULSE_WATCH_AUTO_ENV}`);
      expect(existsSync(u.unit)).toBe(false);
      expect(calls(u.log)).toEqual([]);
    });
  },
);
