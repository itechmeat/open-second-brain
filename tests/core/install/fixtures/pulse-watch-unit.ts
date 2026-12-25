/**
 * Test helper of the installer's unit of the pulse board's watch service:
 * a recording runner that answers the commands of `systemctl` and
 * `launchctl` without running either (the installer step takes the runner
 * as a dependency, so no test ever reaches the real ones), a machine's
 * folders under the caller's temp helper, the step's input with the
 * test's defaults, a clock that moves only when a wait sleeps, and a
 * launchd that keeps a stopped label for as long as the test says.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type {
  PulseWatchClock,
  PulseWatchUnitInput,
  UnitCommandResult,
  UnitCommandRunner,
} from "../../../../src/cli/install/pulse-watch-unit.ts";
import type { PlatformDirsEnv } from "../../../../src/core/paths/index.ts";
import { shellWord } from "../../../../src/core/shell-quote.ts";

/** A clock that moves only when a wait sleeps, and writes down each sleep. */
export class SteppedClock implements PulseWatchClock {
  readonly sleeps: number[] = [];
  private time = 0;

  now(): number {
    return this.time;
  }

  sleep(ms: number): void {
    this.sleeps.push(ms);
    this.time += ms;
  }
}

const OK: UnitCommandResult = { exitCode: 0, stdout: "", stderr: "" };

/** What a {@link FakeLaunchd} does; by default an agent it does not know, and every command goes through. */
export interface LaunchdScript {
  /** The main process of the loaded agent; absent when launchd does not know the agent. */
  readonly runs?: number;
  /** How long a stopped agent stays known. */
  readonly lingersMs?: number;
  /** What an accepted `bootout` answers: 0, or 36 while the end is under way. */
  readonly bootoutExit?: number;
  /** `bootout` is refused and the agent goes on. */
  readonly bootoutRefused?: boolean;
  /** How many loads fail before one goes through. */
  readonly failedLoads?: number;
  /** How long a load that failed leaves the agent known. */
  readonly failedLoadLingersMs?: number;
  /** A load that answers an error starts the agent all the same. */
  readonly failedLoadRuns?: boolean;
  /** Until this time `print` of the agent answers a code that says nothing. */
  readonly printSilentUntil?: number;
  /** The main process of a loaded agent, asked at each load that goes through; `null` for one that ended. */
  readonly start?: () => number | null;
}

/**
 * A launchd with one agent: it forgets a stopped agent after
 * `lingersMs`, and refuses a load while it knows the agent, as the real
 * one does.
 */
export class FakeLaunchd implements UnitCommandRunner {
  readonly calls: string[][] = [];
  /** The time of each load, and of each that came while the agent was known. */
  readonly loads: number[] = [];
  readonly loadsWhileKnown: number[] = [];
  private agent: { pid: number | null; goneAt: number } | null;
  private failedLoads: number;

  constructor(
    private readonly clock: PulseWatchClock,
    private readonly script: LaunchdScript = {},
  ) {
    this.agent = script.runs === undefined ? null : { pid: script.runs, goneAt: Infinity };
    this.failedLoads = script.failedLoads ?? 0;
  }

  run(argv: ReadonlyArray<string>): UnitCommandResult {
    this.calls.push([...argv]);
    const [, verb, target = ""] = argv;
    if (this.agent !== null && this.clock.now() >= this.agent.goneAt) this.agent = null;
    if (verb === "print" && /^gui\/\d+$/.test(target)) return OK;
    if (verb === "print") return this.print();
    if (verb === "bootout") return this.bootout();
    return verb === "bootstrap" ? this.bootstrap() : OK;
  }

  /** The commands, each as one line. */
  lines(): string[] {
    return this.calls.map((argv) => argv.join(" "));
  }

