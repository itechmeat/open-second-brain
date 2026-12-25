/**
 * `o2b update` and an older watch service (change
 * stale-session-after-update, design D7.6; spec `pulse-owner-asks` "An
 * older watch service is replaced by an update"): the service records its
 * version in its state file, and the update restarts the unit that runs it
 * only when the unit is this product's, the manager reports it active
 * with a main process, that process is the one this store's watch state
 * names, and that state names a version older than the update's (none
 * counts as older). It says "restarted" only once a new process answers
 * naming the update's version; every other case is left as it is with
 * one line saying what was found and what the owner can run.
 *
 * The service manager is a scripted runner that records every command and
 * answers the unit's state; the services are real processes the test
 * starts (detached, so the system reaps them once killed), named by the
 * store's state file with their start identity, and a restart the script
 * performs ends the old process and starts a new one that writes its own
 * state, as a real unit would. Every folder is the test's own; no real
 * service manager is asked. launchd is the fake of the unit's own tests,
 * whose waits take no real time.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  describePulseWatchRestart,
  restartOlderPulseWatch,
  type PulseWatchRestartInput,
  type UnitCommandResult,
  type UnitCommandRunner,
} from "../../src/cli/install/pulse-watch-unit.ts";
import type { PlatformDirsEnv } from "../../src/core/paths/index.ts";
import { startPulseWatch, type PulseWatchService } from "../../src/core/pages/pulse/watch.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  readPulseWatchState,
} from "../../src/core/pages/pulse/watch-state.ts";
import {
  PULSE_WATCH_LAUNCHD_LABEL,
  PULSE_WATCH_SYSTEMD_UNIT,
  pulseWatchUnitPlace,
} from "../../src/core/pages/pulse/watch-unit.ts";
import { processAlive } from "../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../src/core/version.ts";
import { shellWord } from "../../src/core/shell-quote.ts";
import {
  FakeLaunchd,
  SteppedClock,
  type LaunchdScript,
} from "../core/install/fixtures/pulse-watch-unit.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { enterMachine, TestClock, watchedMachine } from "../core/pulse/fixtures/watch.ts";
import { PULSE_VIEW_OPERATIONS } from "../helpers/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const leave: Array<() => void> = [];
const started: number[] = [];
afterEach(async () => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already ended
    }
  }
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const POSIX = process.platform !== "win32";
const SYSTEMD_SERVICE = PULSE_WATCH_SYSTEMD_UNIT;
const LAUNCHD_SERVICE = `gui/501/${PULSE_WATCH_LAUNCHD_LABEL}`;

/** A machine of `platform` in a folder of its own: its home, its config base, its store state. */
function machineOf(platform: string): {
  readonly dirs: PlatformDirsEnv;
  readonly store: { readonly deviceStateDir: string };
} {
  const root = mkTemp("o2b-update-watch-restart-");
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return {
    dirs: { platform, home, env: { HOME: home, XDG_CONFIG_HOME: join(root, "config") } },
    store: { deviceStateDir: join(root, "state") },
  };
}

/** The unit of `dirs`' machine, installed. */
function installUnit(dirs: PlatformDirsEnv): string {
  const place = pulseWatchUnitPlace(dirs)!;
  mkdirSync(join(place.path, ".."), { recursive: true });
  writeFileSync(place.path, "a unit\n");
  return place.path;
}

/**
 * A process that lives until it is stopped and is no child of the test
 * (started through a shell that exits at once), so the system reaps it as
 * soon as it is killed, as it does a service.
 */
function liveProcess(): number {
  const program = `${JSON.stringify(process.execPath)} -e "setInterval(() => {}, 1000)"`;
  const spawned = Bun.spawnSync(["sh", "-c", `${program} >/dev/null 2>&1 & echo $!`]);
  const pid = Number(spawned.stdout.toString().trim());
  started.push(pid);
  return pid;
}

/** A child of the test, on every platform, that lives until `afterEach` ends it. */
function liveChild(): number {
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  started.push(child.pid);
  return child.pid;
}

