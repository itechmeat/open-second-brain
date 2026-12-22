/**
 * The fixture of the search route pins: two linked notes and a current
 * index. The index is built before the trace, because a traced search
 * without one waits for a background build by a clock the tracer freezes.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TRACE_TIMEOUT_MS } from "./route-load-trace.ts";

const CLI = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");

/** The setting that keeps a traced search from starting a refresh that outlives it. */
export const NO_FRESHEN = { OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S: "0" } as const;

/** Write the notes, and the inputs some verbs read, below `root`. */
export function writeSearchInputs(root: string, vault: string): void {
  writeFileSync(join(vault, "alpha.md"), "# Alpha\n\nBody about beta and [[beta]].\n");
  writeFileSync(join(vault, "beta.md"), "# Beta\n\nBody.\n");
  mkdirSync(join(root, "inputs"), { recursive: true });
  writeFileSync(
    join(root, "inputs", "dataset.json"),
    JSON.stringify({
      name: "route",
      queries: [{ id: "q1", query: "beta", expected: ["beta.md"] }],
    }),
  );
}

/** Build the index of `vault` in a process of its own. */
export function buildRouteIndex(
  vault: string,
  configPath: string,
  env: Record<string, string>,
  cwd: string,
): void {
  const result = Bun.spawnSync(
    [process.execPath, CLI, "search", "reindex", "--vault", vault, "--config", configPath],
    {
      cwd,
      env: { ...env, PATH: process.env["PATH"] ?? "", TMPDIR: tmpdir() },
      stdout: "pipe",
      stderr: "pipe",
      timeout: TRACE_TIMEOUT_MS,
    },
  );
  if (result.exitCode !== 0) {
    throw new Error(`the index of the fixture was not built: ${result.stderr.toString()}`);
  }
}
