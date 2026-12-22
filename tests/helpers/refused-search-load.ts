/**
 * A child process whose search door refuses the load of named groups: the
 * opener is the real one, and a request for a refused group rejects the
 * way a file that cannot be loaded does. The child writes down which
 * groups it asked for, how many process ceilings it armed and cancelled,
 * and how many interrupt listeners were left when it ended.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";
import type { SearchGroupName } from "../../src/core/search/index.ts";

const ROOT = resolve(import.meta.dir, "..", "..");
const OPENER_EXPORT = 'export { openSearch } from "./open.ts";';

/** The message a refused load carries. */
export const REFUSED_LOAD = "the search group could not be loaded";

/** A ceiling no other timer of the child uses, so its timers are told apart. */
const CEILING_MS = 54_321;

const REFUSING_OPENER = `
import { openSearch as realOpenSearch } from "./open.ts";
export const openSearch = () => new Proxy(realOpenSearch(), {
  get: (handle, name) => async (...names) => {
    if (globalThis.__searchLoadRefusal(name === "groups" ? names : [name])) {
      throw new Error(${JSON.stringify(REFUSED_LOAD)});
    }
    return handle[name](...names);
  },
});
`;

const PRELOAD = `import { readFileSync, writeFileSync } from "node:fs";
const refused = process.env["O2B_REFUSED_GROUPS"].split(",");
const asked = [];
globalThis.__searchLoadRefusal = (names) => {
  asked.push(...names);
  return refused.includes("*") || names.some((name) => refused.includes(name));
};
const armed = new Set();
let ceilings = 0;
const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;
globalThis.setTimeout = Object.assign((fn, ms, ...rest) => {
  const timer = realSet(fn, ms, ...rest);
  if (ms === ${CEILING_MS}) {
    ceilings += 1;
    armed.add(timer);
  }
  return timer;
}, realSet);
globalThis.clearTimeout = (timer) => {
  armed.delete(timer);
  realClear(timer);
};
Bun.plugin({
  name: "refused-search-load",
  setup(build) {
    build.onLoad({ filter: /core[\\\\/]search[\\\\/]index\\.ts$/ }, (args) => {
      const text = readFileSync(args.path, "utf8");
      const opener = ${JSON.stringify(OPENER_EXPORT)};
      if (!text.includes(opener)) throw new Error("the search door changed its opener line");
      return { loader: "ts", contents: text.replace(opener, () => ${JSON.stringify(REFUSING_OPENER)}) };
    });
  },
});
process.on("exit", () => {
  writeFileSync(process.env["O2B_REFUSED_OUT"], JSON.stringify({
    asked,
    ceilings,
    ceilingsLeft: armed.size,
    interruptListeners: process.listenerCount("SIGINT") + process.listenerCount("SIGTERM"),
  }));
});
`;

/** What the child wrote down about itself. */
interface Observation {
  /** Every group the child asked the door for, in order. */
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

/** Run `script` with the named groups refused; `"*"` refuses every one. */
export async function runWithRefusedLoad(
  script: string,
  args: ReadonlyArray<string>,
  refused: ReadonlyArray<SearchGroupName | "*">,
  options: { readonly env: Record<string, string>; readonly cwd: string; readonly input?: string },
): Promise<RefusedLoadRun> {
  const dir = mkdtempSync(join(tmpdir(), "o2b-refused-load-"));
  try {
    const preload = join(dir, "preload.js");
    const out = join(dir, "observed.json");
    writeFileSync(preload, PRELOAD, "utf8");
    const child = Bun.spawn([process.execPath, "--preload", preload, join(ROOT, script), ...args], {
      cwd: options.cwd,
      env: {
        ...options.env,
        PATH: process.env["PATH"] ?? "",
        TMPDIR: tmpdir(),
        OPEN_SECOND_BRAIN_HOOK_CEILING_MS: String(CEILING_MS),
        O2B_REFUSED_GROUPS: refused.join(","),
        O2B_REFUSED_OUT: out,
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
