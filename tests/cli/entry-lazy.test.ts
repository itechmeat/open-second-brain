/**
 * The CLI entry loads only what the command asked for.
 *
 * Every `o2b` invocation used to evaluate the whole static import graph of
 * `src/cli/main.ts` - the MCP server, the HTTP transport, every brain verb -
 * before it looked at argv, so `o2b --version` cost a quarter of a second
 * and answered a question that needs one constant (design o2b-y3bre). The
 * entry is now thin: `--version`, `--help` and `version` are answered from
 * `main.ts` alone, and every other command loads its own module in its own
 * `case`.
 *
 * Laziness cannot be seen in the output, so it is pinned here by the
 * modules the process resolves. A preload registers a `Bun.plugin` whose
 * `onResolve` records every specifier the runtime resolves, static or
 * dynamic, and writes the list when the process exits. That the tracer sees
 * dynamic imports too is asserted in the same file (`brain status --help`
 * resolves `src/cli/brain.ts`), so a tracer that silently went blind fails
 * these tests instead of passing them.
 *
 * Every command spawned here runs in an environment built from nothing: a
 * scratch home, config path and store root, so no installation of the
 * developer's own is read. The help and version forms return before any
 * vault is resolved, and `brain status` on a machine with no vault
 * configured reads the scratch store only.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = join(import.meta.dir, "../..");
const CLI = join(ROOT, "src/cli/main.ts");

/**
 * The preload: every module path this process resolves, one per line,
 * written to `$O2B_TRACE_OUT` when the process exits.
 *
 * A relative specifier is resolved against its importer, so the list holds
 * absolute paths whichever way the import was spelled.
 */
const TRACER = `import { appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
const out = process.env["O2B_TRACE_OUT"];
const seen = new Set<string>();
Bun.plugin({
  name: "o2b-entry-trace",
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

/** What a spawned Bun needs from the environment on Windows to start and to spawn. */
const WINDOWS_ENV: Readonly<Record<string, string>> = Object.freeze({
  SystemRoot: process.env["SystemRoot"] ?? "C:\\Windows",
  COMSPEC: process.env["COMSPEC"] ?? "C:\\Windows\\system32\\cmd.exe",
  PATHEXT: process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD",
});

let scratch: string | undefined;

afterEach(() => {
  if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  scratch = undefined;
});

/** The modules `bun src/cli/main.ts <args>` resolves, as repo-relative POSIX paths. */
function resolvedModules(args: ReadonlyArray<string>): Set<string> {
  scratch = mkdtempSync(join(tmpdir(), "perf-y3bre-entry-"));
  const preload = join(scratch, "trace-preload.ts");
  const trace = join(scratch, "resolved.txt");
  writeFileSync(preload, TRACER, "utf8");
  const result = Bun.spawnSync([process.execPath, "--preload", preload, CLI, ...args], {
    cwd: ROOT,
    // Built from nothing, not inherited: whatever the developer's shell
    // carries (a vault, a device id, a feature switch) is not this test's.
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: join(scratch, "home"),
      USERPROFILE: join(scratch, "home"),
      TMPDIR: tmpdir(),
      XDG_CONFIG_HOME: join(scratch, "home", ".config"),
      XDG_CACHE_HOME: join(scratch, "home", ".cache"),
      XDG_DATA_HOME: join(scratch, "home", ".local", "share"),
      XDG_STATE_HOME: join(scratch, "home", ".local", "state"),
      ...(process.platform === "win32" ? WINDOWS_ENV : {}),
      O2B_TRACE_OUT: trace,
      // No vault, no store and no machine config.
      OPEN_SECOND_BRAIN_CONFIG: join(scratch, "no-such-config.yaml"),
      [STORE_ROOT_ENV]: join(scratch, "store"),
      VAULT_DIR: "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0 && args.join(" ") !== "brain status") {
    throw new Error(`o2b ${args.join(" ")} exited ${result.exitCode}\n${result.stderr.toString()}`);
  }
  const text = readFileSync(trace, "utf8");
  const modules = new Set<string>();
  for (const line of text.split("\n")) {
    if (line.startsWith(ROOT))
      modules.add(
        line
          .slice(ROOT.length + 1)
          .split("\\")
          .join("/"),
      );
  }
  return modules;
}

/**
 * The repo-relative modules under `src/` the process resolved and whose
 * path ends in `suffix` (`src/cli/dispatch.ts`, not `/src/...`: the paths
 * carry no leading slash).
 */
function loaded(modules: ReadonlySet<string>, suffix: string): string[] {
  return [...modules].filter((path) => path.startsWith("src/") && path.endsWith(suffix));
}

describe("the entry answers without the CLI body", () => {
  // `search --help` is the entry's own generic per-command help line: it
  // names where the reference is and returns, as it always did.
  for (const args of [["--version"], ["--help"], ["version"], ["search", "--help"]]) {
    test(`o2b ${args.join(" ")} loads neither the dispatcher, the brain dispatcher nor the MCP server`, () => {
      const modules = resolvedModules(args);
      // The tracer saw this process at all: the entry itself is in the list.
      expect(loaded(modules, "src/cli/main.ts")).toEqual(["src/cli/main.ts"]);
      expect(loaded(modules, "src/cli/dispatch.ts")).toEqual([]);
      expect(loaded(modules, "src/cli/brain.ts")).toEqual([]);
      expect(loaded(modules, "src/mcp/server.ts")).toEqual([]);
    });
  }

  test("o2b search --help does not load the search module either", () => {
    const modules = resolvedModules(["search", "--help"]);
    expect(loaded(modules, "src/cli/search.ts")).toEqual([]);
  });
});

describe("the tracer sees what a command loads on demand", () => {
  test("o2b brain status --help loads src/cli/brain.ts and no verb", () => {
    const modules = resolvedModules(["brain", "status", "--help"]);
    expect(loaded(modules, "src/cli/brain.ts")).toEqual(["src/cli/brain.ts"]);
    // The verb's help is the dispatcher's own text: no verb module, and
    // not the verb barrel the dispatcher used to import for every verb.
    expect(loaded(modules, "src/cli/brain/verbs/index.ts")).toEqual([]);
    expect(loaded(modules, "src/cli/brain/verbs/status.ts")).toEqual([]);
  });

  test("o2b brain status loads its verb module and not the verb barrel", () => {
    const modules = resolvedModules(["brain", "status"]);
    expect(loaded(modules, "src/cli/brain/verbs/status.ts")).toEqual([
      "src/cli/brain/verbs/status.ts",
    ]);
    expect(loaded(modules, "src/cli/brain/verbs/index.ts")).toEqual([]);
  });
});
