/**
 * A child process whose search or upkeep door refuses the load of named groups: the
 * opener is the real one, and a request for a refused group rejects the
 * way a file that cannot be loaded does. The child writes down which
 * groups it asked for, how many process ceilings it armed and cancelled,
 * and how many interrupt listeners were left when it ended.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";
import type { SearchGroupName } from "../../src/core/search/index.ts";
import type { UpkeepGroupName } from "../../src/core/upkeep/index.ts";

const ROOT = resolve(import.meta.dir, "..", "..");
/** The preload that refuses the groups; a file of the tree, so what a run launches can be read from its text. */
const PRELOAD = join(ROOT, "tests", "helpers", "refused-search-preload.ts");

/** The message a refused load carries. */
export const REFUSED_LOAD = "the group could not be loaded";

/** A ceiling no other timer of the child uses, so its timers are told apart. */
const CEILING_MS = 54_321;

/** What the child wrote down about itself. */
interface Observation {
  /** Every search group the child asked for, and every refused upkeep group (`upkeep.<name>`), in order. */
  readonly asked: ReadonlyArray<string>;
  readonly ceilings: number;
  readonly ceilingsLeft: number;
  readonly interruptListeners: number;
}

export interface RefusedLoadRun extends Observation {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Run `script` with the named groups refused; `"*"` refuses every search group.
 * Callers name the script by a literal path, so the test selection can tell
 * which entry a test launches.
 */
export async function runWithRefusedLoad(
  script: string,
  args: ReadonlyArray<string>,
  refused: ReadonlyArray<SearchGroupName | "*" | `upkeep.${UpkeepGroupName}`>,
  options: { readonly env: Record<string, string>; readonly cwd: string; readonly input?: string },
): Promise<RefusedLoadRun> {
  const dir = mkdtempSync(join(tmpdir(), "o2b-refused-load-"));
  try {
    const out = join(dir, "observed.json");
    const child = Bun.spawn([process.execPath, "--preload", PRELOAD, join(ROOT, script), ...args], {
      cwd: options.cwd,
      env: {
        ...options.env,
        PATH: process.env["PATH"] ?? "",
        TMPDIR: tmpdir(),
        OPEN_SECOND_BRAIN_HOOK_CEILING_MS: String(CEILING_MS),
        O2B_REFUSED_GROUPS: refused.join(","),
        O2B_REFUSED_OUT: out,
        O2B_REFUSED_MESSAGE: REFUSED_LOAD,
        O2B_REFUSED_CEILING_MS: String(CEILING_MS),
      },
      stdin: new Blob([options.input ?? ""]),
      stdout: "pipe",
      stderr: "pipe",
      timeout: CLI_SPAWN_BUDGET_MS - 5_000,
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (!existsSync(out)) throw new Error(`the child left no observation: ${stderr}`);
    const observed = JSON.parse(readFileSync(out, "utf8")) as Observation;
    return { exitCode, stdout, stderr, ...observed };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
