/**
 * The board's reads of this machine's session logs, made by every caller
 * of a live dream before the pass (task-board WP14 14.0; the STOP of WP12
 * handed to WP14; review of WP12, ruling 2): each of the four async callers
 * (`o2b dream run`, `o2b brain dream`, the maintenance lane's dream task,
 * the `brain_dream` tool) awaits `readBoardDreamLogs` beside its
 * `prepareClosedQuestions` call and hands the answer to `dream()` as
 * `boardReads`, so a live pass started by each checks a relayed quote
 * whose log is on this machine. The reads never enter the queue's front
 * door; a read that throws, or one that runs past its bound, never fails
 * the pass: the pass completes and its board line says the logs were not
 * read; a caller below local reach and a machine without the private
 * partition read nothing.
 *
 * Each test has one store environment, switched, whose home folder holds
 * the host roots (`fixtures/dream.ts`).
 */
import { testPlace } from "../../helpers/dream-place.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import {
  afterEach,
  describe,
  expect,
  jest,
  setDefaultTimeout,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";

import * as dreamReads from "../../../src/core/board/dream-reads.ts";
import {
  BOARD_DREAM_READS_BOUND_MS,
  readBoardDreamLogs,
} from "../../../src/core/board/dream-reads.ts";
import * as provenance from "../../../src/core/board/provenance.ts";
import * as sessionLogs from "../../../src/core/board/session-logs.ts";
import { buildLaneTasks, prepareClosedQuestions } from "../../helpers/dream-assembly.ts";
import { LANE_TASK } from "../../../src/core/upkeep/maintenance/lane.ts";
import * as dreamModule from "../../../src/core/dream/dream.ts";
import type { DreamRunSummary } from "../../../src/core/dream/dream-types.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../../src/core/graph/transport-reach.ts";
import { resolveSearchConfig } from "../../../src/core/search/search-config.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../../src/core/serving/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import {
  DREAM_MARKER,
  claudeSession,
  dreamEnv,
  liveRequest,
  ownDream,
  proposals,
  type DreamEnv,
} from "./fixtures/dream.ts";
import { writeSource } from "./fixtures/projection.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** Session roots the environment could move away from the test's home folder. */
const ROOT_KEYS = ["CODEX_HOME", "GROK_HOME", "O2B_OPENCODE_SPOOL_DIR", "XDG_DATA_HOME"] as const;

let env: DreamEnv | undefined;
const restores: Array<() => void> = [];
const savedRoots = new Map<string, string | undefined>();
afterEach(() => {
  for (const restore of restores.splice(0).toReversed()) restore();
  setSystemTime();
  env?.e.cleanup();
  env = undefined;
  for (const [key, value] of savedRoots) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedRoots.clear();
});

const QUOTE_MISSING = "board: 0 session log(s)";
const NOT_READ = "session logs of this machine not read in this pass";

/**
 * A switched store owned by this device whose one card holds a relayed
 * quote of session `s-1`; the log of `s-1` on this machine (under a folder
 * named by the marker) holds no such quote. Its card's id.
 */
function relayedBoard(prefix: string, options: Parameters<typeof dreamEnv>[1] = {}) {
  for (const key of ROOT_KEYS) {
    savedRoots.set(key, process.env[key]);
    delete process.env[key];
  }
  const d = (env = dreamEnv(prefix, { switched: true, ...options }));
  writeSource(d.e.vault);
  if (options.partitions === undefined) ownDream(d.e);
  const identity =
    options.partitions === undefined
      ? liveRequest(d.e.vault, `Rename ${DREAM_MARKER} button`, "rename the button please", "s-1")
      : null;
  const log = claudeSession(
    d.home,
    "s-1",
    [{ role: "user", text: "Please fix the login page." }],
    DREAM_MARKER,
  );
  return { d, identity, log };
}

/** Every summary a `dream()` call returned while the test ran. */
function passes(): DreamRunSummary[] {
  const seen: DreamRunSummary[] = [];
  const original = dreamModule.dream;
  const spy = spyOn(dreamModule, "dream").mockImplementation((...args) => {
    const summary = original(...args);
    seen.push(summary);
    return summary;
  });
  restores.push(() => spy.mockRestore());
  return seen;
}

/** A spy on `fn` of `module`, restored after the test. */
function watch<T extends object>(module: T, fn: keyof T & string) {
  const spy = spyOn(module, fn as never);
  restores.push(() => (spy as { mockRestore: () => void }).mockRestore());
  return spy as unknown as { mock: { calls: unknown[][] } };
}

/** `brain_dream` through a server of `reach` over the env: the whole response. */
async function dreamTool(d: DreamEnv, reach: TransportReach): Promise<unknown> {
  const server = new MCPServer({ vault: d.e.vault, configPath: d.e.configPath }, { reach });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "dream-reads-callers-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  return server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_dream", arguments: {} },
  });
}

