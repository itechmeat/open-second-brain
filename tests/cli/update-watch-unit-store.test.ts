/**
 * `o2b update` and an existing unit of the watch service (change
 * stale-session-after-update, design D7.6; spec `pulse-owner-asks` "An
 * update leaves every other unit as it is"): the update rewrites,
 * restarts or removes an existing unit only once it has established that
 * the unit serves the same brain store as this update. The unit's store
 * is resolved from the unit's own recorded facts (the environment and the
 * machine config its file names, and what that config names), never from
 * the updater's environment. A unit that serves another store, one whose
 * store or this update's cannot be established, and one whose service
 * runs a version newer than this update's are left as they are, with one
 * line; the ordinary machine (one vault, its vault-local store, no
 * override) is recognized, and its older service restarted.
 *
 * The whole step runs with the facts of a machine (`pulseWatchUpkeep`):
 * the unit is the text this product renders; the service manager is the
 * scripted runner, asked nothing for a unit that is left. Every folder is
 * the test's own; no real service manager is asked. The step through the
 * command itself is `update-watch-unit-command.test.ts`.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  describePulseWatchUnit,
  pulseWatchUpkeep,
  type PulseWatchUnitAction,
  renderPulseWatchLaunchdAgent,
  renderPulseWatchSystemdUnit,
  type UnitCommandResult,
  type UnitCommandRunner,
} from "../../src/cli/install/pulse-watch-unit.ts";
import type { PlatformDirsEnv } from "../../src/core/paths/index.ts";
import {
  pulseWatchUnitEnvironment,
  pulseWatchUnitPlace,
  type PulseWatchUnitPlace,
} from "../../src/core/pages/pulse/watch-unit.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  readPulseWatchState,
} from "../../src/core/pages/pulse/watch-state.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { vaultStoreRoot } from "../../src/core/store/store-paths.ts";
import { processAlive } from "../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { shellWord } from "../../src/core/shell-quote.ts";
import {
  FakeLaunchd,
  SteppedClock,
  type LaunchdScript,
} from "../core/install/fixtures/pulse-watch-unit.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const started: number[] = [];
const POSIX = process.platform !== "win32";
// Each store made below becomes the process's store root for a moment;
// after the test the preload's value is back, last of all.
const savedRoot = process.env[STORE_ROOT_ENV];
afterEach(() => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already ended
    }
  }
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  if (savedRoot === undefined) delete process.env[STORE_ROOT_ENV];
  else process.env[STORE_ROOT_ENV] = savedRoot;
});

const COMMAND = "/usr/local/bin/o2b";

/** A machine of `platform` in a folder of its own: its home and its config base. */
function machineOf(platform: string): PlatformDirsEnv {
  const root = mkTemp("o2b-update-watch-unit-store-");
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return { platform, home, env: { HOME: home, XDG_CONFIG_HOME: join(root, "config") } };
}

/** The unit of `dirs`' machine as this product writes it for `configPath` and `command`, installed. */
function installUnitOf(
  dirs: PlatformDirsEnv,
  configPath: string,
  command: string = COMMAND,
): PulseWatchUnitPlace {
  const place = pulseWatchUnitPlace(dirs)!;
  const environment = pulseWatchUnitEnvironment(dirs);
  mkdirSync(join(place.path, ".."), { recursive: true });
  writeFileSync(
    place.path,
    place.kind === "systemd"
      ? renderPulseWatchSystemdUnit({ command, configPath, runtimeDir: null, environment })
      : renderPulseWatchLaunchdAgent({
          label: place.name,
          command,
          configPath,
          runtimeDir: null,
          environment,
        }),
  );
  return place;
}

/**
 * A process that lives until it is stopped and is no child of the test,
 * so the system reaps it as soon as it is killed, as it does a service.
 */
function liveProcess(): number {
  const program = `${JSON.stringify(process.execPath)} -e "setInterval(() => {}, 1000)"`;
  const spawned = Bun.spawnSync(["sh", "-c", `${program} >/dev/null 2>&1 & echo $!`]);
  const pid = Number(spawned.stdout.toString().trim());
  started.push(pid);
  return pid;
}

/** The store's watch state naming `pid` with its start identity and `version`. */
function writeServiceState(store: StoreHandle, pid: number, version: string): void {
  const files = pulseWatchFiles(store);
  mkdirSync(files.dir, { recursive: true });
  writeFileSync(
    files.state,
    `${JSON.stringify({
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
    })}\n`,
  );
}

const ok = (stdout = ""): UnitCommandResult => ({ exitCode: 0, stdout, stderr: "" });

/**
 * A service manager that records every command and answers for one unit,
 * active or not; with `lookupFails` its lookup of the unit fails.
 */
function scriptedManager(unit: {
  active: boolean;
  pid: number | null;
  lookupFails?: boolean;
}): UnitCommandRunner & {
  readonly calls: string[][];
} {
  const calls: string[][] = [];
  /** launchd was told to stop the agent and not yet to load it again. */
  let unloaded = false;
  return {
    calls,
    run(argv) {
      calls.push([...argv]);
      const [program, ...rest] = argv;
      if (program === "systemctl") {
        const verb = rest[1] ?? "";
        if (verb === "show" && unit.lookupFails === true) {
          return { exitCode: 1, stdout: "", stderr: "Failed to connect to bus" };
        }
        if (verb === "show") {
          return ok(
            `ActiveState=${unit.active ? "active" : "inactive"}\nMainPID=${unit.pid ?? 0}\n`,
          );
        }
        return ok();
      }
      const verb = rest[0] ?? "";
      if (verb === "bootout" || verb === "bootstrap") unloaded = verb === "bootout";
      if (verb === "print" && unit.lookupFails === true && rest[1]?.split("/").length === 3) {
        return { exitCode: 1, stdout: "", stderr: "launchd is busy" };
      }
      if (verb === "print" && unloaded && rest[1]?.split("/").length === 3) {
        return { exitCode: 113, stdout: "", stderr: "Could not find service" };
      }
      if (verb === "print") {
        return ok(
          `\tstate = ${unit.active ? "running" : "not running"}\n\tpid = ${unit.pid ?? 0}\n`,
        );
      }
      return ok();
    },
  };
}

interface Machine {
  readonly dirs: PlatformDirsEnv;
  readonly store: StoreHandle;
  readonly config: string;
}

/**
 * A machine on a store of its own, with a machine config naming that
 * store by `store_root` (the environment's store root is dropped for the
 * test, so each config's store is the one it names).
 */
