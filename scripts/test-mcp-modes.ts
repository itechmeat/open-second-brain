/**
 * Run the MCP test area once per server mode, from one table.
 *
 *   bun run scripts/test-mcp-modes.ts                 every mode
 *   bun run scripts/test-mcp-modes.ts --mode shared   one mode
 *   bun run scripts/test-mcp-modes.ts -- <bun test args>
 *   bun run scripts/test-mcp-modes.ts --mode shared -- --parallel <file>...
 *
 * `process`: each session a process of its own, as shipped (the default of
 * the whole suite). `shared`: the same files the way the shared MCP process
 * runs them (`tests/helpers/shared-mode.ts`): `process.env` and
 * `process.cwd()` routed by connection, every request inside a connection,
 * and a real `o2b mcp` a test starts joined to a shared process through the
 * forwarder, which this script builds first where a C compiler exists.
 */

import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");

/** The preload only the shared row adds, after the common one of `bunfig.toml`. */
export const SHARED_MODE_PRELOAD = "./tests/helpers/shared-mode-preload.ts";

/** The table: one row per mode, the same test files for each. */
export const MCP_TEST_MODES = [
  { name: "process", env: {} as Record<string, string>, preload: [] as string[] },
  {
    name: "shared",
    env: { O2B_TEST_MCP_MODE: "shared" } as Record<string, string>,
    preload: ["--preload", SHARED_MODE_PRELOAD],
  },
] as const;

/** The test area both modes run. */
export const MCP_TEST_AREA = ["tests/mcp"];

/**
 * The `bun test` arguments of one row: its preload, the flags passed
 * through, then the test files passed through (each as `./<path>`, so a
 * path never matches another by substring) or, when none is, the whole
 * area. A flag that takes a value is written `--flag=value`. Each file
 * gets its own modules, also when `--parallel` is not passed: in one shared
 * registry Bun evaluates the importers of a mocked module again for the
 * next file, and a module that registers itself on load refuses that.
 */
export function rowArguments(
  row: (typeof MCP_TEST_MODES)[number],
  passThrough: ReadonlyArray<string>,
): string[] {
  const flags = passThrough.filter((arg) => arg.startsWith("-"));
  const files = passThrough.filter((arg) => !arg.startsWith("-"));
  const targets =
    files.length === 0
      ? MCP_TEST_AREA
      : files.map((path) => (path.startsWith("./") ? path : `./${path}`));
  return ["test", ...row.preload, "--isolate", ...flags, ...targets];
}

function main(): number {
  const args = process.argv.slice(2);
  const split = args.indexOf("--");
  const own = split >= 0 ? args.slice(0, split) : args;
  const passThrough = split >= 0 ? args.slice(split + 1) : ["--parallel"];
  const modeAt = own.indexOf("--mode");
  const only = modeAt >= 0 ? own[modeAt + 1] : undefined;
  const files = passThrough.filter((arg) => !arg.startsWith("-"));
  if (
    files.some((p) => !p.replace(/^\.\//, "").startsWith("tests/mcp/") || !p.endsWith(".test.ts"))
  ) {
    process.stderr.write("test files passed through must lie under tests/mcp/\n");
    return 2;
  }
  const rows = MCP_TEST_MODES.filter((row) => only === undefined || row.name === only);
  if (rows.length === 0) {
    process.stderr.write(
      `unknown mode: ${only}; known: ${MCP_TEST_MODES.map((r) => r.name).join(", ")}\n`,
    );
    return 2;
  }
  if (rows.some((row) => row.name === "shared") && process.platform !== "win32") {
    const built = Bun.spawnSync({
      cmd: ["bash", join(ROOT, "native", "forward", "build.sh")],
      stdout: "inherit",
      stderr: "inherit",
    });
    if (built.exitCode !== 0) {
      process.stderr.write(
        "the forwarder did not build; real servers in the shared mode use the old path\n",
      );
    }
  }
  let failed = 0;
  for (const row of rows) {
    process.stdout.write(`\n== MCP test area, ${row.name} mode ==\n`);
    const run = Bun.spawnSync({
      cmd: [process.execPath, ...rowArguments(row, passThrough)],
      cwd: ROOT,
      env: { ...process.env, ...row.env },
      stdout: "inherit",
      stderr: "inherit",
    });
    if (run.exitCode !== 0) failed += 1;
  }
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exitCode = main();
