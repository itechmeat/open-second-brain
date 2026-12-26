/**
 * The resolve tracer of the route load pins: spawn one real CLI command,
 * one MCP tool call or resource read, or one hook entry under a preload that records every
 * module the process resolves at the captured instant, and return the
 * repo-relative `src/` files with the
 * way the child ended, so a caller holds the measured route to the
 * outcome it captured: a child that failed early loads fewer files.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";
import { homeEnv, IS_WINDOWS } from "./platform.ts";
import { pathWithoutClaude } from "./without-claude.ts";

const ROOT = resolve(import.meta.dir, "..", "..");
const CLI = join(ROOT, "src", "cli", "main.ts");
const HOOKS = join(ROOT, "hooks");
const CHILD = join(ROOT, "tests", "helpers", "mcp-route-child.ts");

const PRELOAD = join(ROOT, "tests", "helpers", "route-trace-preload.ts");

/** The files one traced child resolved, and how it ended. */
export interface RouteTrace {
  readonly files: ReadonlyArray<string>;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The longest one traced child may run: inside the test's own budget. */
export const TRACE_TIMEOUT_MS = CLI_SPAWN_BUDGET_MS - 5_000;

/**
 * On Windows a child finds its home by `USERPROFILE` and the application data
 * folders, never by `HOME`: a caller that names only `HOME` means all of them.
 */
function windowsHome(env: Readonly<Record<string, string>>): Record<string, string> {
  const home = env["HOME"];
  if (!IS_WINDOWS || home === undefined || home === "") return {};
  const { USERPROFILE = home, LOCALAPPDATA = home, APPDATA = home } = homeEnv(home);
  return { USERPROFILE, LOCALAPPDATA, APPDATA };
}

function traceSpawn(
  script: string,
  args: ReadonlyArray<string>,
  input: string,
  env: Record<string, string>,
  cwd: string,
  now: string,
): RouteTrace {
  const dir = mkdtempSync(join(tmpdir(), "o2b-route-trace-"));
  try {
    const trace = join(dir, "resolved.txt");
    const result = Bun.spawnSync([process.execPath, "--preload", PRELOAD, script, ...args], {
      cwd,
      env: {
        ...windowsHome(env),
        ...env,
        PATH: pathWithoutClaude(),
        TMPDIR: tmpdir(),
        O2B_TRACE_OUT: trace,
        O2B_TRACE_NOW: now,
      },
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
      timeout: TRACE_TIMEOUT_MS,
    });
    if (result.exitCode === null) {
      throw new Error(`route trace child did not finish: ${result.stderr.toString()}`);
    }
    if (!existsSync(trace)) {
      throw new Error(`route trace wrote no trace: ${result.stderr.toString()}`);
    }
    const files = readFileSync(trace, "utf8")
      .split("\n")
      .filter((line) => line !== "");
    return {
      files: [...new Set(files)].toSorted(),
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export function traceCliRoute(
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  cwd: string,
  now: string,
): RouteTrace {
  return traceSpawn(CLI, args, "", { ...env, TMPDIR: tmpdir() }, cwd, now);
}

export function traceCliUnowned(
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  cwd: string,
  now: string,
): RouteTrace {
  return traceSpawn(CLI, args, "", { ...env, TMPDIR: tmpdir() }, cwd, now);
}

export function traceHookEntry(
  name: string,
  input: string,
  env: Record<string, string>,
  cwd: string,
  now: string,
  args: ReadonlyArray<string> = [],
): RouteTrace {
  return traceSpawn(join(HOOKS, `${name}.ts`), args, input, env, cwd, now);
}

/** The child runs beside the vault, outside it and outside the repository. */
export function traceMcpRoute(
  vault: string,
  configPath: string,
  name: string,
  args: Record<string, unknown>,
  env: Record<string, string>,
  now: string,
): RouteTrace {
  return traceSpawn(
    CHILD,
    [],
    JSON.stringify({ vault, configPath, name, args }),
    { ...env, TMPDIR: tmpdir() },
    dirname(vault),
    now,
  );
}

/** Runs beside the vault, as `traceMcpRoute` does. */
export function traceMcpResource(
  vault: string,
  configPath: string,
  uri: string,
  env: Record<string, string>,
  now: string,
): RouteTrace {
  return traceSpawn(
    CHILD,
    [],
    JSON.stringify({ vault, configPath, resource: uri }),
    { ...env, TMPDIR: tmpdir() },
    dirname(vault),
    now,
  );
}