function machineOnStore(platform: string): Machine {
  const dirs = machineOf(platform);
  const made = makeTestStore("o2b-update-watch-unit-store-a-");
  stores.push(made);
  // The config alone names the store: no environment root.
  delete process.env[STORE_ROOT_ENV];
  const config = join(dirs.home, `config-${stores.length}.yaml`);
  writeFileSync(config, `store_root: ${made.root}\n`);
  const store = openStore({ root: made.root, device: process.env["O2B_DEVICE_ID"]! });
  return { dirs, store, config };
}

/**
 * The ordinary machine: one vault named by the machine config, its store in
 * the vault's own folder, and no store root or vault in any environment.
 */
function machineOnVaultStore(platform: string): Machine {
  const dirs = machineOf(platform);
  delete process.env[STORE_ROOT_ENV];
  const vault = join(dirs.home, "vault");
  mkdirSync(vault, { recursive: true });
  const root = vaultStoreRoot(vault, platform);
  initStore({ root, partitions: ["shared", "private"] });
  const config = join(dirs.home, "config.yaml");
  writeFileSync(config, `vault: ${vault}\n`);
  const store = openStore({ root, device: process.env["O2B_DEVICE_ID"]! });
  return { dirs, store, config };
}

/** A manager whose restart ends the `old` service and starts one of 2.3.1 as `next`. */
function restartingManager(
  platform: string,
  store: StoreHandle,
  old: number,
  next: number,
): UnitCommandRunner & { readonly calls: string[][] } {
  const runner = scriptedManager({ active: true, pid: old });
  const answer = runner.run.bind(runner);
  runner.run = (argv) => {
    const result = answer(argv);
    if (argv.includes(platform === "linux" ? "restart" : "bootstrap")) {
      process.kill(old, "SIGKILL");
      writeServiceState(store, next, "2.3.1");
    }
    return result;
  };
  return runner;
}

/** The facts every case below hands the step besides the store, the config and the folders. */
const FACTS = (platform: string) =>
  ({
    uid: platform === "darwin" ? 501 : 1000,
    running: "2.3.1",
    need: { need: "yes", reason: "this machine serves the web page (pulse_web)" },
    command: COMMAND,
    runtimeDir: null,
    serviceAnswers: () => false,
    answerWaitMs: 300,
    shellWord,
    clock: new SteppedClock(),
  }) as const;

/** A unit the manager is asked about and cannot say whether it runs. */
const lookupFails = (): { active: boolean; pid: number | null; lookupFails: boolean } => ({
  active: true,
  pid: null,
  lookupFails: true,
});

/** The line of a unit left because its store, or this update's, cannot be established. */
const unknownLine = (label: string, path: string, why: string): string =>
  `the ${label} ${path} is left as it is: ${why}; to run a store's service under a unit on ` +
  "purpose, run `o2b install --target <host> --apply` with that store's machine config";

/** A machine whose unit runs this store's service of 2.3.0; `edited` is a unit this version writes anew. */
function runningMachine(platform: string, edited: boolean) {
  const machine = machineOnVaultStore(platform);
  const place = installUnitOf(machine.dirs, machine.config, edited ? "/opt/older/o2b" : COMMAND);
  const old = liveProcess();
  writeServiceState(machine.store, old, "2.3.0");
  return { machine, place, old };
}

/*
 * Whether a service that ran under its unit before the update runs after
 * both steps, the change of the unit and the restart: `lost` holds the
 * sentence the update ends with 1 for, or `null`.
 */
