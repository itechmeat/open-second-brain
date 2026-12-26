/**
 * `o2b update` and the launcher (design D2.11; spec `cli-launcher`: an
 * update moves the pointer and the entries): after the store migration
 * step and the watch unit upkeep the update runs the pointer step under
 * the rule of an explicit command, then the entries step, and reports
 * both in one line of its text and in `cli_links` of `--json`; the outcome
 * never changes the exit code.
 *
 * The update is run as a child process from a copy of this package placed
 * in a temporary plugin cache (the only way the running code is "the
 * installed folder"), with the host's record, the bin folder and the data
 * folder of the fixture; no real home, cache or data folder is touched.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { describeCliLinks } from "../../src/cli/launcher.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
} from "../../src/core/pages/pulse/watch-state.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeTestVault, type TestVault } from "../helpers/test-vault.ts";
import {
  CLI_NAMES,
  makeLauncherMachine,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";

const REPO = join(import.meta.dir, "..", "..");
const VERSION = (
  JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { version: string }
).version;
const mkTemp = tempDirs();
const SPAWN_MS = 60_000;

interface CliLinks {
  pointer: string;
  root: string | null;
  entries: Array<{ name: string; outcome: string; target: string | null }>;
  reason: string | null;
}

let machine: LauncherMachine;
let installed: string;
let vault: TestVault;
let env: Record<string, string>;

beforeAll(() => {
  machine = makeLauncherMachine(mkTemp);
  installed = machine.folder(VERSION);
  // The package as the host installs it: this source, its scripts and its
  // manifest in the version folder, with the checkout's dependencies.
  cpSync(join(REPO, "src"), join(installed, "src"), { recursive: true });
  cpSync(join(REPO, "scripts"), join(installed, "scripts"), { recursive: true });
  cpSync(join(REPO, "hooks"), join(installed, "hooks"), { recursive: true });
  cpSync(join(REPO, "package.json"), join(installed, "package.json"));
  cpSync(join(REPO, "tsconfig.json"), join(installed, "tsconfig.json"));
  // A junction on Windows needs no privilege; a symlink elsewhere.
  symlinkSync(
    join(REPO, "node_modules"),
    join(installed, "node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
}, SPAWN_MS);

beforeEach(() => {
  rmSync(join(machine.data, "open-second-brain"), { recursive: true, force: true });
  for (const name of CLI_NAMES) rmSync(join(machine.bin, name), { force: true });
  vault = makeTestVault("o2b-update-cli-links-");
  env = {
    OPEN_SECOND_BRAIN_CONFIG: vault.configPath,
    HOME: machine.home,
    USERPROFILE: machine.home,
    XDG_CONFIG_HOME: join(machine.tmp, "config"),
    XDG_STATE_HOME: join(machine.tmp, "state"),
    XDG_DATA_HOME: machine.data,
    LOCALAPPDATA: join(machine.tmp, "state"),
    O2B_DEVICE_ID: "dev-a",
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "false",
    OPEN_SECOND_BRAIN_DREAM_AUTO: "false",
    OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S: "0",
    // Every agent host's configuration directory inside the fixture, even
    // when the developer exports one of these for daily use.
    CODEX_HOME: join(machine.home, ".codex"),
    GROK_HOME: join(machine.home, ".grok"),
    PI_HOME: join(machine.home, ".pi"),
    PATH: process.env["PATH"] ?? "",
  };
});

afterEach(() => {
  vault.cleanup();
});

async function updateFromCache(
  args: string[],
  cwd = installed,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = Bun.spawn(["bun", join(installed, "src", "cli", "main.ts"), "update", ...args], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
}

function pointer(): string | null {
  try {
    return readFileSync(join(machine.launcherDir, "pointer"), "utf8").replace(/\r?\n$/, "");
  } catch {
    return null;
  }
}

// Per-version entries are file symbolic links, which need a privilege on
// Windows; the `.cmd` entries of Windows are pinned by tests/cli/install-cli-windows.test.ts.
const testPosix = test.skipIf(process.platform === "win32");

/** Per-version entries, as an earlier release left them. */
function perVersionEntries(): void {
  const old = machine.folder("2.2.0");
  for (const name of CLI_NAMES) symlinkSync(join(old, "scripts", name), join(machine.bin, name));
}