  private print(): UnitCommandResult {
    if (this.clock.now() < (this.script.printSilentUntil ?? 0)) {
      return { exitCode: 1, stdout: "", stderr: "launchd is busy" };
    }
    if (this.agent === null) {
      return { exitCode: 113, stdout: "", stderr: "Could not find service" };
    }
    const { pid } = this.agent;
    return {
      ...OK,
      stdout: pid === null ? "\tstate = not running\n" : `\tstate = running\n\tpid = ${pid}\n`,
    };
  }

  private bootout(): UnitCommandResult {
    if (this.agent === null) return { exitCode: 3, stdout: "", stderr: "No such process" };
    if (this.script.bootoutRefused === true) {
      return { exitCode: 1, stdout: "", stderr: "Operation not permitted" };
    }
    this.agent.goneAt = this.clock.now() + (this.script.lingersMs ?? 0);
    return { ...OK, exitCode: this.script.bootoutExit ?? 0 };
  }

  private bootstrap(): UnitCommandResult {
    this.loads.push(this.clock.now());
    if (this.agent !== null) this.loadsWhileKnown.push(this.clock.now());
    if (this.agent !== null || this.failedLoads > 0) {
      this.failedLoads--;
      this.agent ??=
        this.script.failedLoadRuns === true
          ? { pid: 4242, goneAt: Infinity }
          : { pid: null, goneAt: this.clock.now() + (this.script.failedLoadLingersMs ?? 0) };
      return { exitCode: 5, stdout: "", stderr: "Bootstrap failed: 5: Input/output error" };
    }
    const pid = this.script.start === undefined ? 4242 : this.script.start();
    this.agent = { pid, goneAt: Infinity };
    return OK;
  }
}

/** A runner that writes down every command and answers each by `answer`. */
export class RecordingRunner implements UnitCommandRunner {
  readonly calls: string[][] = [];

  constructor(
    private readonly answer: (argv: ReadonlyArray<string>) => UnitCommandResult = () => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }),
  ) {}

  run(argv: ReadonlyArray<string>): UnitCommandResult {
    this.calls.push([...argv]);
    return this.answer(argv);
  }

  /** The commands, each as one line. */
  lines(): string[] {
    return this.calls.map((argv) => argv.join(" "));
  }
}

/** A runner whose user service manager does not answer: no systemd user session, no launchd domain. */
export const noManager = (): RecordingRunner =>
  new RecordingRunner((argv) =>
    argv.includes("show-environment") || (argv[1] === "print" && /^gui\/\d+$/.test(argv[2] ?? ""))
      ? { exitCode: 1, stdout: "", stderr: "Failed to connect to bus" }
      : { exitCode: 0, stdout: "", stderr: "" },
  );

/** A machine's folders: its home and, on Linux, its config base. */
export function machineDirs(
  mkTemp: (prefix: string) => string,
  platform: NodeJS.Platform,
): PlatformDirsEnv & { readonly env: { readonly XDG_CONFIG_HOME: string; readonly HOME: string } } {
  const home = mkTemp("o2b-pulse-unit-home-");
  const config = join(home, "xdg-config");
  mkdirSync(config, { recursive: true });
  return { platform, home, env: { XDG_CONFIG_HOME: config, HOME: home } };
}

/** The installed command the tests name. */
export const INSTALLED_O2B = "/opt/o2b test/bin/o2b";

/** The step's input with the test's defaults. */
export function unitInput(
  dirs: PlatformDirsEnv,
  runner: UnitCommandRunner,
  overrides: Partial<PulseWatchUnitInput> = {},
): PulseWatchUnitInput {
  return {
    dirs,
    need: { need: "yes", reason: "the web page is on here" },
    command: INSTALLED_O2B,
    configPath: join(dirs.home, "o2b config", "config.yaml"),
    runtimeDir: "/opt/bun/bin",
    uid: 501,
    runner,
    dryRun: false,
    serviceAnswers: () => true,
    shellWord,
    clock: new SteppedClock(),
    ...overrides,
  };
}