describe.skipIf(!POSIX)("a service that ran before the update", () => {
  const LAUNCHD_SERVICE = "gui/501/open-second-brain.pulse-watch";
  const NOT_NEEDED = { need: "no", reason: "pulse_web is off" } as const;

  const macCases: ReadonlyArray<{
    readonly what: string;
    readonly script: LaunchdScript;
    readonly edited?: boolean;
    readonly unneeded?: boolean;
    readonly started?: false;
    /** The end of the sentence, `LOAD` for the load command; `null` for a service that is not lost. */
    readonly lost: string | null;
  }> = [
    { what: "runs again after a restart", script: {}, lost: null },
    { what: "runs again after its unit changed", script: {}, edited: true, lost: null },
    {
      what: "is not loaded by the restart",
      script: { failedLoads: 99 },
      lost: "does not run after it: start it with `LOAD`",
    },
    {
      what: "is not loaded after its unit changed",
      script: { failedLoads: 99 },
      edited: true,
      lost: "does not run after it: start it with `LOAD`",
    },
    {
      what: "is still ending when the wait is over",
      script: { lingersMs: Infinity },
      edited: true,
      lost: `once \`launchctl print ${LAUNCHD_SERVICE}\` no longer finds it, start it with \`LOAD\``,
    },
    {
      what: "is loaded and ends at once",
      script: {},
      started: false,
      lost: `stop it with \`launchctl bootout ${LAUNCHD_SERVICE}\`, then start it with \`LOAD\``,
    },
    { what: "goes on because its stop was refused", script: { bootoutRefused: true }, lost: null },
    { what: "is needed no more", script: {}, unneeded: true, lost: null },
  ];
  for (const { what, script, edited = false, unneeded = false, started: runs, lost } of macCases) {
    test(`macOS: ${what}`, () => {
      const { machine, place, old } = runningMachine("darwin", edited);
      const facts = FACTS("darwin");
      const launchd = new FakeLaunchd(facts.clock, {
        ...script,
        runs: old,
        start: () => {
          process.kill(old, "SIGKILL");
          if (runs === false) return null;
          const next = liveProcess();
          writeServiceState(machine.store, next, "2.3.1");
          return next;
        },
      });
      const result = pulseWatchUpkeep({
        store: machine.store,
        configPath: machine.config,
        dirs: machine.dirs,
        runner: launchd,
        dryRun: false,
        ...facts,
        ...(unneeded ? { need: NOT_NEEDED } : {}),
      });
      if (unneeded) expect(result.unit.action).toBe("removed");
      if (lost === null) expect(result.lost).toBeNull();
      else {
        expect(result.lost).toEndWith(
          lost.replace("LOAD", `launchctl bootstrap gui/501 ${shellWord(place.path)}`),
        );
      }
      // Whatever failed, the agent is stopped once and its wait is not repeated.
      expect(launchd.calls.filter((argv) => argv[1] === "bootout").length).toBeLessThanOrEqual(1);
      expect(launchd.loadsWhileKnown).toEqual([]);
    });
  }

  test("macOS: a stop that is refused does not say that the agent is not loaded", () => {
    const { machine, old } = runningMachine("darwin", true);
    const facts = FACTS("darwin");
    const { unit, restart } = pulseWatchUpkeep({
      store: machine.store,
      configPath: machine.config,
      dirs: machine.dirs,
      runner: new FakeLaunchd(facts.clock, { runs: old, bootoutRefused: true }),
      dryRun: false,
      ...facts,
    });
    expect([unit.action, restart.action, restart.detail]).toEqual([
      "failed",
      "none",
      "no restart was tried, because the step of the unit failed",
    ]);
  });

  test("macOS: a service that goes on is not lost, from whichever answer on launchd says nothing", () => {
    /** One update of a current service; launchd fails to answer call `from`, or with `lasting` every call from it on. */
    const update = (from: number, lasting: boolean, exitCode: number) => {
      const { machine, place, old } = runningMachine("darwin", false);
      writeServiceState(machine.store, old, "2.3.1");
      const facts = FACTS("darwin");
      const launchd = new FakeLaunchd(facts.clock, { runs: old });
      let calls = 0;
      const { unit, lost } = pulseWatchUpkeep({
        store: machine.store,
        configPath: machine.config,
        dirs: machine.dirs,
        runner: {
          run(argv) {
            calls++;
            const silent = lasting ? calls >= from : calls === from;
            return silent ? { exitCode, stdout: "", stderr: "" } : launchd.run(argv);
          },
        },
        dryRun: false,
        ...facts,
      });
      expect(existsSync(place.path)).toBe(true);
      expect(launchd.calls.map((argv) => argv[1])).not.toContain("bootout");
      return { outcome: [unit.action, lost], calls };
    };
    // The agent, the domain, the agent, why it does not answer, and the agent after both steps.
    expect(update(Infinity, false, 1)).toEqual({ outcome: ["kept", null], calls: 5 });
    for (const exitCode of [1, 127]) {
      for (const [lasting, actions] of [
        [false, ["left", "unavailable", "kept", "kept", "kept"]],
        [true, ["left", "unavailable", "failed", "kept", "kept"]],
      ] as const) {
        for (const [at, action] of actions.entries()) {
          const { outcome } = update(at + 1, lasting, exitCode);
          expect([exitCode, lasting, at + 1, ...outcome]).toEqual([
            exitCode,
            lasting,
            at + 1,
            action,
            null,
          ]);
        }
      }
    }
  });

  test("macOS: a unit needed no more stays while launchd does not answer, and else is stopped first", () => {
    for (const silent of ["everything", "the domain"]) {
      const { machine, place, old } = runningMachine("darwin", false);
      const facts = FACTS("darwin");
      const launchd = new FakeLaunchd(facts.clock, { runs: old });
      const { unit } = pulseWatchUpkeep({
        store: machine.store,
        configPath: machine.config,
        dirs: machine.dirs,
        runner: {
          run: (argv) =>
            silent === "everything" || argv[2] === "gui/501"
              ? { exitCode: 1, stdout: "", stderr: "" }
              : launchd.run(argv),
        },
        dryRun: false,
        ...facts,
        need: NOT_NEEDED,
      });
      const stops = launchd.calls.filter((argv) => argv[1] === "bootout").length;
      expect([silent, unit.action, existsSync(place.path), stops]).toEqual(
        silent === "everything" ? [silent, "left", true, 0] : [silent, "removed", false, 1],
      );
    }
  });

  test("macOS: the agent of a unit needed no more stays until launchd shows that it is gone", () => {
    const answers = (exitCode: number) => ({ exitCode, stdout: "", stderr: "" });
    // The stop fails; then launchd says nothing, still knows the agent, or does not know it.
    for (const [print, goes] of [
      [1, false],
      [0, false],
      [113, true],
    ] as const) {
      const { machine, place, old } = runningMachine("darwin", false);
      const facts = FACTS("darwin");
      const launchd = new FakeLaunchd(facts.clock, { runs: old });
      let asked = false;
      const runner: UnitCommandRunner = {
        run(argv) {
          asked ||= argv[1] === "bootout";
          if (!asked) return launchd.run(argv);
          return answers(argv[1] === "print" && argv[2] === LAUNCHD_SERVICE ? print : 1);
        },
      };
      const step = { configPath: machine.config, dirs: machine.dirs, dryRun: false, ...facts };
      const update = (by: UnitCommandRunner) =>
        pulseWatchUpkeep({ ...step, store: machine.store, runner: by, need: NOT_NEEDED });
      const { unit, restart, lost } = update(runner);
      expect([print, unit.action, existsSync(place.path), lost]).toEqual([
        print,
        goes ? "removed" : "failed",
        !goes,
        null,
      ]);
      if (goes) continue;
      expect(restart.action).toBe("none");
      expect(unit.detail).toBe(
        `the launchd agent ${place.path} is kept, because it may still be loaded: \`launchctl ` +
          `bootout ${LAUNCHD_SERVICE}\` failed: exit 1; run that command, then run this again`,
      );
      // A later run, which finds the agent by its file, finishes the work.
      expect([update(launchd).unit.action, existsSync(place.path)]).toEqual(["removed", false]);
    }
  });

  test("macOS: with no user id known, a unit is left as it is and launchd is asked nothing", () => {
    const { machine, place, old } = runningMachine("darwin", true);
    const unitText = readFileSync(place.path, "utf8");
    const facts = FACTS("darwin");
    const launchd = new FakeLaunchd(facts.clock, { runs: old });
    const { unit, lost } = pulseWatchUpkeep({
      store: machine.store,
      configPath: machine.config,
      dirs: machine.dirs,
      runner: launchd,
      dryRun: false,
      ...facts,
      uid: null,
    });
    expect([unit.action, lost, launchd.calls]).toEqual(["left", null, []]);
    expect(readFileSync(place.path, "utf8")).toBe(unitText);
  });

  test("macOS: with no login session, a unit needed no more still goes", () => {
    const machine = machineOnVaultStore("darwin");
    const place = installUnitOf(machine.dirs, machine.config);
    const result = pulseWatchUpkeep({
      store: machine.store,
      configPath: machine.config,
      dirs: machine.dirs,
      runner: { run: () => ({ exitCode: 112, stdout: "", stderr: "Could not find domain" }) },
      dryRun: false,
      ...FACTS("darwin"),
      need: NOT_NEEDED,
    });
    expect([result.unit.action, existsSync(place.path)]).toEqual(["removed", false]);
  });

  test("Linux: a unit without KillMode, as an earlier release wrote it, is this store's and gets it", () => {
    const { machine, place, old } = runningMachine("linux", false);
    writeFileSync(place.path, readFileSync(place.path, "utf8").replace("KillMode=process\n", ""));
    const next = liveProcess();
    const update = (from: number) =>
      pulseWatchUpkeep({
        store: machine.store,
        configPath: machine.config,
        dirs: machine.dirs,
        runner: restartingManager("linux", machine.store, from, next),
        dryRun: false,
        ...FACTS("linux"),
      });
    expect([update(old).unit.action, readFileSync(place.path, "utf8")]).toEqual([
      "updated",
      expect.stringContaining("\nKillMode=process\n"),
    ]);
    // The next update understands the unit it wrote.
    expect(update(next).unit.action).toBe("kept");
  });

  test("Linux: lost when systemd says that the unit is down or waits to start it again", () => {
    for (const [word, sub, lost] of [
      ["inactive", "dead", true],
      ["failed", "failed", true],
      ["activating", "auto-restart", true],
      ["activating", "auto-restart-queued", true],
      ["activating", "start", false],
      ["active", "running", false],
    ] as const) {
      const { machine, place, old } = runningMachine("linux", false);
      let state = "ActiveState=active\nSubState=running\n";
      const runner: UnitCommandRunner = {
        run(argv) {
          if (argv[2] === "restart") {
            process.kill(old, "SIGKILL");
            state = `ActiveState=${word}\nSubState=${sub}\n`;
          }
          // The manager answers the properties it is asked for and no other.
          const shown = `${state}MainPID=${old}\n`
            .split("\n")
            .filter((line) => argv.includes(line.split("=")[0]!));
          return ok(argv[2] === "show" ? `${shown.join("\n")}\n` : "");
        },
      };
      const result = pulseWatchUpkeep({
        store: machine.store,
        configPath: machine.config,
        dirs: machine.dirs,
        runner,
        dryRun: false,
        ...FACTS("linux"),
      });
      expect([sub, result.lost]).toEqual([
        sub,
        lost
          ? "the service ran before this update and does not run after it: start it with " +
            `\`systemctl --user restart ${place.name}\``
          : null,
      ]);
    }
  });

  test("a manager that says nothing after the restart: lost when no process answers either", () => {
    for (const platform of ["linux", "darwin"]) {
      for (const ended of [true, false]) {
        const { machine, place, old } = runningMachine(platform, false);
        const facts = FACTS(platform);
        const launchd = new FakeLaunchd(facts.clock, { runs: old });
        let silent = false;
        const runner: UnitCommandRunner = {
          run(argv) {
            if (argv.includes("restart") || argv[1] === "bootout") {
              silent = true;
              if (ended) {
                process.kill(old, "SIGKILL");
                while (processAlive(old)) Bun.sleepSync(5);
              }
            }
            if (silent) return { exitCode: 1, stdout: "", stderr: "no answer" };
            return platform === "darwin"
              ? launchd.run(argv)
              : ok(argv[2] === "show" ? `ActiveState=active\nMainPID=${old}\n` : "");
          },
        };
        const { restart, lost } = pulseWatchUpkeep({
          store: machine.store,
          configPath: machine.config,
          dirs: machine.dirs,
          runner,
          dryRun: false,
          ...facts,
        });
        const advice =
          platform === "linux"
            ? `start it with \`systemctl --user restart ${place.name}\``
            : `stop it with \`launchctl bootout ${LAUNCHD_SERVICE}\`, then start it with ` +
              `\`launchctl bootstrap gui/501 ${shellWord(place.path)}\``;
        expect([platform, ended, lost]).toEqual([
          platform,
          ended,
          ended
            ? "the service ran before this update and does not answer after it, and the service " +
              `manager does not say whether it runs: ${advice}`
            : null,
        ]);
        expect(restart.action).toBe("failed");
        expect(restart.detail).toEndWith(
          `; the service manager does not say whether the service runs: ${advice}`,
        );
      }
    }
  });
});

