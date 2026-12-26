/**
 * What a fresh `o2b` process loads for each way of serving (OpenSpec change
 * `decouple-store-and-diagnostics`, task 2.4e). The transports receive
 * their server operations from the command line now, so these traces pin
 * that the demand points did not move: version and help load no serving
 * code, the probe evaluates the tool surface without a transport or a
 * drain register, stdio starts without HTTP, HTTP without stdio, and the
 * shared process without either single-process transport front end.
 *
 * The tracer follows the one `entry-lazy.test.ts` uses: a preload whose
 * `Bun.plugin` records every source module the runtime resolves. The
 * runtime resolves built-in modules without asking a plugin, so the
 * built-ins of a trace are read from the import graph the boundary gate
 * builds (`scripts/boundaries/graph.ts`): every built-in a traced source
 * module imports statically. Every trace asserts a source module and a
 * built-in it must contain, so a trace that went blind to either kind
 * fails instead of passing.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildGraph } from "../../scripts/boundaries/graph.ts";
import type { ModuleGraph } from "../../scripts/boundaries/types.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = join(import.meta.dir, "../..");
const CLI = join(ROOT, "src/cli/main.ts");
const POSIX = process.platform !== "win32";
const LISTENING = "listening on";
const POLL_MS = 25;
const BUILTIN_PREFIX = "node:";
const STATIC_KIND = "value";
/** A socket folder the shared process accepts: only this user may enter it. */
const PRIVATE_DIR_MODE = 0o700;

let importGraph: ModuleGraph | undefined;

/** The import graph of the source tree, built once for the file. */
function graph(): ModuleGraph {
  importGraph ??= buildGraph(ROOT);
  return importGraph;
}

/**
 * Each module is written the moment it first resolves, not at exit: a
 * Windows kill ends the child without running its exit hooks, so a trace
 * kept until exit would be lost for the HTTP start.
 */
const TRACER = `import { openSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
const out = openSync(process.env["O2B_TRACE_OUT"], "a");
const seen = new Set<string>();
Bun.plugin({
  name: "o2b-serving-trace",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      const spec = args.path;
      const importer = args.importer;
      const path = spec.startsWith(".") && importer ? resolve(dirname(importer), spec) : spec;
      if (!seen.has(path)) {
        seen.add(path);
        writeSync(out, path + "\\n");
      }
      return undefined;
    });
  },
});
`;

const WINDOWS_ENV: Readonly<Record<string, string>> = Object.freeze({
  SystemRoot: process.env["SystemRoot"] ?? "C:\\Windows",
  COMSPEC: process.env["COMSPEC"] ?? "C:\\Windows\\system32\\cmd.exe",
  PATHEXT: process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD",
});

/** The serving modules a trace is read for. */
const MODULE = Object.freeze({
  main: "src/cli/main.ts",
  door: "src/core/serving/index.ts",
  contract: "src/core/serving/transport-contract.ts",
  server: "src/mcp/server.ts",
  tools: "src/mcp/tools.ts",
  http: "src/core/serving/http.ts",
  stdio: "src/core/serving/stdio.ts",
  drain: "src/core/serving/drain.ts",
  shared: "src/core/serving/shared/server.ts",
  toolProfiles: "src/core/serving/tool-profiles.ts",
  profiles: "src/mcp/profiles.ts",
});

/** The folder of every MCP file, and the one of the tool registrations. */
const MCP_DIR = "src/mcp/";
const REGISTRATIONS_DIR = "src/mcp/registrations/";

/** The built-in modules a trace is read for. */
const BUILTIN = Object.freeze({
  fs: "node:fs",
  http: "node:http",
  net: "node:net",
  readline: "node:readline",
});

let scratch: string | undefined;

afterEach(() => {
  if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  scratch = undefined;
});

interface Traced {
  readonly cmd: string[];
  readonly env: Record<string, string>;
  readonly trace: string;
}

