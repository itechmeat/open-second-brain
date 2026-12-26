/**
 * The check of a connection against the real server of this checkout, on
 * brains with upkeep waiting: the server is started through the command an
 * installation registers, lists every tool, starts no process of its own
 * and changes no file of the vault, its store or the configuration. The
 * same brains get their upkeep from an ordinary start
 * (`mcp-stdio-vault-refresh.test.ts`, `dream-day-check.test.ts`).
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brainManualPath } from "../../src/core/brain/paths.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION, TOOL_SCOPE, type ToolScope } from "../../src/core/serving/index.ts";
import { artifactRunDir } from "../../src/core/state/machine-state-paths.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { makeTriggerFixture } from "../core/brain/dream-trigger/fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { homeEnv } from "../helpers/platform.ts";
import { markedProcesses, PROCESS_MARK_ENV } from "../helpers/process-mark.ts";
import { treeEntries, treeSnapshot } from "../helpers/vault-digest.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { bootstrapBrain, buildPayload, probeWire } = await openInstall().groups(
  "brain",
  "adapters",
  "connection",
);

/** Long enough for a cold start of the whole server on a loaded machine. */
const PATIENT_MS = 45_000;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

/** A brain, what holds its files, and the variables that lead a server to it. */
interface Waiting {
  readonly root: string;
  readonly vault: string;
  readonly configPath: string;
  readonly env: Record<string, string>;
}

/** A vault of an earlier layout: its managed files are behind, its store migration and an old artifact wait. */
function olderVault(): Waiting {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-check-older-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const vault = join(root, "vault");
  const configPath = join(root, "config.yaml");
  mkdirSync(vault);
  writeFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
  writeFileSync(brainManualPath(vault), "stale operator copy\n");
  const artifacts = artifactRunDir(vault, "run-before");
  mkdirSync(artifacts, { recursive: true });
  const longAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
  utimesSync(artifacts, longAgo, longAgo);
  return { root, vault, configPath, env: {} };
}

/** A brain in the store of a vault whose dream of the day and whose search index wait. */
function dreamlessStore(): Waiting {
  const fixture = makeTriggerFixture({ layout: "vault" });
  cleanups.push(fixture.cleanup);
  writeFileSync(join(fixture.vault!, "note.md"), "# A note\n");
  return {
    root: fixture.tmp,
    vault: fixture.vault!,
    configPath: fixture.configPath,
    env: { O2B_DEVICE_ID: "dev-a" },
  };
}

/** The names a server of `scope` lists. */
async function listedNames(scope: ToolScope): Promise<string[]> {
  const server = new MCPServer({ vault: null }, { scope, reach: TRANSPORT_REACH.local });
  const answer = await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "tools/list",
  });
  const { tools } = (answer as { result: { tools: Array<{ name: string }> } }).result;
  return tools.map((tool) => tool.name);
}

describe("a server started for a check", () => {
  test.each<[string, () => Waiting, ToolScope]>([
    ["a vault with a migration and an upgrade waiting", olderVault, TOOL_SCOPE.full],
    ["a store with a dream and an index waiting", dreamlessStore, TOOL_SCOPE.full],
    ["the same store through the writer's entry", dreamlessStore, TOOL_SCOPE.writer],
  ])("%s: every tool, no process and no changed file", async (_, brain, scope) => {
    const { root, vault, configPath, env } = brain();
    const mark = root;
    cleanups.push(() => {
      // Only a failing check leaves any.
      for (const { pid } of markedProcesses(mark)) process.kill(pid, "SIGKILL");
    });
    const home = join(root, "home");
    const scratch = join(root, "tmp");
    for (const dir of [home, scratch]) mkdirSync(dir);
    const {
      O2B_REPAIRS_OFF: _repairs,
      OPEN_SECOND_BRAIN_SEARCH_FRESHEN_INTERVAL_S: _freshen,
      ...homes
    } = homeEnv(home);
    const payload = buildPayload({ vault, agent_name: "claude", timezone: null, configPath });
    const before = treeSnapshot(vault, { mtime: true });
    const settings = readFileSync(configPath, "utf8");
    const outcome = await probeWire({
      entry: {
        env: {},
        ...(scope === TOOL_SCOPE.full ? payload.full : payload.writer),
      },
      expected: await listedNames(scope),
      env: {
        ...homes,
        ...env,
        ...(process.env["SYSTEMROOT"] ? { SYSTEMROOT: process.env["SYSTEMROOT"] } : {}),
        ...(process.env["COMSPEC"] ? { COMSPEC: process.env["COMSPEC"] } : {}),
        // The launcher of this checkout first, and the runtime of this run.
        PATH: pathWithLauncher(),
        // The runtime keeps its own compiled files out of the home folder.
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        TMPDIR: scratch,
        TMP: scratch,
        TEMP: scratch,
        OPEN_SECOND_BRAIN_CONFIG: configPath,
        OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "true",
        OPEN_SECOND_BRAIN_DREAM_AUTO: "true",
        // The server of a session would be the shared one here.
        OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
        [PROCESS_MARK_ENV]: mark,
      },
      home,
      timeoutMs: PATIENT_MS,
    });
    expect(outcome).toMatchObject({ kind: "passed" });
    expect(markedProcesses(mark)).toEqual([]);
    expect(treeSnapshot(vault, { mtime: true })).toEqual(before);
    expect(readFileSync(configPath, "utf8")).toBe(settings);
    // Of the machine's own state every reader of a setting keeps one file:
    // which shards of the store it has seen. Nothing else is there.
    const kept = [...treeEntries(home), ...treeEntries(scratch)].filter(
      ([, entry]) => entry !== "d",
    );
    expect(kept.filter(([path]) => !path.includes("/seen-shards-"))).toEqual([]);
  });
});