describe.skipIf(!POSIX)("o2b update and a unit that serves another store", () => {
  for (const [platform, label] of [
    ["linux", "systemd user unit"],
    ["darwin", "launchd agent"],
  ] as const) {
    test(`${platform}: a unit serving store A is left as it is by an update with config B`, () => {
      // The machine: its unit serves store A, whose older service runs under it.
      const a = machineOnStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      const old = liveProcess();
      writeServiceState(a.store, old, "2.3.0");
      const unitText = readFileSync(place.path, "utf8");
      // This update resolves store B from another config on the same machine.
      const b = machineOnStore(platform);
      const runner = scriptedManager({ active: true, pid: old });
      for (const dryRun of [false, true]) {
        const result = pulseWatchUpkeep({
          store: b.store,
          configPath: b.config,
          dirs: a.dirs,
          uid: platform === "darwin" ? 501 : 1000,
          runner,
          running: "2.3.1",
          dryRun,
          need: { need: "yes", reason: "this machine serves the web page (pulse_web)" },
          command: COMMAND,
          runtimeDir: null,
          serviceAnswers: () => false,
          answerWaitMs: 300,
          shellWord,
        });
        expect(result.unit).toEqual({
          action: "other-store",
          kind: place.kind,
          path: place.path,
          detail:
            `the ${label} ${place.path} serves another store than the one this machine config ` +
            "names; left as it is: to run this store's service under a unit, run `o2b install " +
            "--target <host> --apply` with this machine config",
        });
        expect(result.restart).toEqual({
          action: "none",
          version: null,
          detail: "the unit is left as it is",
        });
        expect(describePulseWatchUnit(result.unit)).toBe(
          `pulse watch service: the ${label} ${place.path} serves another store than the one this ` +
            "machine config names; left as it is: to run this store's service under a unit, run " +
            "`o2b install --target <host> --apply` with this machine config",
        );
      }
      // Nothing was rewritten, asked or stopped: the manager was asked nothing.
      expect(runner.calls).toEqual([]);
      expect(readFileSync(place.path, "utf8")).toBe(unitText);
      expect(processAlive(old)).toBe(true);
      expect(readPulseWatchState(pulseWatchFiles(a.store).state)?.pid).toBe(old);
    });

    test(`${platform}: the ordinary machine (one vault, its own store, no override) keeps the unit and restarts its older service`, () => {
      const a = machineOnVaultStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      // The unit records no store root and no vault: its store comes from its config's vault.
      expect(readFileSync(place.path, "utf8")).not.toContain(STORE_ROOT_ENV);
      expect(readFileSync(place.path, "utf8")).not.toContain("VAULT_DIR");
      const old = liveProcess();
      writeServiceState(a.store, old, "2.3.0");
      const next = liveProcess();
      const runner = restartingManager(platform, a.store, old, next);
      const result = pulseWatchUpkeep({
        store: a.store,
        configPath: a.config,
        dirs: a.dirs,
        runner,
        dryRun: false,
        ...FACTS(platform),
      });
      expect(result.unit.action).toBe("kept");
      expect(result.restart.action).toBe("restarted");
      expect(result.restart.detail).toEndWith(`now runs 2.3.1 (pid ${next})`);
      expect(runner.calls).toContainEqual(
        platform === "linux"
          ? ["systemctl", "--user", "restart", place.name]
          : ["launchctl", "bootout", `gui/501/${place.name}`],
      );
      expect(processAlive(next)).toBe(true);
    });

    test(`${platform}: an update that finds no store leaves the unit as it is`, () => {
      const a = machineOnStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      const old = liveProcess();
      writeServiceState(a.store, old, "2.3.0");
      const unitText = readFileSync(place.path, "utf8");
      const runner = scriptedManager({ active: true, pid: old });
      for (const dryRun of [false, true]) {
        const result = pulseWatchUpkeep({
          store: null,
          configPath: a.config,
          dirs: a.dirs,
          runner,
          dryRun,
          ...FACTS(platform),
          need: { need: "no", reason: "this machine is not on the brain store" },
        });
        expect(result.unit).toEqual({
          action: "store-unknown",
          kind: place.kind,
          path: place.path,
          detail: unknownLine(
            label,
            place.path,
            "this update finds no brain store, so the store the unit serves cannot be compared " +
              "with this update's",
          ),
        });
        expect(result.restart).toEqual({
          action: "none",
          version: null,
          detail: "the unit is left as it is",
        });
      }
      expect(runner.calls).toEqual([]);
      expect(readFileSync(place.path, "utf8")).toBe(unitText);
      expect(processAlive(old)).toBe(true);
    });

    test(`${platform}: a store root in the updater's environment does not move the unit's store: left as it is`, () => {
      // The unit of store A, written with no store root in its environment.
      const a = machineOnStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      const old = liveProcess();
      writeServiceState(a.store, old, "2.3.0");
      const unitText = readFileSync(place.path, "utf8");
      // The update runs with A's config, but its shell names store B.
      const b = machineOnStore(platform);
      const dirs: PlatformDirsEnv = {
        ...a.dirs,
        env: { ...a.dirs.env, [STORE_ROOT_ENV]: b.store.root },
      };
      const runner = scriptedManager({ active: true, pid: old });
      const result = pulseWatchUpkeep({
        store: b.store,
        configPath: a.config,
        dirs,
        runner,
        dryRun: false,
        ...FACTS(platform),
      });
      expect(result.unit.action).toBe("other-store");
      expect(result.restart.action).toBe("none");
      expect(runner.calls).toEqual([]);
      expect(readFileSync(place.path, "utf8")).toBe(unitText);
      expect(processAlive(old)).toBe(true);
    });

    test.skipIf(CHMOD_CANNOT_DENY)(
      `${platform}: a unit that cannot be read is left as it is`,
      () => {
        const a = machineOnVaultStore(platform);
        const place = installUnitOf(a.dirs, a.config);
        const unitText = readFileSync(place.path, "utf8");
        chmodSync(place.path, 0o000);
        const runner = scriptedManager({ active: true, pid: null });
        try {
          const result = pulseWatchUpkeep({
            store: a.store,
            configPath: a.config,
            dirs: a.dirs,
            runner,
            dryRun: false,
            ...FACTS(platform),
          });
          expect(result.unit).toEqual({
            action: "store-unknown",
            kind: place.kind,
            path: place.path,
            detail: unknownLine(label, place.path, "the unit cannot be read"),
          });
          expect(result.restart.action).toBe("none");
          expect(runner.calls).toEqual([]);
        } finally {
          chmodSync(place.path, 0o644);
        }
        expect(readFileSync(place.path, "utf8")).toBe(unitText);
      },
    );

    test(`${platform}: a unit this product did not write is left as it is`, () => {
      const a = machineOnVaultStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      const foreign = readFileSync(place.path, "utf8").replaceAll(
        "Kept by Open Second Brain",
        "Mine",
      );
      writeFileSync(place.path, foreign);
      const runner = scriptedManager({ active: true, pid: null });
      const result = pulseWatchUpkeep({
        store: a.store,
        configPath: a.config,
        dirs: a.dirs,
        runner,
        dryRun: false,
        ...FACTS(platform),
      });
      expect(result.unit).toEqual({
        action: "store-unknown",
        kind: place.kind,
        path: place.path,
        detail: unknownLine(label, place.path, "it is not a unit Open Second Brain wrote"),
      });
      expect(runner.calls).toEqual([]);
      expect(readFileSync(place.path, "utf8")).toBe(foreign);
    });

    /*
     * The running service's own state is the evidence of which store it
     * serves (design D7.6): when this store's state names a live service
     * that is not the unit's process, nothing restarts the unit.
     */
    test(`${platform}: a unit that runs another process than this store's service is not restarted`, () => {
      const a = machineOnVaultStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      const service = liveProcess();
      writeServiceState(a.store, service, "2.3.0");
      const other = liveProcess();
      const unitText = readFileSync(place.path, "utf8");
      const runner = scriptedManager({ active: true, pid: other });
      const result = pulseWatchUpkeep({
        store: a.store,
        configPath: a.config,
        dirs: a.dirs,
        runner,
        dryRun: false,
        ...FACTS(platform),
      });
      expect(result.unit).toEqual({
        action: "left",
        kind: place.kind,
        path: place.path,
        detail:
          `the ${label} ${place.path} is left as it is: it runs pid ${other}, but this store's ` +
          `service is pid ${service}`,
      });
      expect(result.restart.action).toBe("not-the-unit");
      // The manager was only asked what the unit runs.
      expect(runner.calls.every((argv) => argv.includes("show") || argv.includes("print"))).toBe(
        true,
      );
      expect(readFileSync(place.path, "utf8")).toBe(unitText);
      expect(processAlive(service)).toBe(true);
      expect(processAlive(other)).toBe(true);
    });

    test(`${platform}: a unit whose service runs a newer version than this update's is left as it is`, () => {
      const a = machineOnStore(platform);
      const place = installUnitOf(a.dirs, a.config);
      const newer = liveProcess();
      writeServiceState(a.store, newer, "2.3.2");
      const unitText = readFileSync(place.path, "utf8");
      const runner = scriptedManager({ active: true, pid: newer });
      const result = pulseWatchUpkeep({
        store: a.store,
        configPath: a.config,
        dirs: a.dirs,
        uid: platform === "darwin" ? 501 : 1000,
        runner,
        running: "2.3.1",
        dryRun: false,
        need: { need: "yes", reason: "this machine serves the web page (pulse_web)" },
        command: COMMAND,
        runtimeDir: null,
        serviceAnswers: () => false,
        answerWaitMs: 300,
        shellWord,
      });
      expect(result.unit).toEqual({
        action: "left",
        kind: place.kind,
        path: place.path,
        detail:
          `the ${label} ${place.path} is left as it is: its service runs 2.3.2, newer than this ` +
          "update's 2.3.1",
      });
      expect(result.restart.action).toBe("none");
      expect(runner.calls).toEqual([]);
      expect(readFileSync(place.path, "utf8")).toBe(unitText);
      expect(processAlive(newer)).toBe(true);
    });

    /*
     * A relative path among the unit's facts is the service's to resolve,
     * against the folder its manager starts it in (closure review of the
     * asks, second round, finding 1): never against the folder `o2b update`
     * runs in, even when that folder holds a store of the same name.
     */
    test(`${platform}: relative paths in the unit resolve against its own start folder, not the update's`, () => {
      const work = mkTemp("o2b-update-watch-unit-relative-");
      initStore({ root: join(work, "relative-store"), partitions: ["shared", "private"] });
      const vaultStore = vaultStoreRoot(join(work, "relative-vault"), platform);
      initStore({ root: vaultStore, partitions: ["shared", "private"] });
      // A folder name of blanks is a name to the readers of the base folders.
      const blankData = join(work, "   ", "open-second-brain", "store");
      initStore({ root: blankData, partitions: ["shared", "private"] });
      writeFileSync(join(work, "config.yaml"), "store_root: relative-store\n");
      const cases: ReadonlyArray<{
        readonly env: Record<string, string>;
        readonly config: "absolute" | "relative";
        /** What the machine config the unit names says. */
        readonly says?: string;
        /** The vault of the profile that is active beside that config. */
        readonly profileVault?: string;
        readonly root: string;
        readonly action: PulseWatchUnitAction;
      }> = [
        {
          env: { [STORE_ROOT_ENV]: "relative-store" },
          config: "absolute",
          root: join(work, "relative-store"),
          action: "other-store",
        },
        {
          env: { VAULT_DIR: "relative-vault" },
          config: "absolute",
          root: vaultStore,
          action: "other-store",
        },
        {
          env: { XDG_DATA_HOME: "   " },
          config: "absolute",
          root: blankData,
          action: "other-store",
        },
        {
          env: {},
          config: "absolute",
          says: "vault: relative-vault\n",
          root: vaultStore,
          action: "other-store",
        },
        {
          env: {},
          config: "absolute",
          profileVault: "relative-vault",
          root: vaultStore,
          action: "other-store",
        },
        {
          env: {},
          config: "relative",
          root: join(work, "relative-store"),
          action: "store-unknown",
        },
      ];
      const saved = process.cwd();
      try {
        for (const one of cases) {
          const base = machineOf(platform);
          delete process.env[STORE_ROOT_ENV];
          const dirs: PlatformDirsEnv = { ...base, env: { ...base.env, ...one.env } };
          const absolute = join(base.home, "machine-config.yaml");
          writeFileSync(absolute, one.says ?? "# no store named here\n");
          if (one.profileVault !== undefined) {
            writeFileSync(
              join(base.home, "profiles.json"),
              JSON.stringify({ active: "p", profiles: { p: { vault: one.profileVault } } }),
            );
          }
          const place = installUnitOf(dirs, one.config === "absolute" ? absolute : "config.yaml");
          const unitText = readFileSync(place.path, "utf8");
          const runner = scriptedManager({ active: false, pid: null });
          // The update runs from the folder that holds a store under the same relative name.
          process.chdir(work);
          const result = pulseWatchUpkeep({
            store: openStore({ root: one.root, device: process.env["O2B_DEVICE_ID"]! }),
            configPath: join(work, "config.yaml"),
            dirs,
            runner,
            dryRun: false,
            ...FACTS(platform),
          });
          process.chdir(saved);
          expect(result.unit.action).toBe(one.action);
          expect(runner.calls).toEqual([]);
          expect(readFileSync(place.path, "utf8")).toBe(unitText);
        }
      } finally {
        process.chdir(saved);
      }
    });

    test(`${platform}: a blank vault or store root names none, so a unit of this store is still known as its own`, () => {
      const blank = "   ";
      for (const named of ["VAULT_DIR", STORE_ROOT_ENV, "config", "profile"]) {
        const base = machineOf(platform);
        delete process.env[STORE_ROOT_ENV];
        // The store lies below the start folder, where a store may not lie in a vault.
        const root = join(base.home, "data");
        initStore({ root, partitions: ["shared", "private"] });
        const variable = named === "VAULT_DIR" || named === STORE_ROOT_ENV;
        const dirs = variable ? { ...base, env: { ...base.env, [named]: blank } } : base;
        const config = join(base.home, "config.yaml");
        const vault = named === "config" ? `vault: "${blank}"\n` : "";
        writeFileSync(config, `store_root: ${root}\n${vault}`);
        if (named === "profile") {
          writeFileSync(
            join(base.home, "profiles.json"),
            JSON.stringify({ active: "p", profiles: { p: { vault: blank } } }),
          );
        }
        installUnitOf(dirs, config);
        const result = pulseWatchUpkeep({
          store: openStore({ root, device: process.env["O2B_DEVICE_ID"]! }),
          configPath: config,
          dirs,
          runner: scriptedManager({ active: false, pid: null }),
          dryRun: true,
          ...FACTS(platform),
        });
        expect([named, result.unit.action]).toEqual([named, "kept"]);
      }
    });

    /*
     * The decision table of an existing unit (closure review of the asks,
     * second round, finding 2): a running unit is rewritten or restarted
     * only with the positive agreement of this store's watch state; a
     * stopped unit of this store may be rewritten and started; no unit is
     * installed; a unit of another store is left whatever it runs. Each
     * unit here names an older command, so the update would rewrite it.
     */
    describe(`${platform}: the decision table`, () => {
      const OLD_COMMAND = "/opt/older/o2b";
      /** The step for `machine` with `runner`. */
      const upkeep = (
        machine: Machine,
        runner: UnitCommandRunner,
        configPath: string = machine.config,
      ) =>
        pulseWatchUpkeep({
          store: machine.store,
          configPath,
          dirs: machine.dirs,
          runner,
          dryRun: false,
          ...FACTS(platform),
        });
      const loadCommand = platform === "linux" ? "restart" : "bootstrap";

      test("no unit: installed", () => {
        const a = machineOnVaultStore(platform);
        const runner = scriptedManager({ active: false, pid: null });
        const result = upkeep(a, runner);
        expect(result.unit.action).toBe("installed");
        expect(runner.calls.some((argv) => argv.includes(loadCommand))).toBe(true);
      });

      test("a stopped unit of this store: rewritten and started", () => {
        const a = machineOnVaultStore(platform);
        const place = installUnitOf(a.dirs, a.config, OLD_COMMAND);
        const runner = scriptedManager({ active: false, pid: null });
        const result = upkeep(a, runner);
        expect(result.unit.action).toBe("updated");
        expect(readFileSync(place.path, "utf8")).toContain(COMMAND);
        expect(runner.calls.some((argv) => argv.includes(loadCommand))).toBe(true);
      });

      test("a running unit whose process this store's state names: rewritten and restarted", () => {
        const a = machineOnVaultStore(platform);
        const place = installUnitOf(a.dirs, a.config, OLD_COMMAND);
        const service = liveProcess();
        writeServiceState(a.store, service, "2.3.1");
        const runner = scriptedManager({ active: true, pid: service });
        const result = upkeep(a, runner);
        expect(result.unit.action).toBe("updated");
        expect(readFileSync(place.path, "utf8")).toContain(COMMAND);
        expect(runner.calls.some((argv) => argv.includes(loadCommand))).toBe(true);
      });

      test("a running unit and no watch state: left as it is", () => {
        const a = machineOnVaultStore(platform);
        const place = installUnitOf(a.dirs, a.config, OLD_COMMAND);
        const unitText = readFileSync(place.path, "utf8");
        const running = liveProcess();
        const runner = scriptedManager({ active: true, pid: running });
        const result = upkeep(a, runner);
        expect(result.unit).toEqual({
          action: "left",
          kind: place.kind,
          path: place.path,
          detail:
            `the ${label} ${place.path} is left as it is: it runs pid ${running}, and this ` +
            "store's watch state names no running service, so that process is not confirmed as " +
            "this store's",
        });
        expect(result.restart.action).toBe("none");
        expect(runner.calls.every((argv) => argv.includes("show") || argv.includes("print"))).toBe(
          true,
        );
        expect(readFileSync(place.path, "utf8")).toBe(unitText);
        expect(processAlive(running)).toBe(true);
      });

      test("a running unit with no main process the manager names: left as it is", () => {
        const a = machineOnVaultStore(platform);
        const place = installUnitOf(a.dirs, a.config, OLD_COMMAND);
        const unitText = readFileSync(place.path, "utf8");
        writeServiceState(a.store, liveProcess(), "2.3.0");
        const runner = scriptedManager({ active: true, pid: null });
        const result = upkeep(a, runner);
        expect(result.unit).toEqual({
          action: "left",
          kind: place.kind,
          path: place.path,
          detail:
            `the ${label} ${place.path} is left as it is: it runs, and the service manager names ` +
            "no main process of it",
        });
        expect(readFileSync(place.path, "utf8")).toBe(unitText);
      });

      test("a running unit whose lookup fails: left as it is", () => {
        const a = machineOnVaultStore(platform);
        const place = installUnitOf(a.dirs, a.config, OLD_COMMAND);
        const unitText = readFileSync(place.path, "utf8");
        writeServiceState(a.store, liveProcess(), "2.3.0");
        const runner = scriptedManager(lookupFails());
        const result = upkeep(a, runner);
        expect(result.unit).toEqual({
          action: "left",
          kind: place.kind,
          path: place.path,
          detail:
            `the ${label} ${place.path} is left as it is: the service manager does not say ` +
            "whether it runs",
        });
        expect(result.restart.action).toBe("none");
        expect(runner.calls.every((argv) => argv.includes("show") || argv.includes("print"))).toBe(
          true,
        );
        expect(readFileSync(place.path, "utf8")).toBe(unitText);
      });

      test("a unit of another store is left whatever it runs, and the manager is asked nothing", () => {
        for (const state of [
          "stopped",
          "agrees",
          "no state",
          "another pid",
          "lookup fails",
        ] as const) {
          const a = machineOnVaultStore(platform);
          const place = installUnitOf(a.dirs, a.config, OLD_COMMAND);
          const unitText = readFileSync(place.path, "utf8");
          const service = liveProcess();
          if (state === "agrees" || state === "another pid")
            writeServiceState(a.store, service, "2.3.0");
          const runner =
            state === "stopped"
              ? scriptedManager({ active: false, pid: null })
              : state === "lookup fails"
                ? scriptedManager(lookupFails())
                : state === "another pid"
                  ? scriptedManager({ active: true, pid: liveProcess() })
                  : scriptedManager({ active: true, pid: service });
          // This update runs on another store, named by a config of its own.
          const b = machineOnStore(platform);
          const result = pulseWatchUpkeep({
            store: b.store,
            configPath: b.config,
            dirs: a.dirs,
            runner,
            dryRun: false,
            ...FACTS(platform),
          });
          expect([state, result.unit.action]).toEqual([state, "other-store"]);
          expect(runner.calls).toEqual([]);
          expect(readFileSync(place.path, "utf8")).toBe(unitText);
        }
      });
    });
  }

  test("systemd: a unit edited to read an environment file is left as it is", () => {
    const a = machineOnVaultStore("linux");
    const place = installUnitOf(a.dirs, a.config);
    const edited = readFileSync(place.path, "utf8").replace(
      "[Service]\n",
      "[Service]\nEnvironmentFile=/etc/elsewhere.env\n",
    );
    writeFileSync(place.path, edited);
    const runner = scriptedManager({ active: true, pid: null });
    const result = pulseWatchUpkeep({
      store: a.store,
      configPath: a.config,
      dirs: a.dirs,
      runner,
      dryRun: false,
      ...FACTS("linux"),
    });
    expect(result.unit).toEqual({
      action: "store-unknown",
      kind: place.kind,
      path: place.path,
      detail: unknownLine(
        "systemd user unit",
        place.path,
        "it carries a setting Open Second Brain does not write (EnvironmentFile=)",
      ),
    });
    expect(runner.calls).toEqual([]);
    expect(readFileSync(place.path, "utf8")).toBe(edited);
  });

  /*
   * The unit parser (closure review of the asks, second round, finding 6):
   * spaces around `=` are read as systemd reads them, and any line it
   * cannot account for that could change the service's store or
   * configuration makes the store unknown, so the unit is left as it is.
   */
  test("systemd: assignments with spaces are read as systemd reads them, and what is not understood is refused", () => {
    const cases: ReadonlyArray<
      readonly [string, (text: string, path: string) => string, PulseWatchUnitAction]
    > = [
      [
        "an environment assignment with spaces around its sign",
        (text) =>
          text.replace(
            "[Service]\n",
            '[Service]\nEnvironment = "OPEN_SECOND_BRAIN_STORE_ROOT=/elsewhere/store"\n',
          ),
        "other-store",
      ],
      [
        "an environment file with spaces around its sign",
        (text) => text.replace("[Service]\n", "[Service]\nEnvironmentFile = /etc/elsewhere.env\n"),
        "store-unknown",
      ],
      [
        "an unquoted environment assignment",
        (text) =>
          text.replace(
            "[Service]\n",
            "[Service]\nEnvironment=OPEN_SECOND_BRAIN_STORE_ROOT=/elsewhere/store\n",
          ),
        "store-unknown",
      ],
      [
        "two assignments on one environment line",
        (text) =>
          text.replace(
            "[Service]\n",
            '[Service]\nEnvironment="A=1" "OPEN_SECOND_BRAIN_STORE_ROOT=/elsewhere"\n',
          ),
        "store-unknown",
      ],
      [
        "a specifier in an environment value",
        (text) =>
          text.replace(
            "[Service]\n",
            '[Service]\nEnvironment="OPEN_SECOND_BRAIN_STORE_ROOT=%h/store"\n',
          ),
        "store-unknown",
      ],
      [
        "a working folder",
        (text) => text.replace("[Service]\n", "[Service]\nWorkingDirectory = /srv\n"),
        "store-unknown",
      ],
      [
        "a line continued on the next one",
        (text) => text.replace("[Service]\n", '[Service]\nEnvironment="A=1" \\\n  "B=2"\n'),
        "store-unknown",
      ],
      [
        "another command",
        (text) => text.replace(/^ExecStart=.*$/mu, "ExecStart=/usr/bin/env o2b brain pulse watch"),
        "store-unknown",
      ],
      [
        "a section this product does not write",
        (text) => `${text}\n[X-Other]\nKey=value\n`,
        "store-unknown",
      ],
      [
        "a drop-in folder beside it",
        (text, path) => (mkdirSync(`${path}.d`), text),
        "store-unknown",
      ],
      [
        "a setting of its own written with spaces",
        (text) => text.replace("Restart=on-failure", "Restart = on-failure"),
        "updated",
      ],
    ];
    for (const [what, edit, action] of cases) {
      const a = machineOnVaultStore("linux");
      const place = installUnitOf(a.dirs, a.config);
      const edited = edit(readFileSync(place.path, "utf8"), place.path);
      writeFileSync(place.path, edited);
      const runner = scriptedManager({ active: false, pid: null });
      const result = pulseWatchUpkeep({
        store: a.store,
        configPath: a.config,
        dirs: a.dirs,
        runner,
        dryRun: false,
        ...FACTS("linux"),
      });
      expect([what, result.unit.action]).toEqual([what, action]);
      if (action !== "updated") {
        expect([what, runner.calls]).toEqual([what, []]);
        expect(readFileSync(place.path, "utf8")).toBe(edited);
      }
    }
  });

  test("launchd: a key or a value form this product does not write is refused", () => {
    const cases: ReadonlyArray<readonly [string, (text: string) => string]> = [
      [
        "another top-level key",
        (text) =>
          text.replace(
            "  <key>RunAtLoad</key>",
            "  <key>StandardOutPath</key>\n  <string>/tmp/o</string>\n  <key>RunAtLoad</key>",
          ),
      ],
      [
        "an environment value that is no string",
        (text) =>
          text.replace(
            "    <key>PATH</key>",
            "    <key>OPEN_SECOND_BRAIN_STORE_ROOT</key>\n    <integer>1</integer>\n    <key>PATH</key>",
          ),
      ],
      [
        "a numeric character reference",
        (text) => text.replace("<key>PATH</key>", "<key>P&#65;TH</key>"),
      ],
    ];
    for (const [what, edit] of cases) {
      const a = machineOnVaultStore("darwin");
      const place = installUnitOf(a.dirs, a.config);
      const edited = edit(readFileSync(place.path, "utf8"));
      expect(edited).not.toBe(readFileSync(place.path, "utf8"));
      writeFileSync(place.path, edited);
      const runner = scriptedManager({ active: false, pid: null });
      const result = pulseWatchUpkeep({
        store: a.store,
        configPath: a.config,
        dirs: a.dirs,
        runner,
        dryRun: false,
        ...FACTS("darwin"),
      });
      expect([what, result.unit.action]).toEqual([what, "store-unknown"]);
      expect([what, runner.calls]).toEqual([what, []]);
      expect(readFileSync(place.path, "utf8")).toBe(edited);
    }
  });

  test("the systemd and launchd units have the names and places this product gives them", () => {
    const linux = machineOf("linux");
    expect(pulseWatchUnitPlace(linux)).toEqual({
      kind: "systemd",
      path: join(
        linux.env["XDG_CONFIG_HOME"]!,
        "systemd",
        "user",
        "open-second-brain-pulse-watch.service",
      ),
      name: "open-second-brain-pulse-watch.service",
    });
    const darwin = machineOf("darwin");
    expect(pulseWatchUnitPlace(darwin)).toEqual({
      kind: "launchd",
      path: join(darwin.home, "Library", "LaunchAgents", "open-second-brain.pulse-watch.plist"),
      name: "open-second-brain.pulse-watch",
    });
  });
});
