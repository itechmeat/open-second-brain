/**
 * Test helper of the installer's unit of the pulse board's watch service:
 * a recording runner that answers the commands of `systemctl` and
 * `launchctl` without running either (the installer step takes the runner
 * as a dependency, so no test ever reaches the real ones), a machine's
 * folders under the caller's temp helper, and the step's input with the
 * test's defaults.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type {
  PulseWatchUnitInput,
  UnitCommandResult,
  UnitCommandRunner,
} from "../../../../src/cli/install/pulse-watch-unit.ts";
import type { PlatformDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";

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
    ...overrides,
  };
}