describe("o2b update from the installed cache folder", () => {
  testPosix(
    "--json moves per-version entries, sets the pointer and reports cli_links",
    async () => {
      machine.record([{ scope: "user", installPath: installed, version: VERSION }]);
      perVersionEntries();
      const run = await updateFromCache(["--json"]);
      expect(run.stderr).not.toContain("cli links");
      expect(run.code).toBe(0);
      const parsed = JSON.parse(run.stdout) as { cli_links: CliLinks };
      const links = parsed.cli_links;
      expect(links.pointer).toBe("set");
      expect(links.root).toBe(installed);
      expect(links.reason).toBeNull();
      expect(links.entries.map((e) => [e.name, e.outcome])).toEqual([
        ["o2b", "moved"],
        ["o2b-hook", "moved"],
        ["o2b-mcp", "moved"],
        ["vault-log", "moved"],
      ]);
      expect(links.entries[0]?.target).toBe(join(machine.launcherDir, "o2b"));
      expect(pointer()).toBe(installed);
      expect(readlinkSync(join(machine.bin, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
    },
    SPAWN_MS,
  );

  testPosix(
    "the text carries one line with the pointer's state and each entry's outcome",
    async () => {
      machine.record([{ scope: "user", installPath: installed, version: VERSION }]);
      perVersionEntries();
      const run = await updateFromCache([]);
      expect(run.code).toBe(0);
      const line = run.stdout.split("\n").find((l) => l.startsWith("cli links:")) ?? "";
      expect(line).toBe(
        `cli links: pointer set (${installed}); o2b moved, o2b-hook moved, o2b-mcp moved, vault-log moved`,
      );
    },
    SPAWN_MS,
  );

  test(
    "from a folder the record does not name: not-installed-version with the installed folder named",
    async () => {
      const other = machine.folder("9.9.9");
      machine.record([{ scope: "user", installPath: other, version: "9.9.9" }]);
      const run = await updateFromCache(["--json"]);
      const links = (JSON.parse(run.stdout) as { cli_links: CliLinks }).cli_links;
      expect(links.pointer).toBe("not-installed-version");
      expect(links.reason).toContain(join(other, "scripts", "o2b"));
      expect(existsSync(machine.launcherDir)).toBe(false);
      expect(run.code).toBe(0);
    },
    SPAWN_MS,
  );

  test(
    "a launcher folder that cannot be written: refused with a reason, and the exit code is the update's own",
    async () => {
      machine.record([{ scope: "user", installPath: installed, version: VERSION }]);
      mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
      writeFileSync(machine.launcherDir, "not a folder\n");
      const run = await updateFromCache(["--json"]);
      const links = (JSON.parse(run.stdout) as { cli_links: CliLinks }).cli_links;
      expect(links.pointer).toBe("refused");
      expect(links.reason).toContain("not a directory");
      expect(links.entries).toEqual([]);
      expect(run.code).toBe(0);
      expect(readFileSync(machine.launcherDir, "utf8")).toBe("not a folder\n");
    },
    SPAWN_MS,
  );

  test(
    "the exit code equals the one the same run gives without the step",
    async () => {
      machine.record([{ scope: "user", installPath: installed, version: VERSION }]);
      const dry = await updateFromCache(["--json", "--dry-run"]);
      const wet = await updateFromCache(["--json"]);
      expect(dry.code).toBe(wet.code);
      expect((JSON.parse(dry.stdout) as { cli_links: CliLinks | null }).cli_links).toBeNull();
    },
    SPAWN_MS,
  );
});

describe("o2b update from a checkout", () => {
  test("the line of a step with no entries ends after the pointer", () => {
    const report = { pointer: "not-plugin-cache", root: null, entries: [], reason: null } as const;
    expect(describeCliLinks(report)).toBe("cli links: pointer not-plugin-cache");
  });

  test(
    "cli_links says not-plugin-cache and nothing is written",
    async () => {
      const data = mkTemp("o2b-update-checkout-data-");
      const run = await runCli(["update", "--json"], {
        env: { ...env, XDG_DATA_HOME: data },
        subprocess: true,
      });
      expect(run.stderr).toBe("");
      const links = (JSON.parse(run.stdout) as { cli_links: CliLinks }).cli_links;
      expect(links.pointer).toBe("not-plugin-cache");
      expect(links.entries).toEqual([]);
      expect(existsSync(join(data, "open-second-brain"))).toBe(false);
    },
    SPAWN_MS,
  );
});

/*
 * The order of the steps (review of group 5, finding 14): the update moves
 * the launcher's pointer before it starts or restarts the watch unit, so
 * the unit's service runs through the pointer this run moved, never the
 * one it found. The service manager is a stand-in `systemctl` first on the
 * update's PATH that records each command with the pointer it saw; the
 * store's watch state names a live process of no version (2.3.0), which
 * the stand-in reports as the unit's main process. No real service
 * manager is asked: the test refuses to run when PATH would lead elsewhere.
 *
 * The unit upkeep names an installed `o2b` command, the first one on the
 * update's PATH; with none it installs no unit (`no-command`) and asks the
 * manager nothing. A developer's or a workflow's PATH is not a fixture
 * (the pull request's CI publishes the checkout's `scripts`, the release
 * workflow does not), so a stand-in `o2b` is placed there too: nothing
 * starts it, and each of its calls is recorded as well.
 */
describe.skipIf(process.platform !== "linux")("o2b update and the watch unit", () => {
  test(
    "every start of the unit comes after the pointer was moved to the installed folder",
    async () => {
      machine.record([{ scope: "user", installPath: installed, version: VERSION }]);
      const fake = mkTemp("o2b-update-fake-manager-");
      const log = join(fake, "calls.log");
      const fakeBin = join(fake, "bin");
      mkdirSync(fakeBin, { recursive: true });
      const systemctl = join(fakeBin, "systemctl");
      writeFileSync(
        systemctl,
        [
          "#!/usr/bin/env bash",
          `pointer=$(cat ${JSON.stringify(join(machine.launcherDir, "pointer"))} 2>/dev/null || echo none)`,
          `echo "$* | $pointer" >> ${JSON.stringify(log)}`,
          'if [[ "$2" == show ]]; then',
          '  printf "ActiveState=active\\nMainPID=%s\\nExecMainStatus=0\\n" "$FAKE_MAIN_PID"',
          "fi",
          "exit 0",
          "",
        ].join("\n"),
      );
      chmodSync(systemctl, 0o755);
      // The installed command the unit names: recorded like the manager's.
      const o2b = join(fakeBin, "o2b");
      writeFileSync(
        o2b,
        [
          "#!/usr/bin/env bash",
          `pointer=$(cat ${JSON.stringify(join(machine.launcherDir, "pointer"))} 2>/dev/null || echo none)`,
          `echo "o2b $* | $pointer" >> ${JSON.stringify(log)}`,
          "exit 0",
          "",
        ].join("\n"),
      );
      chmodSync(o2b, 0o755);
      const path = `${fakeBin}:${process.env["PATH"] ?? ""}`;
      // Never a real service manager: the stand-in must be the one found.
      if (Bun.which("systemctl", { PATH: path }) !== systemctl) {
        throw new Error("the stand-in systemctl is not first on PATH");
      }
      // Never a real `o2b`: the unit names the stand-in.
      if (Bun.which("o2b", { PATH: path }) !== o2b) {
        throw new Error("the stand-in o2b is not first on PATH");
      }
      const storeRoot = join(fake, "store");
      initStore({ root: storeRoot, partitions: ["shared", "private"] });
      const runEnv = {
        ...env,
        PATH: path,
        OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
        XDG_CONFIG_HOME: join(machine.tmp, "config"),
      };
      // The store's device-local state, as the update's own process resolves it.
      const where = Bun.spawnSync(
        [
          "bun",
          "-e",
          `const { openPulseStore } = await import(${JSON.stringify(join(installed, "src", "core", "pulse", "handler.ts"))});` +
            `const { PULSE_HOST_FACTS } = await import(${JSON.stringify(join(installed, "src", "core", "maintenance", "pulse-operations.ts"))});` +
            "process.stdout.write(openPulseStore(undefined, PULSE_HOST_FACTS).store?.deviceStateDir ?? '');",
        ],
        { env: runEnv, cwd: installed },
      );
      const deviceStateDir = where.stdout.toString();
      expect(deviceStateDir).not.toBe("");
      // A live service of 2.3.0 (no version), detached so the system reaps it.
      const spawned = Bun.spawnSync([
        "sh",
        "-c",
        `${JSON.stringify(process.execPath)} -e "setInterval(() => {}, 1000)" >/dev/null 2>&1 & echo $!`,
      ]);
      const service = Number(spawned.stdout.toString().trim());
      try {
        const files = pulseWatchFiles({ deviceStateDir });
        mkdirSync(files.dir, { recursive: true });
        writeFileSync(
          files.state,
          `${JSON.stringify({
            schema: PULSE_WATCH_STATE_SCHEMA,
            pid: service,
            started: processStartIdentity(service),
            instance: "older-service",
            since: new Date().toISOString(),
            interval_s: 60,
            writer: true,
            last_check_at: new Date().toISOString(),
            snapshot: "complete",
            web: "off",
            web_address: null,
            web_message: null,
          })}\n`,
        );
        env = { ...runEnv, FAKE_MAIN_PID: String(service) };
        const run = await updateFromCache(["--json"]);
        expect(run.code).toBe(0);
        const parsed = JSON.parse(run.stdout) as {
          cli_links: CliLinks;
          pulse_watch_unit: { action: string } | undefined;
          pulse_watch_restart: { action: string };
        };
        expect(parsed.cli_links.pointer).toBe("set");
        // On a failure, the update's own account of the two steps and what
        // the manager's folder holds name the cause in the log.
        const runs = (): string => {
          try {
            process.kill(service, 0);
            return "runs";
          } catch {
            return "does not run";
          }
        };
        const diagnosis =
          `the update's answer:\n${run.stdout}\nits stderr:\n${run.stderr}\n` +
          `the manager's folder ${fake}:\n${readdirSync(fake).join("\n")}\n` +
          `the stand-in service ${service} ${runs()}\n` +
          `${existsSync(log) ? `calls.log:\n${readFileSync(log, "utf8")}` : "no calls.log"}`;
        // The unit is installed through the command found on PATH, so the
        // manager is asked at all.
        expect(parsed.pulse_watch_unit?.action ?? "(none)", diagnosis).toBe("installed");
        const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
        const starts = lines.filter((line) =>
          / (restart|start|enable --now) /.test(` ${line.split(" | ")[0]} `),
        );
        // The unit's load and the restart of its older service, both after the move.
        expect(starts.length, diagnosis).toBeGreaterThanOrEqual(2);
        for (const line of starts) expect(line.split(" | ")[1], diagnosis).toBe(installed);
        // The stand-in starts nothing: neither the unit nor the command runs.
        expect(parsed.pulse_watch_restart.action, diagnosis).toBe("did-not-take");
        expect(
          lines.filter((line) => line.startsWith("o2b ")),
          diagnosis,
        ).toEqual([]);
      } finally {
        process.kill(service, "SIGKILL");
      }
    },
    SPAWN_MS,
  );
});
