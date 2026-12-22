/**
 * The resolve tracer of the route load pins: spawn one real CLI command,
 * one MCP tool call or resource read, or one hook entry under a preload that records every
 * module the process resolves at the captured instant, and return the
 * repo-relative `src/` files with the
 * way the child ended, so a caller holds the measured route to the
 * outcome it captured: a child that failed early loads fewer files.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";

const ROOT = resolve(import.meta.dir, "..", "..");
const CLI = join(ROOT, "src", "cli", "main.ts");
const HOOKS = join(ROOT, "hooks");
const CHILD = join(ROOT, "tests", "helpers", "mcp-route-child.ts");

const TRACER = `import { appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setSystemTime } from "bun:test";
const out = process.env["O2B_TRACE_OUT"];
setSystemTime(new Date(process.env["O2B_TRACE_NOW"]));
const seen = new Set<string>();
Bun.plugin({
  name: "o2b-route-trace",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      const spec = args.path;
      const importer = args.importer;
      seen.add(spec.startsWith(".") && importer ? resolve(dirname(importer), spec) : spec);
      return undefined;
    });
  },
});
process.on("exit", () => {
  appendFileSync(out, [...seen].sort().join("\\n") + "\\n");
});
`;

/** The files one traced child resolved, and how it ended. */
export interface RouteTrace {
  readonly files: ReadonlyArray<string>;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The longest one traced child may run: inside the test's own budget. */
export const TRACE_TIMEOUT_MS = CLI_SPAWN_BUDGET_MS - 5_000;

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
    const preload = join(dir, "trace-preload.ts");
    const trace = join(dir, "resolved.txt");
    writeFileSync(preload, TRACER, "utf8");
    const result = Bun.spawnSync([process.execPath, "--preload", preload, script, ...args], {
      cwd,
      env: {
        ...env,
        PATH: process.env["PATH"] ?? "",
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
    const files: string[] = [];
    for (const line of readFileSync(trace, "utf8").split("\n")) {
      if (!line.startsWith(ROOT)) continue;
      const rel = line
        .slice(ROOT.length + 1)
        .split("\\")
        .join("/");
      if (rel.startsWith("src/")) files.push(rel);
    }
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
): RouteTrace {
  return traceSpawn(join(HOOKS, `${name}.ts`), [], input, env, cwd, now);
}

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
    ROOT,
    now,
  );
}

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
    ROOT,
    now,
  );
}
