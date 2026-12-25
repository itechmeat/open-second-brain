/**
 * `o2b setup` tries the connection it wrote: the registered command is
 * started as the host would start it and has to list the tools of this
 * version. Here with the server of this checkout, with one that lacks a
 * tool, and for a host whose registration is in no file setup writes.
 */
import { beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { configPathFromEnv, TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { homeEnv } from "../helpers/platform.ts";
import { markedProcesses, PROCESS_MARK_ENV } from "../helpers/process-mark.ts";
import { runCli } from "../helpers/run-cli.ts";
import { sqliteVecLoadable } from "../helpers/sqlite-vec.ts";
import { standInServer } from "../helpers/stand-in-server.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { pathWithoutClaude } from "../helpers/without-claude.ts";

// Every case spawns processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** Setup ends with the self-test of the store, which needs the extension. */
const testWithSelftest = test.skipIf(!sqliteVecLoadable());

const mkTemp = tempDirs();
const FULL = "connection open-second-brain";
const WRITER = "connection open-second-brain-writer";

let root: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkTemp("o2b-setup-connection-");
  mkdirSync(join(root, "home"));
  env = {
    ...homeEnv(join(root, "home")),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_STATE_HOME: join(root, "state"),
    OPEN_SECOND_BRAIN_CONFIG: join(root, "config.yaml"),
    OPEN_SECOND_BRAIN_STORE_ROOT: join(root, "store"),
    PATH: pathWithLauncher(pathWithoutClaude()),
    [PROCESS_MARK_ENV]: root,
  };
});

interface Report {
  readonly verification: ReadonlyArray<{ name: string; status: string; details?: string[] }>;
}

const run = (args: ReadonlyArray<string>) => runCli([...args], { env, subprocess: true });

const CHOICES = ["--no-vault", "--agent-name", "Setup Test", "--timezone", "UTC"];

async function setup(target: string): Promise<{ code: number; report: Report }> {
  const args = ["setup", "--target", target, ...CHOICES, "--apply", "--yes", "--json"];
  const { returncode, stdout } = await run(args);
  return { code: returncode, report: JSON.parse(stdout) as Report };
}

const about = (report: Report, name: string) =>
  report.verification.find((row) => row.name === name);

testWithSelftest("the registered server answers setup and the readiness report", async () => {
  const { code, report } = await setup("cursor");
  expect(code).toBe(0);
  expect([about(report, FULL), about(report, WRITER)]).toMatchObject([
    { status: "ok" },
    { status: "ok" },
  ]);
  expect(markedProcesses(root)).toEqual([]);

  const vault = join(root, "vault");
  mkdirSync(vault);
  const connect = ["install", "--target", "cursor", "--vault", vault, "--apply", "--yes"];
  expect((await run(connect)).returncode).toBe(0);
  const doctor = await run(["doctor", "--vault", vault, "--readiness", "--json"]);
  const { readiness } = JSON.parse(doctor.stdout) as {
    readiness: ReadonlyArray<{ name: string; status: string; detail: string }>;
  };
  const probe = readiness.find(({ name }) => name === "connections")!;
  // A machine at its limit may not answer in the few seconds of the report,
  // and that is no fault; a refused tool list would be.
  expect(["pass", "unknown"]).toContain(probe.status);
  expect(probe.detail).toContain("2 connection(s)");
  expect(markedProcesses(root)).toEqual([]);
});

testWithSelftest("a server without a tool fails setup, which names the tool", async () => {
  const server = new MCPServer({ vault: null }, { scope: "full", reach: TRANSPORT_REACH.local });
  const answer = await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "tools/list",
  });
  const { tools } = (answer as { result: { tools: Array<{ name: string }> } }).result;
  const names = tools.map(({ name }) => name).filter((name) => name !== "brain_search");
  const standIn = standInServer(join(root, "bin"), { pages: [names] });
  env["PATH"] = [standIn, env["PATH"]].join(delimiter);
  // The entry of Kiro names no tool profile, so every tool is expected.
  const { code, report } = await setup("kiro");
  expect(code).toBe(5);
  expect(about(report, FULL)).toMatchObject({
    status: "failed",
    details: [expect.stringContaining("brain_search")],
  });
});

test("the names expected of an entry are those of the configuration its server reads", async () => {
  const [vault, home] = [join(root, "vault"), join(root, "home")];
  mkdirSync(vault);
  const target = ["--target", "kiro", "--vault", vault];
  expect((await run(["install", ...target, "--apply", "--yes"])).returncode).toBe(0);
  const file = join(home, ".kiro", "settings.json");
  const written = JSON.parse(readFileSync(file, "utf8")) as {
    mcpServers: Record<string, { args: string[]; env: Record<string, string> }>;
  };
  const entry = written.mcpServers["open-second-brain"]!;
  const { OPEN_SECOND_BRAIN_CONFIG: _, ...rest } = entry.env;
  const other = join(root, "other home");
  const { platform } = process;
  const place = configPathFromEnv({ ...processDirsEnv(), platform, home: other, env: {} });
  // Each file sets a smaller tool profile than the caller's configuration.
  for (const path of [place, join(home, "own.yaml")]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "mcp_tool_profile: minimal\n");
  }
  /** How many tools the server behind `own` lists, every expected one among them. */
  const listed = async (own: object): Promise<number> => {
    writeFileSync(file, JSON.stringify({ mcpServers: { "open-second-brain": own } }));
    const { stdout } = await run(["install", ...target, "--check", "--json"]);
    const { connections } = JSON.parse(stdout) as {
      connections: ReadonlyArray<{ status: string; detail: string }>;
    };
    expect(connections).toMatchObject([{ status: "passed" }]);
    return Number(/lists (\d+) tools/.exec(connections[0]!.detail)?.[1]);
  };
  const whole = await listed(entry);
  const moved = { ...rest, ...homeEnv(other), XDG_CONFIG_HOME: "", OPEN_SECOND_BRAIN_CONFIG: "" };
  for (const own of [
    { ...entry, env: moved },
    { ...entry, args: [...entry.args, "--config", "own.yaml"] },
    { ...entry, env: { ...entry.env, OPEN_SECOND_BRAIN_CONFIG: "own.yaml" } },
  ]) {
    expect(await listed(own)).toBeLessThan(whole);
  }
});

test("a host with its own plugin mechanism is told that its connection was not checked", async () => {
  const { code, report } = await setup("hermes");
  expect(code).toBe(7);
  expect(about(report, "connection")).toMatchObject({ status: "not checked" });
  expect(about(report, "MCP probe")).toMatchObject({ status: "ok" });
});
