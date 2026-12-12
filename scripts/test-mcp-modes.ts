/**
 * Run the MCP test area once per server mode, from one table.
 *
 *   bun run scripts/test-mcp-modes.ts                 every mode
 *   bun run scripts/test-mcp-modes.ts --mode shared   one mode
 *   bun run scripts/test-mcp-modes.ts -- <bun test args>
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

/** The table: one row per mode, the same test files for each. */
export const MCP_TEST_MODES = [
  { name: "process", env: {} as Record<string, string> },
  { name: "shared", env: { O2B_TEST_MCP_MODE: "shared" } as Record<string, string> },
] as const;

/** The test area both modes run. */
export const MCP_TEST_AREA = ["tests/mcp"];

function main(): number {
  const args = process.argv.slice(2);
  const split = args.indexOf("--");
  const own = split >= 0 ? args.slice(0, split) : args;
  const passThrough = split >= 0 ? args.slice(split + 1) : ["--parallel"];
  const modeAt = own.indexOf("--mode");
  const only = modeAt >= 0 ? own[modeAt + 1] : undefined;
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
      cmd: [process.execPath, "test", ...MCP_TEST_AREA, ...passThrough],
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