/**
 * A command line for `o2b <args>` under the tracer, in an environment built
 * from nothing apart from `extraEnv`.
 */
function traced(args: ReadonlyArray<string>, extraEnv: Record<string, string> = {}): Traced {
  scratch = mkdtempSync(join(tmpdir(), "o2b-serving-trace-"));
  const preload = join(scratch, "trace-preload.ts");
  const trace = join(scratch, "resolved.txt");
  writeFileSync(preload, TRACER, "utf8");
  const home = join(scratch, "home");
  return {
    cmd: [process.execPath, "--preload", preload, CLI, ...args],
    trace,
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      USERPROFILE: home,
      TMPDIR: tmpdir(),
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_CACHE_HOME: join(home, ".cache"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      XDG_RUNTIME_DIR: join(scratch, "run"),
      ...(process.platform === "win32" ? WINDOWS_ENV : {}),
      O2B_TRACE_OUT: trace,
      OPEN_SECOND_BRAIN_CONFIG: join(scratch, "no-such-config.yaml"),
      [STORE_ROOT_ENV]: join(scratch, "store"),
      VAULT_DIR: "",
      ...extraEnv,
    },
  };
}

/**
 * The modules of a trace: the source modules it resolved, as repo-relative
 * POSIX paths, and the built-ins those modules import statically.
 */
function readTrace(trace: string): Set<string> {
  const out = new Set<string>();
  for (const line of readFileSync(trace, "utf8").split("\n")) {
    if (!line.startsWith(ROOT)) continue;
    out.add(
      line
        .slice(ROOT.length + 1)
        .split("\\")
        .join("/"),
    );
  }
  for (const edge of graph().edges) {
    if (!edge.external || !edge.to.startsWith(BUILTIN_PREFIX) || !out.has(edge.from)) continue;
    if (edge.kinds.includes(STATIC_KIND)) out.add(edge.to);
  }
  return out;
}

/** A finished traced run: its exit code and the modules it loaded. */
interface Finished {
  readonly exitCode: number | null;
  readonly modules: Set<string>;
}

/** Run `o2b <args>` to its end, with `input` on stdin (then EOF). */
function runToEnd(args: ReadonlyArray<string>, input = ""): Set<string> {
  return finish(args, input).modules;
}