/** A running service of the store: a live process its state file names, with `version`. */
function runningService(
  store: { readonly deviceStateDir: string },
  version: string | undefined,
): number {
  const pid = liveProcess();
  writeServiceState(store, pid, processStartIdentity(pid), version);
  return pid;
}

/** The store's watch state naming `pid` with its start identity `identity` and `version`. */
function writeServiceState(
  store: { readonly deviceStateDir: string },
  pid: number,
  identity: string | null,
  version: string | undefined,
): void {
  const files = pulseWatchFiles(store);
  mkdirSync(files.dir, { recursive: true });
  writeFileSync(
    files.state,
    `${JSON.stringify({
      schema: PULSE_WATCH_STATE_SCHEMA,
      pid,
      started: identity,
      instance: `service-${pid}`,
      since: new Date().toISOString(),
      interval_s: 60,
      writer: true,
      last_check_at: new Date().toISOString(),
      snapshot: "complete",
      web: "off",
      web_address: null,
      web_message: null,
      ...(version !== undefined ? { version } : {}),
    })}\n`,
  );
}

/** Whether `pid` ends within a few seconds (the system reaps a killed service). */
async function ends(pid: number): Promise<boolean> {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (!processAlive(pid)) return true;
    // oxlint-disable-next-line no-await-in-loop -- polling one process
    await Bun.sleep(50);
  }
  return !processAlive(pid);
}

/** What the scripted manager answers and does. */
interface ManagerScript {
  /** The unit's state: active with a main process, or not (`state`: systemd's word, when another than these two). */
  unit: { active: boolean; pid: number | null; state?: string };
  /** What a restart does when it goes through. */
  onStart?: () => void;
  /** Exit codes of the commands, in order of their call, by their verb; 0 when none is left. */
  exits?: Record<string, number[]>;
}

const ok = (stdout = ""): UnitCommandResult => ({ exitCode: 0, stdout, stderr: "" });

/** A service manager that records every command and answers from `script`. */
function scriptedManager(
  script: ManagerScript,
): UnitCommandRunner & { readonly calls: string[][] } {
  const calls: string[][] = [];
  const exitOf = (verb: string): number => script.exits?.[verb]?.shift() ?? 0;
  return {
    calls,
    run(argv) {
      calls.push([...argv]);
      const [program, ...rest] = argv;
      if (program === "systemctl") {
        const verb = rest[1] ?? "";
        if (verb === "show") {
          const { active, pid, state } = script.unit;
          const word = state ?? (active ? "active" : "inactive");
          return ok(`ActiveState=${word}\nMainPID=${pid ?? 0}\n`);
        }
        const exit = exitOf(verb);
        if (exit !== 0) return { exitCode: exit, stdout: "", stderr: `${verb} refused` };
        if (verb === "restart") script.onStart?.();
        return ok();
      }
      throw new Error(`the script answers systemd alone, not ${argv.join(" ")}`);
    },
  };
}

/** The step's input for `machine`, an update of 2.3.1 by default. */
function inputOf(
  machine: ReturnType<typeof machineOf>,
  runner: UnitCommandRunner,
  over: Partial<PulseWatchRestartInput> = {},
): PulseWatchRestartInput {
  return {
    store: machine.store,
    dirs: machine.dirs,
    runner,
    uid: machine.dirs.platform === "darwin" ? 501 : 1000,
    running: "2.3.1",
    dryRun: false,
    answerWaitMs: 5000,
    shellWord,
    ...over,
  };
}

/**
 * A Mac whose installed agent runs this store's service of 2.3.0, and the
 * restart of it by launchd as `script` says.
 */
function macMachine() {
  const machine = machineOf("darwin");
  const plist = installUnit(machine.dirs);
  const old = runningService(machine.store, "2.3.0");
  const restart = (script: LaunchdScript) => {
    const clock = new SteppedClock();
    const launchd = new FakeLaunchd(clock, { runs: old, ...script });
    return { launchd, result: restartOlderPulseWatch(inputOf(machine, launchd, { clock })) };
  };
  return { machine, plist, old, restart };
}

