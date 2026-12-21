/**
 * The resolve tracer of the route load pins: spawn one real CLI command
 * or one MCP tool call under a preload that records every module the
 * process resolves, and return the repo-relative `src/` files.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..");
const CLI = join(ROOT, "src", "cli", "main.ts");
const CHILD = join(ROOT, "tests", "helpers", "mcp-route-child.ts");

const TRACER = `import { appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
const out = process.env["O2B_TRACE_OUT"];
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

function traceSpawn(
  script: string,
  args: ReadonlyArray<string>,
  input: string,
  env: Record<string, string>,
  cwd: string,
): ReadonlyArray<string> {
  const dir = mkdtempSync(join(tmpdir(), "o2b-route-trace-"));
  try {
    const preload = join(dir, "trace-preload.ts");
    const trace = join(dir, "resolved.txt");
    writeFileSync(preload, TRACER, "utf8");
    const result = Bun.spawnSync([process.execPath, "--preload", preload, script, ...args], {
      cwd,
      env: { ...env, PATH: process.env["PATH"] ?? "", TMPDIR: tmpdir(), O2B_TRACE_OUT: trace },
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "pipe",
    });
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
    return [...new Set(files)].toSorted();
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export function traceCliRoute(
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  cwd: string,
): ReadonlyArray<string> {
  return traceSpawn(CLI, args, "", { ...env, TMPDIR: tmpdir() }, cwd);
}

export function traceCliUnowned(
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  cwd: string,
): ReadonlyArray<string> {
  return traceSpawn(CLI, args, "", { ...env, TMPDIR: tmpdir() }, cwd);
}

export function traceMcpRoute(
  vault: string,
  configPath: string,
  name: string,
  args: Record<string, unknown>,
  env: Record<string, string>,
): ReadonlyArray<string> {
  return traceSpawn(
    CHILD,
    [],
    JSON.stringify({ vault, configPath, name, args }),
    { ...env, TMPDIR: tmpdir() },
    ROOT,
  );
}