/** The four callers of a live dream, each started once over `d`. */
const CALLERS: ReadonlyArray<readonly [string, (d: DreamEnv) => Promise<unknown>]> = [
  [
    "o2b dream run",
    (d) =>
      runCli(["dream", "run", "--vault", d.e.vault, "--json"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
      }),
  ],
  [
    "o2b brain dream",
    (d) =>
      runCli(["brain", "dream", "--vault", d.e.vault, "--json"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
      }),
  ],
  [
    "the maintenance lane's dream task",
    async (d) => {
      const tasks = buildLaneTasks({
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: process.env,
        vault: d.e.vault,
        configPath: d.e.configPath,
        searchConfig: resolveSearchConfig({
          searchOperations,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          vault: d.e.vault,
          configPath: d.e.configPath,
        }),
        now: new Date(),
        forceCost: false,
        safeguardFor: () => ({ operation: "dream", timeoutMs: 60_000, checkpoint: () => {} }),
      });
      await tasks.tasks.find((t) => t.name === LANE_TASK.dream)!.run();
    },
  ],
  ["the brain_dream tool at local reach", (d) => dreamTool(d, TRANSPORT_REACH.local)],
];

describe("each caller of a live dream reads this machine's session logs before the pass (14.0)", () => {
  for (const [name, start] of CALLERS) {
    test(`${name}: awaits readBoardDreamLogs once and the pass checks the relayed quote against the log on this machine, with no reads handed in by a fixture`, async () => {
      const { d, identity } = relayedBoard(
        `o2b-reads-caller-${CALLERS.findIndex(([n]) => n === name)}-`,
      );
      const reads = watch(dreamReads, "readBoardDreamLogs");
      const seen = passes();
      await start(d);
      expect(reads.mock.calls.length).toBe(1);
      expect(seen.length).toBe(1);
      expect(seen[0]!.board?.logsRead).toBe(true);
      expect(seen[0]!.board?.summary).toStartWith(QUOTE_MISSING);
      const cardId = proposals(d.e).find(([, kind]) => kind === "quote-missing")?.[0];
      expect(cardId).toBeDefined();
      expect(identity).not.toBeNull();
    });
  }
});

describe("the reads stay out of the front door and never fail the pass (14.0)", () => {
  test("prepareClosedQuestions reads no session log: the enumerator and readSessionTurns are not called", async () => {
    const { d } = relayedBoard("o2b-reads-front-door-");
    const enumerate = watch(sessionLogs, "enumerateSessionLogs");
    const turns = watch(provenance, "readSessionTurns");
    await prepareClosedQuestions(d.e.vault, {
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      place: testPlace(d.e.configPath),
    });
    expect([enumerate.mock.calls.length, turns.mock.calls.length]).toEqual([0, 0]);
  });

  test("a read that throws: the pass completes, the board line says the logs were not read, no quote-missing", async () => {
    const { d } = relayedBoard("o2b-reads-throws-");
    const spy = spyOn(sessionLogs, "enumerateSessionLogs").mockImplementation(() => {
      throw new Error(`a log path ${DREAM_MARKER}`);
    });
    restores.push(() => spy.mockRestore());
    const seen = passes();
    const res = await runCli(["brain", "dream", "--vault", d.e.vault, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
    });
    expect(res.returncode).toBe(0);
    expect(seen[0]!.board?.logsRead).toBe(false);
    expect(seen[0]!.board?.summary).toContain(NOT_READ);
    expect(proposals(d.e).filter(([, kind]) => kind === "quote-missing")).toEqual([]);
    expect(`${res.stdout}${res.stderr}`).not.toContain(DREAM_MARKER);
  });

  test(`a read still running past ${BOARD_DREAM_READS_BOUND_MS} ms: the answer is no reads, at the bound`, async () => {
    const { d } = relayedBoard("o2b-reads-bound-");
    const spy = spyOn(sessionLogs, "enumerateSessionLogs").mockImplementation(
      () => new Promise(() => {}),
    );
    restores.push(() => spy.mockRestore());
    jest.useFakeTimers();
    restores.push(() => jest.useRealTimers());
    const pending = readBoardDreamLogs(d.e.vault, { boardHost: BOARD_HOST });
    jest.advanceTimersByTime(BOARD_DREAM_READS_BOUND_MS - 1);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    jest.advanceTimersByTime(2);
    expect(await pending).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("refusals before anything is read (14.0)", () => {
  test("the brain_dream tool below local reach reads no session log and runs no board step: the whole answer holds no card title, no log path and no board part", async () => {
    const { d, log } = relayedBoard("o2b-reads-remote-");
    const enumerate = watch(sessionLogs, "enumerateSessionLogs");
    const turns = watch(provenance, "readSessionTurns");
    const seen = passes();
    const answer = JSON.stringify(await dreamTool(d, TRANSPORT_REACH.remote));
    expect([enumerate.mock.calls.length, turns.mock.calls.length]).toEqual([0, 0]);
    for (const absent of [DREAM_MARKER, log, "session log", "board"]) {
      expect({ absent, found: answer.includes(absent) }).toEqual({ absent, found: false });
    }
    for (const summary of seen) expect(summary.board).toBeUndefined();
    expect(proposals(d.e)).toEqual([]);
  });

  test("a machine that does not hold the private partition: a caller reads nothing", async () => {
    const { d } = relayedBoard("o2b-reads-unheld-", { partitions: ["shared"] });
    const enumerate = watch(sessionLogs, "enumerateSessionLogs");
    const turns = watch(provenance, "readSessionTurns");
    const reads = watch(dreamReads, "readBoardDreamLogs");
    await runCli(["brain", "dream", "--vault", d.e.vault, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: d.e.configPath },
    });
    expect(reads.mock.calls.length).toBe(1);
    expect([enumerate.mock.calls.length, turns.mock.calls.length]).toEqual([0, 0]);
  });
});