/** A restart that ends `old` and starts a service of `version`, as the unit would. */
function replaces(
  machine: ReturnType<typeof machineOf>,
  script: ManagerScript,
  old: number,
  version: string | undefined,
): () => void {
  return () => {
    process.kill(old, "SIGKILL");
    const next = runningService(machine.store, version);
    script.unit = { active: true, pid: next };
  };
}

describe("the watch state names its version", () => {
  test("a service records the version it runs in its state file", async () => {
    const w = watchedMachine(stores, mkTemp, "dev-a", { keys: { pulse_web: "off" } });
    leave.push(enterMachine(w));
    const run = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    if (run.kind !== "started") throw new Error("the service did not start");
    services.push(run.service);
    expect(readPulseWatchState(pulseWatchFiles(w.store).state)?.version).toBe(
      OPEN_SECOND_BRAIN_VERSION,
    );
  });

  test.skipIf(!POSIX)("a state file of an earlier release, with no version, still reads", () => {
    const { store } = machineOf("linux");
    const pid = runningService(store, undefined);
    const state = readPulseWatchState(pulseWatchFiles(store).state);
    expect(state?.pid).toBe(pid);
    expect(state?.version).toBeUndefined();
  });
});

describe.skipIf(!POSIX)("o2b update restarts an older service its unit runs", () => {
  test("Linux: the unit runs this store's service of 2.3.0; it is replaced and the new one names 2.3.1", async () => {
    const machine = machineOf("linux");
    const unit = installUnit(machine.dirs);
    const old = runningService(machine.store, undefined);
    const script: ManagerScript = { unit: { active: true, pid: old } };
    script.onStart = replaces(machine, script, old, "2.3.1");
    const runner = scriptedManager(script);
    const result = restartOlderPulseWatch(inputOf(machine, runner));
    expect(runner.calls).toEqual([
      [
        "systemctl",
        "--user",
        "show",
        "-p",
        "ActiveState",
        "-p",
        "SubState",
        "-p",
        "MainPID",
        SYSTEMD_SERVICE,
      ],
      ["systemctl", "--user", "restart", SYSTEMD_SERVICE],
    ]);
    const now = readPulseWatchState(pulseWatchFiles(machine.store).state)!;
    expect(now.pid).not.toBe(old);
    expect(now.version).toBe("2.3.1");
    expect(await ends(old)).toBe(true);
    expect(processAlive(now.pid)).toBe(true);
    expect(result.action).toBe("restarted");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: restarted the systemd user unit ${unit}; its service ran a version ` +
        `before 2.3.1 and now runs 2.3.1 (pid ${now.pid})`,
    );
  });

  test("macOS: the agent is stopped and loaded again, also after a failed load, and the new one names 2.3.1", async () => {
    for (const failedLoads of [0, 1]) {
      const { machine, plist, old, restart } = macMachine();
      const { result, launchd } = restart({
        failedLoads,
        start: () => {
          process.kill(old, "SIGKILL");
          return runningService(machine.store, "2.3.1");
        },
      });
      expect(launchd.loads).toHaveLength(failedLoads + 1);
      expect(result.action).toBe("restarted");
      // oxlint-disable-next-line no-await-in-loop -- one machine after the other
      expect(await ends(old)).toBe(true);
      expect(result.detail).toStartWith(
        `restarted the launchd agent ${plist}; its service ran 2.3.0 and now runs 2.3.1`,
      );
    }
  });

  test("macOS: an agent that was not loaded again is named with what starts it, never with a restart", () => {
    const cases: ReadonlyArray<readonly [LaunchdScript, string]> = [
      [{ failedLoads: 99 }, "the service is not running: start it with `LOAD`"],
      [
        { lingersMs: Infinity },
        `the service is not running: once \`launchctl print ${LAUNCHD_SERVICE}\` no longer finds ` +
          "it, start it with `LOAD`",
      ],
      // The stop was refused, so the older service goes on.
      [{ bootoutRefused: true }, "the service is running"],
      // The load went through and the service ended.
      [
        { start: () => null },
        `stop it with \`launchctl bootout ${LAUNCHD_SERVICE}\`, then start it with \`LOAD\`, ` +
          "then `o2b brain pulse watch status`",
      ],
    ];
    for (const [script, end] of cases) {
      const { plist, old, restart } = macMachine();
      const { result } = restart({
        ...script,
        start: () => {
          process.kill(old, "SIGKILL");
          return null;
        },
      });
      expect(result.action).toBe(script.start === undefined ? "failed" : "did-not-take");
      expect(result.detail).not.toContain("kickstart");
      expect(result.detail).toEndWith(
        end.replace("LOAD", `launchctl bootstrap gui/501 ${shellWord(plist)}`),
      );
    }
  });

  test("a restart that leaves the old process running did not take, and says what to run", () => {
    const machine = machineOf("linux");
    const unit = installUnit(machine.dirs);
    const old = runningService(machine.store, "2.3.0");
    // The manager answers success and does nothing.
    const runner = scriptedManager({ unit: { active: true, pid: old } });
    const result = restartOlderPulseWatch(inputOf(machine, runner, { answerWaitMs: 300 }));
    expect(runner.calls.map((c) => c[2])).toEqual(["show", "restart"]);
    expect(processAlive(old)).toBe(true);
    expect(result.action).toBe("did-not-take");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: restarted the systemd user unit ${unit}, but the restart did not ` +
        `take: the service of 2.3.0 (pid ${old}) still runs; run \`systemctl --user restart ` +
        `${SYSTEMD_SERVICE}\`, then \`o2b brain pulse watch status\``,
    );
  });

  test("a restart whose new service names the old version did not take", async () => {
    const machine = machineOf("linux");
    installUnit(machine.dirs);
    const old = runningService(machine.store, "2.3.0");
    const script: ManagerScript = { unit: { active: true, pid: old } };
    script.onStart = replaces(machine, script, old, "2.3.0");
    const result = restartOlderPulseWatch(inputOf(machine, scriptedManager(script)));
    expect(await ends(old)).toBe(true);
    const now = readPulseWatchState(pulseWatchFiles(machine.store).state)!;
    expect(result.action).toBe("did-not-take");
    expect(result.detail).toContain(`the service runs 2.3.0 (pid ${now.pid})`);
  });

  test("Linux: a refused restart says the service is not running and how to start it", () => {
    const machine = machineOf("linux");
    const unit = installUnit(machine.dirs);
    const old = runningService(machine.store, "2.3.0");
    const script: ManagerScript = { unit: { active: true, pid: old }, exits: { restart: [1] } };
    // The manager stopped it before the start failed.
    const runner = scriptedManager(script);
    const original = runner.run.bind(runner);
    const failing: UnitCommandRunner = {
      run(argv) {
        const answer = original(argv);
        if (argv[2] === "restart") script.unit = { active: false, pid: null };
        return answer;
      },
    };
    const result = restartOlderPulseWatch(inputOf(machine, failing));
    expect(result.action).toBe("failed");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: the systemd user unit ${unit} ran the service of 2.3.0, but ` +
        `\`systemctl --user restart ${SYSTEMD_SERVICE}\` failed: restart refused; the service ` +
        `is not running: start it with \`systemctl --user restart ${SYSTEMD_SERVICE}\``,
    );
  });
});