function finish(
  args: ReadonlyArray<string>,
  input = "",
  extraEnv: Record<string, string> = {},
): Finished {
  const t = traced(args, extraEnv);
  const result = Bun.spawnSync(t.cmd, {
    cwd: ROOT,
    env: t.env,
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!existsSync(t.trace)) {
    throw new Error(`o2b ${args.join(" ")} left no trace\n${result.stderr.toString()}`);
  }
  return { exitCode: result.exitCode, modules: readTrace(t.trace) };
}

/** Wait until `check` holds, failing at once with the process's stderr when it ends first. */
async function waitFor(
  check: () => boolean,
  what: string,
  proc: { readonly exitCode: number | null },
  stderr: () => string,
): Promise<void> {
  const deadline = Date.now() + CLI_SPAWN_BUDGET_MS;
  while (!check()) {
    if (proc.exitCode !== null) {
      throw new Error(`the process ended (${proc.exitCode}) before ${what}\n${stderr()}`);
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}\n${stderr()}`);
    // oxlint-disable-next-line no-await-in-loop -- polling one condition
    await Bun.sleep(POLL_MS);
  }
}

function has(modules: ReadonlySet<string>, ...names: string[]): Record<string, boolean> {
  return Object.fromEntries(names.map((name) => [name, modules.has(name)]));
}

describe("version and help", () => {
  test.each([["--version"], ["--help"]])("o2b %s loads no serving code", (flag) => {
    const modules = runToEnd([flag]);
    expect(has(modules, MODULE.main)).toEqual({ [MODULE.main]: true });
    expect(has(modules, MODULE.door, MODULE.server, MODULE.http, MODULE.stdio)).toEqual({
      [MODULE.door]: false,
      [MODULE.server]: false,
      [MODULE.http]: false,
      [MODULE.stdio]: false,
    });
  });
});

describe("the probe", () => {
  test("evaluates the tool surface without a transport, a drain register or a listener", () => {
    const modules = runToEnd(["mcp", "--probe", "--json"]);
    expect(has(modules, MODULE.tools, BUILTIN.fs)).toEqual({
      [MODULE.tools]: true,
      [BUILTIN.fs]: true,
    });
    expect(
      has(modules, MODULE.http, MODULE.stdio, MODULE.drain, MODULE.shared, BUILTIN.http),
    ).toEqual({
      [MODULE.http]: false,
      [MODULE.stdio]: false,
      [MODULE.drain]: false,
      [MODULE.shared]: false,
      [BUILTIN.http]: false,
    });
  });
});

/** Whether any loaded module lies under `dir`. */
function under(modules: ReadonlySet<string>, dir: string): boolean {
  return [...modules].some((module) => module.startsWith(dir));
}

describe("a tool profile", () => {
  /** The usage error of a refused profile. */
  const USAGE_EXIT = 2;
  const UNKNOWN = "no-such-profile";
  const PROFILE_ENV = "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE";

  test.each([
    [["mcp", "--tool-profile", UNKNOWN]],
    [["mcp", "--probe", "--tool-profile", UNKNOWN]],
  ])(
    "o2b %p is refused by the choice, without the profiles, the tool table, the server or a registration",
    (args) => {
      const run = finish(args);
      expect(run.exitCode).toBe(USAGE_EXIT);
      expect(has(run.modules, MODULE.toolProfiles, BUILTIN.fs)).toEqual({
        [MODULE.toolProfiles]: true,
        [BUILTIN.fs]: true,
      });
      const loaded: Record<string, boolean> = {
        ...has(run.modules, MODULE.profiles, MODULE.tools, MODULE.server),
        [REGISTRATIONS_DIR]: under(run.modules, REGISTRATIONS_DIR),
      };
      expect(loaded).toEqual({
        [MODULE.profiles]: false,
        [MODULE.tools]: false,
        [MODULE.server]: false,
        [REGISTRATIONS_DIR]: false,
      });
    },
  );

  test("a profile named by the configuration is refused without any MCP file", () => {
    const run = finish(["mcp", "--probe"], "", { [PROFILE_ENV]: UNKNOWN });
    expect(run.exitCode).toBe(USAGE_EXIT);
    expect(has(run.modules, MODULE.toolProfiles, BUILTIN.fs)).toEqual({
      [MODULE.toolProfiles]: true,
      [BUILTIN.fs]: true,
    });
    expect(under(run.modules, MCP_DIR)).toBe(false);
  });

  test("a probe of a windowed profile expands it in the tool table, without the server", () => {
    const run = finish(["mcp", "--probe", "--json", "--tool-profile", "recall"]);
    expect(run.exitCode).toBe(0);
    expect(has(run.modules, MODULE.toolProfiles, MODULE.tools)).toEqual({
      [MODULE.toolProfiles]: true,
      [MODULE.tools]: true,
    });
    expect(has(run.modules, MODULE.server, MODULE.profiles)).toEqual({
      [MODULE.server]: false,
      [MODULE.profiles]: false,
    });
  });
});

describe("a tool called from the shell", () => {
  /** The usage error of a malformed argument, as the bridge exits with it. */
  const USAGE_EXIT = 2;

  test("a malformed argument is refused before the server is loaded", () => {
    const run = finish(["tool-call", "second_brain_status", "--tool-arg", "no-equals-sign"]);
    expect(run.exitCode).toBe(USAGE_EXIT);
    expect(has(run.modules, MODULE.main, BUILTIN.fs)).toEqual({
      [MODULE.main]: true,
      [BUILTIN.fs]: true,
    });
    expect(has(run.modules, MODULE.server)).toEqual({ [MODULE.server]: false });
  });

  test("a valid call loads the server and answers", () => {
    const run = finish(["tool-call", "second_brain_status"]);
    expect(run.exitCode).toBe(0);
    expect(has(run.modules, MODULE.server)).toEqual({ [MODULE.server]: true });
    expect(has(run.modules, MODULE.http, MODULE.stdio)).toEqual({
      [MODULE.http]: false,
      [MODULE.stdio]: false,
    });
  });
});

describe("a stdio start", () => {
  test("serves to its input's end through the supplied server, without HTTP", () => {
    const modules = runToEnd(["mcp"]);
    expect(has(modules, MODULE.stdio, MODULE.server, MODULE.contract, BUILTIN.readline)).toEqual({
      [MODULE.stdio]: true,
      [MODULE.server]: true,
      [MODULE.contract]: true,
      [BUILTIN.readline]: true,
    });
    expect(has(modules, MODULE.http, MODULE.shared, BUILTIN.http)).toEqual({
      [MODULE.http]: false,
      [MODULE.shared]: false,
      [BUILTIN.http]: false,
    });
  });
});

describe("an HTTP start", () => {
  test("listens through the supplied server, without the stdio loop", async () => {
    const t = traced(["mcp", "--transport", "http", "--port", "0"]);
    const proc = Bun.spawn(t.cmd, { cwd: ROOT, env: t.env, stdout: "pipe", stderr: "pipe" });
    let stderr = "";
    const reader = (async () => {
      for await (const chunk of proc.stderr) stderr += new TextDecoder().decode(chunk);
    })();
    try {
      await waitFor(
        () => stderr.includes(LISTENING),
        "the HTTP listener",
        proc,
        () => stderr,
      );
    } finally {
      proc.kill("SIGTERM");
    }
    await proc.exited;
    await reader;
    const modules = readTrace(t.trace);
    expect(has(modules, MODULE.http, MODULE.server, MODULE.contract, BUILTIN.http)).toEqual({
      [MODULE.http]: true,
      [MODULE.server]: true,
      [MODULE.contract]: true,
      [BUILTIN.http]: true,
    });
    expect(has(modules, MODULE.stdio, MODULE.shared)).toEqual({
      [MODULE.stdio]: false,
      [MODULE.shared]: false,
    });
  });
});

describe.skipIf(!POSIX)("a shared start", () => {
  test("serves its socket through the supplied server, without the HTTP transport", async () => {
    const t = traced(["mcp", "shared", "serve", "--watch", "off"]);
    const socketDir = join(scratch!, "s");
    mkdirSync(socketDir, { mode: PRIVATE_DIR_MODE });
    chmodSync(socketDir, PRIVATE_DIR_MODE);
    const socket = join(socketDir, "t.sock");
    t.cmd.push("--socket", socket);
    const proc = Bun.spawn(t.cmd, { cwd: ROOT, env: t.env, stdout: "pipe", stderr: "pipe" });
    let stderr = "";
    const reader = (async () => {
      for await (const chunk of proc.stderr) stderr += new TextDecoder().decode(chunk);
    })();
    await waitFor(
      () => existsSync(socket),
      "the shared socket",
      proc,
      () => stderr,
    );
    const drained = Bun.spawnSync(
      [process.execPath, CLI, "mcp", "shared", "drain", "--socket", socket],
      { cwd: ROOT, env: { ...t.env, O2B_TRACE_OUT: join(scratch!, "drain.txt") } },
    );
    expect(drained.exitCode).toBe(0);
    await proc.exited;
    await reader;
    const modules = readTrace(t.trace);
    expect(has(modules, MODULE.shared, MODULE.server, MODULE.contract, BUILTIN.net)).toEqual({
      [MODULE.shared]: true,
      [MODULE.server]: true,
      [MODULE.contract]: true,
      [BUILTIN.net]: true,
    });
    expect(has(modules, MODULE.http, BUILTIN.http)).toEqual({
      [MODULE.http]: false,
      [BUILTIN.http]: false,
    });
  });
});
