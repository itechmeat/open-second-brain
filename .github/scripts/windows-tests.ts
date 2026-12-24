/**
 * One Windows shard of the TypeScript suite, started from PowerShell.
 *
 *   bun .github/scripts/windows-tests.ts full <shard>
 *   bun .github/scripts/windows-tests.ts affected <slice>
 *
 * `full` runs shard `<shard>` of the whole suite and `affected` runs slice
 * `<slice>` of the verified plan in `$RUNNER_TEMP/selection/plan.json`.
 * Both read the staged Windows timings the step before copied to
 * `$RUNNER_TEMP/timings` (`scripts/test-timings.ts stage`, the map the
 * plan's slices were cut by), write a JUnit report under
 * `$RUNNER_TEMP/junit` and write the shard's timings over that copy;
 * `affected` also copies the files it observed beside the timings, so the
 * `windows` check proves both agree.
 * Both run every test file with its own copy of the modules
 * (`ISOLATE`, below), as `--parallel` does on Linux.
 * The suite's exit code is appended to `$GITHUB_OUTPUT` as `exit=<code>`
 * (the signal's name when a signal ended it) and is this script's own.
 *
 * Why not bash: Git Bash's runtime enables the backup and restore
 * privileges of an administrator token when it starts, and every process
 * it starts inherits them, so a test that denies itself a folder reads it
 * anyway. Its PATH also puts the MSYS GNU tar, which reads the `D:` of an
 * archive path as a remote host, ahead of the Windows tar. The step that
 * runs this script is a PowerShell step, and its one command line means
 * the same to both shells.
 */

import { appendFileSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** The number of Windows shards a full run cuts the suite into. */
const WINDOWS_SHARDS = 10;

/** The per-test timeout: Bun's 5 s default times out tests on these runners. */
const WINDOWS_TEST_TIMEOUT_MS = 30_000;

/**
 * Every test file gets a fresh global object and fresh modules. Without it
 * all files of a shard share one module registry, and since Bun 1.5.0 that
 * registry changes between files: a module that imported something a test
 * file mocked (`mock.module`, `node:fs` included) is evaluated again, while
 * the modules it imports stay. A module that registers itself on load then
 * meets its own first registration and throws "already registered", in
 * every later file that loads it. The Linux shards get the same from
 * `--parallel`, which implies it.
 */
const ISOLATE = "--isolate";

const MODES = ["full", "affected"] as const;
type Mode = (typeof MODES)[number];

/** The paths below the runner's temp folder this step reads and writes. */
function stepPaths(temp: string) {
  return {
    plan: join(temp, "selection", "plan.json"),
    junit: join(temp, "junit"),
    report: join(temp, "junit", "shard.xml"),
    observed: join(temp, "junit", "observed.txt"),
    timings: join(temp, "timings", "windows-timings.json"),
    observedCopy: join(temp, "timings", "observed.txt"),
  };
}

/** The `bun` arguments of `mode` for shard or slice `index`. */
export function suiteArgs(mode: Mode, index: number, temp: string): string[] {
  const paths = stepPaths(temp);
  const timeout = String(WINDOWS_TEST_TIMEOUT_MS);
  if (mode === "full") {
    return [
      "test",
      `--shard=${index}/${WINDOWS_SHARDS}`,
      `--timings=${paths.timings}`,
      "--update-timings",
      ISOLATE,
      "--timeout",
      timeout,
      "--reporter=junit",
      `--reporter-outfile=${paths.report}`,
    ];
  }
  return [
    "scripts/test-selection.ts",
    "run",
    "--plan",
    paths.plan,
    "--platform",
    "windows",
    "--slice",
    String(index),
    "--junit-dir",
    paths.junit,
    "--timings-in",
    paths.timings,
    "--timings-out",
    paths.timings,
    "--",
    ISOLATE,
    "--timeout",
    timeout,
  ];
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

/** The mode and the shard or slice number of `argv`, or an error naming the fault. */
export function parseArgs(argv: ReadonlyArray<string>): {
  mode: Mode;
  index: number;
} {
  const [mode, index] = argv;
  if (argv.length !== 2 || !MODES.includes(mode as Mode))
    throw new Error(`usage: windows-tests.ts <${MODES.join("|")}> <shard>`);
  const parsed = Number(index);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > WINDOWS_SHARDS)
    throw new Error(`the shard must be a whole number from 1 to ${WINDOWS_SHARDS}, not ${index}`);
  return { mode: mode as Mode, index: parsed };
}

function main(argv: ReadonlyArray<string>): number {
  const { mode, index } = parseArgs(argv);
  const temp = requiredEnv("RUNNER_TEMP");
  const output = requiredEnv("GITHUB_OUTPUT");
  const ran = Bun.spawnSync(["bun", ...suiteArgs(mode, index, temp)], {
    stdio: ["inherit", "inherit", "inherit"],
  });
  if (mode === "affected") {
    const paths = stepPaths(temp);
    if (existsSync(paths.observed)) copyFileSync(paths.observed, paths.observedCopy);
  }
  appendFileSync(output, `exit=${ran.exitCode ?? ran.signalCode}\n`);
  return ran.exitCode ?? 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
