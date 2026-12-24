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
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** A finished traced run: its exit code, its output and the modules it resolved. */
interface TracedRun {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Repo-relative POSIX paths of the modules the process resolved. */
  readonly modules: Set<string>;
}

/**
 * Run `bun <argv>` under the tracer to its end, with `input` on stdin, in
 * an environment built from nothing.
 */
function tracedRun(argv: ReadonlyArray<string>, input = ""): TracedRun {
  scratch = mkdtempSync(join(tmpdir(), "perf-y3bre-entry-"));
  const preload = join(scratch, "trace-preload.ts");
  const trace = join(scratch, "resolved.txt");
  writeFileSync(preload, TRACER, "utf8");
  const result = Bun.spawnSync([process.execPath, "--preload", preload, ...argv], {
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
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  // A child that dies before its exit handler writes the trace fails with
  // its own exit code and stderr, not with the missing file.
  if (!existsSync(trace)) {
    throw new Error(
      `${argv.join(" ")} wrote no trace and exited ${result.exitCode}\n${result.stderr.toString()}`,
    );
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
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    modules,
  };
}

/** The modules `bun src/cli/main.ts <args>` resolves, as repo-relative POSIX paths. */
function resolvedModules(args: ReadonlyArray<string>): Set<string> {
  const run = tracedRun([CLI, ...args]);
  if (run.exitCode !== 0 && args.join(" ") !== "brain status") {
    throw new Error(`o2b ${args.join(" ")} exited ${run.exitCode}\n${run.stderr}`);
  }
  return run.modules;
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

  for (const args of [["--version"], ["version"]]) {
    test(`o2b ${args.join(" ")} loads neither the command table nor the migration gate`, () => {
      const modules = resolvedModules(args);
      expect(loaded(modules, "src/cli/registrations/owners.ts")).toEqual([]);
      expect(loaded(modules, "src/core/migration-gate.ts")).toEqual([]);
    });
  }

  test("o2b --help loads the command table and not the migration gate", () => {
    const help = resolvedModules(["--help"]);
    expect(loaded(help, "src/cli/registrations/owners.ts")).toEqual([
      "src/cli/registrations/owners.ts",
    ]);
    expect(loaded(help, "src/core/migration-gate.ts")).toEqual([]);
  });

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
    // The dispatcher loads the store migration host only where a vault
    // refresh starts, never for every command.
    expect(loaded(modules, "src/cli/dispatch.ts")).toEqual(["src/cli/dispatch.ts"]);
    expect(loaded(modules, "src/cli/store-migration-host.ts")).toEqual([]);
  });

  test("o2b brain status loads its verb module and not the verb barrel", () => {
    const modules = resolvedModules(["brain", "status"]);
    expect(loaded(modules, "src/cli/brain/verbs/status.ts")).toEqual([
      "src/cli/brain/verbs/status.ts",
    ]);
    expect(loaded(modules, "src/cli/brain/verbs/index.ts")).toEqual([]);
  });
});

/** The door of the serving unit. */
const SERVING_DOOR = "src/core/serving/index.ts";

/**
 * What no version or help form and no load of the serving door may pull
 * in (design Decision 1, "Imports and start-up cost"): the transports and
 * the drain, the token lookup, the shared control, lock, C library,
 * listener and watch module, the signal drain register, the configuration,
 * the install environment, the token store and the pulse watch.
 */
const HEAVY: ReadonlyArray<string> = [
  "src/core/serving/http.ts",
  "src/core/serving/stdio.ts",
  "src/core/serving/drain.ts",
  "src/core/serving/token-source.ts",
  "src/core/serving/shared/control.ts",
  "src/core/serving/shared/handed-over.ts",
  "src/core/serving/shared/libc.ts",
  "src/core/serving/shared/lock.ts",
  "src/core/serving/shared/server.ts",
  "src/core/serving/shared/watch-module.ts",
  "src/cli/mcp-drain.ts",
  "src/core/config.ts",
  "src/core/install/env.ts",
  "src/core/brain/secrets/token-store.ts",
  "src/core/pages/pulse/watch.ts",
];

function heavyLoaded(modules: ReadonlySet<string>): string[] {
  return HEAVY.filter((path) => modules.has(path));
}

describe("the serving unit loads only at its demand points", () => {
  for (const args of [["--version"], ["--help"], ["version"], ["search", "--help"]]) {
    test(`o2b ${args.join(" ")} loads no serving code and none of its heavy dependencies`, () => {
      const modules = resolvedModules(args);
      expect(loaded(modules, "src/cli/main.ts")).toEqual(["src/cli/main.ts"]);
      expect(loaded(modules, SERVING_DOOR)).toEqual([]);
      expect(heavyLoaded(modules)).toEqual([]);
    });
  }

  test("loading the serving door alone loads its light facts and nothing heavy", () => {
    const script = join(mkdtempSync(join(tmpdir(), "perf-y3bre-door-")), "load-door.ts");
    writeFileSync(script, `await import(${JSON.stringify(join(ROOT, SERVING_DOOR))});\n`, "utf8");
    try {
      const run = tracedRun([script]);
      expect(run.exitCode).toBe(0);
      // The tracer saw the door and the facts it re-exports.
      expect(loaded(run.modules, SERVING_DOOR)).toEqual([SERVING_DOOR]);
      expect(loaded(run.modules, "src/core/serving/shared-socket.ts")).toEqual([
        "src/core/serving/shared-socket.ts",
      ]);
      expect(heavyLoaded(run.modules)).toEqual([]);
    } finally {
      rmSync(join(script, ".."), { recursive: true, force: true });
    }
  });

  test("o2b mcp --probe evaluates tools and capabilities without a transport, a listener or the signal drain", () => {
    const run = tracedRun([CLI, "mcp", "--probe", "--json"]);
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ ok: true });
    expect(loaded(run.modules, "src/mcp/tools.ts")).toEqual(["src/mcp/tools.ts"]);
    expect(loaded(run.modules, "src/mcp/capabilities.ts")).toEqual(["src/mcp/capabilities.ts"]);
    expect(
      [
        "src/core/serving/http.ts",
        "src/core/serving/stdio.ts",
        "src/core/serving/shared/server.ts",
        "src/core/serving/shared/lock.ts",
        "src/core/serving/shared/libc.ts",
        "src/cli/mcp-drain.ts",
      ].filter((path) => run.modules.has(path)),
    ).toEqual([]);
  });

  test("o2b mcp on stdio answers a real handshake and ends cleanly at EOF, with stdio and without HTTP", () => {
    const initialize = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "entry-lazy", version: "1" },
      },
    };
    const run = tracedRun([CLI, "mcp"], `${JSON.stringify(initialize)}\n`);
    expect(run.exitCode).toBe(0);
    const answer = JSON.parse(run.stdout.split("\n").find((line) => line.trim() !== "")!) as {
      id: number;
      result?: { serverInfo?: { name?: string } };
    };
    expect(answer.id).toBe(1);
    expect(answer.result?.serverInfo?.name).toBe("open-second-brain");
    expect(loaded(run.modules, "src/core/serving/stdio.ts")).toEqual(["src/core/serving/stdio.ts"]);
    expect(
      ["src/core/serving/http.ts", "src/core/serving/shared/server.ts"].filter((path) =>
        run.modules.has(path),
      ),
    ).toEqual([]);
  });
});