describe.skipIf(!POSIX)("o2b update leaves every other service as it is", () => {
  test("a newer service, or one whose version is no version, is never touched", () => {
    for (const version of ["2.3.2", "3.0.0", "dev"]) {
      const machine = machineOf("linux");
      installUnit(machine.dirs);
      const pid = runningService(machine.store, version);
      const runner = scriptedManager({ unit: { active: true, pid } });
      const result = restartOlderPulseWatch(inputOf(machine, runner));
      expect(runner.calls).toEqual([]);
      expect(processAlive(pid)).toBe(true);
      expect(result.action).toBe("newer");
      expect(describePulseWatchRestart(result)).toBe(
        `pulse watch service: the running service is ${version}, not older than this update's ` +
          "2.3.1; left as it is, nothing to run",
      );
    }
  });

  test("a service of this update's version is left", () => {
    const machine = machineOf("linux");
    installUnit(machine.dirs);
    const pid = runningService(machine.store, "2.3.1");
    const runner = scriptedManager({ unit: { active: true, pid } });
    const result = restartOlderPulseWatch(inputOf(machine, runner));
    expect(runner.calls).toEqual([]);
    expect(result.action).toBe("current");
    expect(describePulseWatchRestart(result)).toBe(
      "pulse watch service: the running service is 2.3.1; left as it is",
    );
  });

  test("a detached older service with no unit is left, with the command to stop it", () => {
    const machine = machineOf("linux");
    const pid = runningService(machine.store, undefined);
    const runner = scriptedManager({ unit: { active: false, pid: null } });
    const result = restartOlderPulseWatch(inputOf(machine, runner));
    expect(runner.calls).toEqual([]);
    expect(processAlive(pid)).toBe(true);
    expect(result.action).toBe("detached");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: a service of a version before 2.3.1 runs (pid ${pid}) and no unit ` +
        `of Open Second Brain runs it for this user; left as it is: stop it with \`kill ${pid}\`, ` +
        "and the next session start starts 2.3.1",
    );
  });

  test("a unit that runs another process, beside a detached older service of this store, is left", () => {
    const machine = machineOf("linux");
    const unit = installUnit(machine.dirs);
    const detached = runningService(machine.store, "2.3.0");
    // The unit's own process: another store's service, or one that is not this store's.
    const other = liveProcess();
    const runner = scriptedManager({ unit: { active: true, pid: other } });
    const result = restartOlderPulseWatch(inputOf(machine, runner));
    expect(runner.calls.map((c) => c[2])).toEqual(["show"]);
    expect(processAlive(detached)).toBe(true);
    expect(processAlive(other)).toBe(true);
    expect(result.action).toBe("not-the-unit");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: the systemd user unit ${unit} runs pid ${other}, but this store's ` +
        `service of 2.3.0 is pid ${detached}; left as it is: stop it with \`kill ${detached}\`, ` +
        `and when the unit serves this store, restart it with \`systemctl --user restart ` +
        `${SYSTEMD_SERVICE}\``,
    );
  });

  test("a unit that names this store's service but is not active is left", () => {
    const machine = machineOf("linux");
    const unit = installUnit(machine.dirs);
    const pid = runningService(machine.store, "2.3.0");
    // Its main process is the service, but the manager is stopping it.
    const runner = scriptedManager({ unit: { active: false, pid, state: "deactivating" } });
    const result = restartOlderPulseWatch(inputOf(machine, runner));
    expect(runner.calls.map((c) => c[2])).toEqual(["show"]);
    expect(processAlive(pid)).toBe(true);
    expect(result.action).toBe("not-the-unit");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: a service of 2.3.0 runs (pid ${pid}), but the systemd user unit ` +
        `${unit} is not active; left as it is: stop it with \`kill ${pid}\`, then start the ` +
        `unit with \`systemctl --user restart ${SYSTEMD_SERVICE}\``,
    );
  });

  test("an inactive unit is left, with the commands to run", () => {
    const machine = machineOf("darwin");
    const plist = installUnit(machine.dirs);
    const pid = runningService(machine.store, "2.3.0");
    const runner = new FakeLaunchd(new SteppedClock());
    const result = restartOlderPulseWatch(inputOf(machine, runner));
    expect(runner.calls.map((c) => c[1])).toEqual(["print"]);
    expect(processAlive(pid)).toBe(true);
    expect(result.action).toBe("not-the-unit");
    expect(describePulseWatchRestart(result)).toBe(
      `pulse watch service: a service of 2.3.0 runs (pid ${pid}), but the launchd agent ` +
        `${plist} is not active; left as it is: stop it with \`kill ${pid}\`, then start the ` +
        `unit with \`launchctl bootstrap gui/501 ${plist}\``,
    );
  });

  test("a unit the manager says nothing about is left, with commands that hold whether it runs or not", () => {
    for (const platform of ["linux", "darwin"]) {
      const machine = machineOf(platform);
      const unit = installUnit(machine.dirs);
      const pid = runningService(machine.store, "2.3.0");
      const runner = { run: () => ({ exitCode: 1, stdout: "", stderr: "no answer" }) };
      const result = restartOlderPulseWatch(inputOf(machine, runner));
      expect(processAlive(pid)).toBe(true);
      expect(result.action).toBe("not-the-unit");
      expect(result.detail).toBe(
        `a service of 2.3.0 runs (pid ${pid}), and the service manager does not say whether the ` +
          (platform === "linux" ? "systemd user unit" : "launchd agent") +
          ` ${unit} runs it; left as it is: stop that process with \`kill ${pid}\`; for the unit, ` +
          (platform === "linux"
            ? `start it with \`systemctl --user restart ${SYSTEMD_SERVICE}\``
            : `stop it with \`launchctl bootout ${LAUNCHD_SERVICE}\`, then start it with ` +
              `\`launchctl bootstrap gui/501 ${shellWord(unit)}\``),
      );
    }
  });

  test("no running service, and a dry run, change nothing and ask nothing", () => {
    const machine = machineOf("linux");
    installUnit(machine.dirs);
    const runner = scriptedManager({ unit: { active: true, pid: null } });
    expect(restartOlderPulseWatch(inputOf(machine, runner)).action).toBe("none");
    const pid = runningService(machine.store, undefined);
    const dry = restartOlderPulseWatch(inputOf(machine, runner, { dryRun: true }));
    expect(dry.action).toBe("would-restart");
    expect(runner.calls).toEqual([]);
    expect(processAlive(pid)).toBe(true);
  });
});

/*
 * Windows gets no unit, so an older service there is left with the
 * PowerShell command that stops it. The step is run on every platform with
 * the facts of a Windows machine: the service is a child of the test (a
 * real process on every platform, ended in `afterEach`), its state records
 * no start identity, so no PowerShell is started to read one, and the
 * scripted manager is asked nothing.
 */
describe("o2b update on a Windows machine", () => {
  test("an older service is left, named by its pid, with the command to stop it", () => {
    const machine = machineOf("win32");
    const pid = liveChild();
    writeServiceState(machine.store, pid, null, "2.3.0");
    const runner = scriptedManager({ unit: { active: false, pid: null } });
    for (const dryRun of [false, true]) {
      const result = restartOlderPulseWatch(inputOf(machine, runner, { dryRun }));
      expect(result).toEqual({
        action: "detached",
        version: "2.3.0",
        detail:
          `a service of 2.3.0 runs (pid ${pid}) and no unit of Open Second Brain runs it for ` +
          `this user; left as it is: stop it with \`Stop-Process -Id ${pid}\`, and the next ` +
          "session start starts 2.3.1",
      });
    }
    expect(runner.calls).toEqual([]);
    expect(processAlive(pid)).toBe(true);
  });

  test("a state whose process has ended names no service and no command", async () => {
    const machine = machineOf("win32");
    const child = Bun.spawn([process.execPath, "-e", "0"], { stdout: "ignore", stderr: "ignore" });
    await child.exited;
    writeServiceState(machine.store, child.pid, null, "2.3.0");
    const runner = scriptedManager({ unit: { active: false, pid: null } });
    expect(restartOlderPulseWatch(inputOf(machine, runner))).toEqual({
      action: "none",
      version: null,
      detail: "no service runs",
    });
    expect(runner.calls).toEqual([]);
  });
});
