/**
 * The shared MCP process's core (`src/core/serving/shared/server.ts`), in this test
 * process, over a real Unix socket in a folder the test owns: per-connection
 * context under interleaved concurrent calls, the tool table of each
 * connection's own scope, one write gate for all connections, a crashing
 * call beside a healthy connection, the refusals that send a session back
 * to a process of its own, idle exit, status and drain.
 */

import {
  pathsBeside,
  serverAddress,
  SOCKET_PATH_MAX_BYTES,
} from "../../../src/core/serving/index.ts";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { resolveMcpLaunch } from "../../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { callerEnv, currentConnection } from "../../../src/core/runtime/connection-context.ts";
import { privateWithheld, withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import type { MCPServer } from "../../../src/mcp/server.ts";
import { buildToolTable } from "../../../src/mcp/tools.ts";
import {
  absolutePathFlags,
  environmentProblem,
  startSharedServer,
  type ServedLaunch,
  type SharedServerHandle,
} from "../../../src/core/serving/shared/server.ts";
import type { WatchModuleState } from "../../../src/core/serving/shared/watch-module.ts";
import { runCli } from "../../helpers/run-cli.ts";
import {
  helloFor,
  openShared,
  openSilent,
  type SharedTestClient,
  TEST_SURROUNDINGS,
} from "../../helpers/shared-client.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { treeEntries } from "../../helpers/vault-digest.ts";
import { MCP_ASSEMBLY } from "../../../src/mcp/server.ts";
import { heldByAnother } from "./fixtures/forwarder-windows.ts";

const mkTemp = tempDirs();
const SESSION = "OPEN_SECOND_BRAIN_SESSION_ID";

interface Fixture {
  readonly socket: string;
  readonly handle: SharedServerHandle;
  readonly log: string[];
  readonly clients: SharedTestClient[];
}

const live: Fixture[] = [];

afterEach(async () => {
  await Promise.all(
    live.splice(0).map(async (fixture) => {
      await Promise.all(fixture.clients.map((c) => c.close()));
      await fixture.handle.drain();
    }),
  );
});

/** A JSON-RPC answer. */
function answer(id: unknown, result: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result };
}

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** Reads running now, and the most seen at once, in all connections and in one. */
const readers = {
  now: 0,
  most: 0,
  mostPerConnection: 0,
  perConnection: new Map<string, number>(),
};

/** A server whose methods report the context they run in (see `serveStdio`'s use of it). */
function probeServer(launch: ServedLaunch, events: string[]): MCPServer {
  return {
    vault: null,
    reach: "local",
    classifiesWrite: (request: Record<string, unknown>) => request["method"] === "test/write",
    async handleRequest(request: Record<string, unknown>) {
      const id = request["id"];
      const method = request["method"];
      if (method === "test/probe") {
        const seen: string[] = [];
        for (let i = 0; i < 4; i += 1) {
          // oxlint-disable-next-line no-await-in-loop -- interleaving is the point
          await pause(Math.floor(Math.random() * 4));
          seen.push(
            `${process.env[SESSION]}|${process.cwd()}|${currentConnection()?.id}|${launch.scope}|${launch.workspaceDir}`,
          );
        }
        return answer(id, { seen });
      }
      if (method === "test/withheld") {
        return answer(id, {
          seen: await withPrivateWithheld(true, async () => {
            const seen: boolean[] = [];
            for (let i = 0; i < 4; i += 1) {
              // oxlint-disable-next-line no-await-in-loop -- interleaving is the point
              await pause(2);
              seen.push(privateWithheld());
            }
            return seen;
          }),
        });
      }
      if (method === "test/local") {
        const seen: boolean[] = [];
        for (let i = 0; i < 4; i += 1) {
          // oxlint-disable-next-line no-await-in-loop -- interleaving is the point
          await pause(1);
          seen.push(privateWithheld());
        }
        return answer(id, { seen });
      }
      if (method === "test/write") {
        const tag = `${currentConnection()?.id}:${String((request["params"] as { n?: number }).n)}`;
        events.push(`enter ${tag}`);
        await pause(3);
        events.push(`exit ${tag}`);
        return answer(id, { ok: true });
      }
      if (method === "test/slow-read") {
        readers.now += 1;
        readers.most = Math.max(readers.most, readers.now);
        const mine = `${currentConnection()?.id}`;
        readers.perConnection.set(mine, (readers.perConnection.get(mine) ?? 0) + 1);
        readers.mostPerConnection = Math.max(
          readers.mostPerConnection,
          readers.perConnection.get(mine) ?? 0,
        );
        await pause(25);
        readers.perConnection.set(mine, (readers.perConnection.get(mine) ?? 1) - 1);
        readers.now -= 1;
        return answer(id, { ok: true });
      }
      if (method === "test/crash") throw new Error("a call that crashes");
      if (method === "test/crash-later") {
        await pause(1);
        throw new Error("a call that crashes after an await");
      }
      return answer(id, { method });
    },
  } as unknown as MCPServer;
}

async function startFixture(
  options: {
    idleExitMs?: number;
    probe?: boolean;
    events?: string[];
    takeOver?: boolean;
    readConcurrency?: number;
    collect?: () => void;
    quietCollectMs?: number;
    vault?: string;
    onFirstToolsList?: (launch: ServedLaunch) => Promise<void> | void;
  } = {},
): Promise<Fixture> {
  const dir = join(mkTemp("o2b-shared-server-"), "run");
  mkdirSync(dir);
  chmodSync(dir, 0o700);
  const socket = join(dir, "s.sock");
  const log: string[] = [];
  const events = options.events ?? [];
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: options.idleExitMs ?? 60_000,
    log: (line) => log.push(line),
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch:
      options.vault === undefined
        ? resolveMcpLaunch
        : async (argv, err) => {
            const launch = await resolveMcpLaunch(argv, err);
            return typeof launch === "number" || launch.kind !== "serve"
              ? launch
              : { ...launch, vault: options.vault ?? null };
          },
    ...(options.onFirstToolsList !== undefined
      ? { onFirstToolsList: options.onFirstToolsList }
      : {}),
    ...(options.takeOver === false ? { takeOver: false } : {}),
    ...(options.readConcurrency !== undefined ? { readConcurrency: options.readConcurrency } : {}),
    ...(options.collect !== undefined ? { collect: options.collect } : {}),
    ...(options.quietCollectMs !== undefined ? { quietCollectMs: options.quietCollectMs } : {}),
    ...(options.probe === true
      ? { makeServer: (launch: ServedLaunch) => probeServer(launch, events) }
      : {}),
  });
  const fixture = { socket, handle, log, clients: [] as SharedTestClient[] };
  live.push(fixture);
  return fixture;
}

async function connectAs(
  fixture: Fixture,
  input: { argv?: string[]; cwd?: string; env?: Record<string, string | undefined> } = {},
): Promise<SharedTestClient> {
  const client = await openShared(
    fixture.socket,
    helloFor({
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      argv: input.argv ?? [],
      cwd: input.cwd ?? mkTemp("o2b-shared-cwd-"),
      env: { ...process.env, ...input.env },
    }),
  );
  fixture.clients.push(client);
  return client;
}

describe("the path flags of a connection", () => {
  const cwd = resolve("/started/here");
  test.each([
    [
      ["--vault", "~/notes"],
      ["--vault", join(homedir(), "notes")],
    ],
    [["--vault=~"], [`--vault=${homedir()}`]],
    [
      ["--vault", "notes"],
      ["--vault", join(cwd, "notes")],
    ],
    // The parser reads the tilde of no other flag.
    [["--config=~/c.yaml"], [`--config=${join(cwd, "~", "c.yaml")}`]],
    // A blank reaches the parser, which refuses it.
    [
      ["--vault", " "],
      ["--vault", " "],
    ],
    [["--repo="], ["--repo="]],
    [
      ["--scope", "~"],
      ["--scope", "~"],
    ],
  ])("%j is what a process of its own would read", (given, read) => {
    expect(absolutePathFlags(given, cwd)).toEqual(read);
  });
});

describe("shared server: one connection's context is never another's", () => {
  test.each([
    ["a taken-over descriptor", true],
    ["the runtime's socket", false],
  ])(
    "identity, scope and folder stay per connection under interleaved concurrent calls (%s)",
    async (_carrier, takeOver) => {
      const fixture = await startFixture({ probe: true, takeOver });
      const dirA = mkTemp("o2b-shared-a-");
      const dirB = mkTemp("o2b-shared-b-");
      const a = await connectAs(fixture, {
        argv: ["--scope", "writer", "--harness", "claude-code"],
        cwd: dirA,
        env: { [SESSION]: "session-a" },
      });
      const b = await connectAs(fixture, { cwd: dirB, env: { [SESSION]: "session-b" } });
      expect(a.reply["o2b_welcome"]).toBe(1);
      expect(b.reply["o2b_welcome"]).toBe(1);
      const calls = [];
      for (let i = 0; i < 12; i += 1) {
        calls.push(a.request("test/probe").then((r) => ({ who: "a", r })));
        calls.push(b.request("test/probe").then((r) => ({ who: "b", r })));
      }
      const answers = await Promise.all(calls);
      const idA = String(a.reply["connection"]);
      const idB = String(b.reply["connection"]);
      for (const { who, r } of answers) {
        const seen = (r["result"] as { seen: string[] }).seen;
        for (const line of seen) {
          expect(line).toBe(
            who === "a"
              ? `session-a|${dirA}|${idA}|writer|${dirA}`
              : `session-b|${dirB}|${idB}|full|${dirB}`,
          );
        }
      }
      // Outside every connection the test process reads its own values.
      expect(process.env[SESSION]).not.toBe("session-a");
      const carriers = fixture.handle.status().connections.map((c) => c.transport);
      expect(carriers).toEqual(
        takeOver && process.platform !== "win32"
          ? ["descriptor", "descriptor"]
          : ["socket", "socket"],
      );
    },
  );

  test("a private-withheld connection beside a local one: the scope never crosses", async () => {
    const fixture = await startFixture({ probe: true });
    const a = await connectAs(fixture);
    const b = await connectAs(fixture);
    const calls = [];
    for (let i = 0; i < 8; i += 1) {
      calls.push(a.request("test/withheld"));
      calls.push(b.request("test/local"));
    }
    const answers = await Promise.all(calls);
    for (let i = 0; i < answers.length; i += 1) {
      const seen = ((answers[i] as Record<string, unknown>)["result"] as { seen: boolean[] }).seen;
      expect(seen).toEqual(i % 2 === 0 ? [true, true, true, true] : [false, false, false, false]);
    }
  });

  test("each connection gets the tool table of its own scope, and a call outside it is refused", async () => {
    const fixture = await startFixture();
    const writer = await connectAs(fixture, { argv: ["--scope", "writer"] });
    const full = await connectAs(fixture);
    const init = {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    };
    await Promise.all([writer.request("initialize", init), full.request("initialize", init)]);
    const [w, f] = await Promise.all([writer.request("tools/list"), full.request("tools/list")]);
    const writerTools = ((w["result"] as { tools: { name: string }[] }).tools ?? []).map(
      (t) => t.name,
    );
    const fullTools = ((f["result"] as { tools: { name: string }[] }).tools ?? []).map(
      (t) => t.name,
    );
    expect(writerTools.length).toBeGreaterThan(0);
    expect(fullTools.length).toBeGreaterThan(writerTools.length);
    const forbidden = fullTools.filter((name) => !writerTools.includes(name));
    expect(forbidden.length).toBeGreaterThan(0);
    const refused = await writer.request("tools/call", { name: forbidden[0], arguments: {} });
    expect(refused["error"]).toBeDefined();
    expect(JSON.stringify(refused["error"])).toContain(String(forbidden[0]));
  });
});

/** The names a connection lists. */
async function listedNames(client: SharedTestClient): Promise<string[]> {
  const listed = (await client.request("tools/list"))["result"] as { tools?: { name: string }[] };
  return (listed.tools ?? []).map((t) => t.name);
}

describe("shared server: every session start runs the start-up maintenance", () => {
  test("in its own context, once per session, and never twice at once for one vault", async () => {
    const vault = mkTemp("o2b-shared-vault-");
    const started: string[] = [];
    const held: Array<() => void> = [];
    const fixture = await startFixture({
      probe: true,
      vault,
      onFirstToolsList: (launch) => {
        // The content repairs' start check reads the session's own switch.
        started.push(`${process.env[SESSION]}|${callerEnv()["O2B_REPAIRS_OFF"]}|${launch.vault}`);
        return new Promise<void>((done) => held.push(done));
      },
    });
    const a = await connectAs(fixture, { env: { [SESSION]: "a", O2B_REPAIRS_OFF: "all" } });
    await a.request("tools/list");
    await a.request("tools/list");
    expect(started).toEqual([`a|all|${vault}`]);
    // A session that starts while a's refresh of the same vault runs skips its own.
    const b = await connectAs(fixture, { env: { [SESSION]: "b", O2B_REPAIRS_OFF: "none" } });
    await b.request("tools/list");
    expect(started).toEqual([`a|all|${vault}`]);
    for (const done of held.splice(0)) done();
    await pause(5);
    // Once it ended, the next session start runs again, with its own environment.
    const c = await connectAs(fixture, { env: { [SESSION]: "c", O2B_REPAIRS_OFF: "none" } });
    await c.request("tools/list");
    expect(started).toEqual([`a|all|${vault}`, `c|none|${vault}`]);
    for (const done of held.splice(0)) done();
    // A writer session runs none, as a process of its own of that scope does.
    const writer = await connectAs(fixture, {
      argv: ["--scope", "writer"],
      env: { [SESSION]: "w" },
    });
    await writer.request("tools/list");
    expect(started).toHaveLength(2);
  });

  test("a refresh that throws at once frees its vault for the next session", async () => {
    const vault = mkTemp("o2b-shared-vault-");
    const started: string[] = [];
    const fixture = await startFixture({
      probe: true,
      vault,
      onFirstToolsList: () => {
        started.push(String(process.env[SESSION]));
        throw new Error("a refresh that fails at once");
      },
    });
    const a = await connectAs(fixture, { env: { [SESSION]: "a" } });
    expect((await a.request("tools/list"))["result"]).toBeDefined();
    const b = await connectAs(fixture, { env: { [SESSION]: "b" } });
    await b.request("tools/list");
    expect(started).toEqual(["a", "b"]);
  });
});

describe("shared server: a read-only connection reaches no write tool", () => {
  // The product's narrowest surface is a window of read tools: a connection
  // launched with `--allow-tool` for every read tool and no other. In the
  // shared process it shares the process with a full connection that holds
  // every write tool; none of them may be listed or callable for it.
  const table = buildToolTable("full");
  const readTools = table.filter((t) => t.kind === "read").map((t) => t.name);
  const writeTools = table.filter((t) => t.kind !== "read").map((t) => t.name);

  test("every write tool is absent from its list and refused by name, beside a full connection", async () => {
    expect(writeTools.length).toBeGreaterThan(0);
    const fixture = await startFixture();
    const full = await connectAs(fixture);
    const reader = await connectAs(fixture, {
      argv: readTools.flatMap((name) => ["--allow-tool", name]),
    });
    const init = {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    };
    await Promise.all([full.request("initialize", init), reader.request("initialize", init)]);
    const [fullListed, readerListed] = await Promise.all([listedNames(full), listedNames(reader)]);
    expect(writeTools.filter((name) => fullListed.includes(name)).length).toBeGreaterThan(0);
    expect(readerListed.length).toBeGreaterThan(0);
    expect(readerListed.filter((name) => writeTools.includes(name))).toEqual([]);
    // One row per write tool: the call is refused with the tool named, and
    // the full connection's interleaved list call keeps its own surface.
    const reached: string[] = [];
    for (const name of writeTools) {
      // oxlint-disable-next-line no-await-in-loop -- one row at a time names the row that fails
      const [refused, beside] = await Promise.all([
        reader.request("tools/call", { name, arguments: {} }),
        full.request("tools/list"),
      ]);
      const error = refused["error"] as { message?: string } | undefined;
      if (error === undefined || !String(error.message).includes(name)) {
        reached.push(`${name}: ${JSON.stringify(refused).slice(0, 200)}`);
      }
      expect(((beside["result"] as { tools: unknown[] }).tools ?? []).length).toBe(
        fullListed.length,
      );
    }
    expect(reached).toEqual([]);
  });
});

describe("shared server: a program that only reads beside one that writes", () => {
  const VARIABLE = "OPEN_SECOND_BRAIN_MCP_READ_ONLY";
  const CONFIG = "OPEN_SECOND_BRAIN_CONFIG";
  const configBefore = process.env[CONFIG];
  afterEach(() => {
    if (configBefore === undefined) delete process.env[CONFIG];
    else process.env[CONFIG] = configBefore;
  });
  const note = (client: SharedTestClient, name: string) =>
    client.request("tools/call", {
      name: "brain_create_note",
      arguments: { path: `notes/${name}.md`, frontmatter: { title: "New" }, content: "text" },
    });
  const codeOf = (frame: Record<string, unknown>): unknown =>
    (frame["error"] as { data?: { code?: string } } | undefined)?.data?.code;

  test("each has its own rights, whichever way it was started, and only the writer writes", async () => {
    const vault = mkTemp("o2b-shared-vault-");
    const config = join(mkTemp("o2b-shared-config-"), "config.yaml");
    writeFileSync(config, `vault: ${JSON.stringify(vault)}\n`);
    (await openInstall().brain()).bootstrapBrain(vault, { configPath: config });
    // The process and its connections share one configuration, taken from the environment.
    process.env[CONFIG] = config;
    // The brain of this machine is kept in the vault, so the two hold all of it.
    const bytes = () => [...treeEntries(vault), ["config", readFileSync(config, "utf8")]];
    const before = bytes();
    const refreshed: string[] = [];
    const fixture = await startFixture({
      vault,
      onFirstToolsList: () => void refreshed.push(String(process.env[SESSION])),
    });
    const flag = await connectAs(fixture, { argv: ["--read-only"], env: { [SESSION]: "flag" } });
    const variable = await connectAs(fixture, { env: { [SESSION]: "variable", [VARIABLE]: "1" } });
    const [flagNames, variableNames] = await Promise.all([
      listedNames(flag),
      listedNames(variable),
    ]);
    expect(flagNames).toContain("brain_search");
    expect(flagNames).not.toContain("brain_create_note");
    expect(variableNames).toEqual(flagNames);
    // A third one reads, is refused a note and ends its input.
    const leaving = await connectAs(fixture, { argv: ["--read-only"] });
    const read = await leaving.request("tools/call", {
      name: "brain_pinned_context",
      arguments: {},
    });
    expect((read["result"] as { isError: boolean }).isError).toBe(false);
    expect(codeOf(await note(leaving, "leaving"))).toBe("server_read_only");
    await leaving.close();
    expect(refreshed).toEqual([]);
    expect(bytes()).toEqual(before);

    const writer = await connectAs(fixture, { env: { [SESSION]: "writer", [VARIABLE]: "" } });
    expect(await listedNames(writer)).toContain("brain_create_note");
    expect(refreshed).toEqual(["writer"]);
    const [byFlag, byVariable, written] = await Promise.all([
      note(flag, "flag"),
      note(variable, "variable"),
      note(writer, "writer"),
    ]);
    expect([codeOf(byFlag), codeOf(byVariable), codeOf(written)]).toEqual([
      "server_read_only",
      "server_read_only",
      undefined,
    ]);
    expect(
      ["flag", "variable", "writer"].map((n) => existsSync(join(vault, "notes", `${n}.md`))),
    ).toEqual([false, false, true]);
  });
});

describe("shared server: one write gate for every connection", () => {
  test("writes of two connections never overlap and keep their arrival order per connection", async () => {
    const events: string[] = [];
    const fixture = await startFixture({ probe: true, events });
    const a = await connectAs(fixture);
    const b = await connectAs(fixture);
    const calls = [];
    for (let n = 0; n < 5; n += 1) {
      calls.push(a.request("test/write", { n }));
      calls.push(b.request("test/write", { n }));
    }
    await Promise.all(calls);
    expect(events.length).toBe(20);
    for (let i = 0; i < events.length; i += 2) {
      expect(events[i]?.startsWith("enter ")).toBe(true);
      expect(events[i + 1]).toBe(`exit ${events[i]?.slice("enter ".length)}`);
    }
    const order = (id: string): number[] =>
      events.filter((e) => e.startsWith(`enter ${id}:`)).map((e) => Number(e.split(":")[1]));
    expect(order(String(a.reply["connection"]))).toEqual([0, 1, 2, 3, 4]);
    expect(order(String(b.reply["connection"]))).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("shared server: a crashing call ends nothing else", () => {
  test("a call that throws is answered with an error and both connections go on", async () => {
    const fixture = await startFixture({ probe: true });
    const a = await connectAs(fixture, { env: { [SESSION]: "a" } });
    const b = await connectAs(fixture, { env: { [SESSION]: "b" } });
    const [crash, later, other] = await Promise.all([
      a.request("test/crash"),
      a.request("test/crash-later"),
      b.request("test/probe"),
    ]);
    expect(crash["error"]).toBeDefined();
    expect(later["error"]).toBeDefined();
    expect(other["result"]).toBeDefined();
    const again = await a.request("test/probe");
    expect(((again["result"] as { seen: string[] }).seen[0] ?? "").startsWith("a|")).toBe(true);
    expect(fixture.handle.status().connections.length).toBe(2);
    // Each accepted connection is carried as a plain descriptor, off the
    // runtime's socket housekeeping (src/core/serving/shared/fd-channel.ts).
    if (process.platform !== "win32") {
      expect(fixture.handle.status().connections.map((c) => c.transport)).toEqual([
        "descriptor",
        "descriptor",
      ]);
    }
  });
});

describe("shared server: one cap on concurrent reads for all connections", () => {
  test("three connections, each at its own cap of four, never run more reads at once than the process cap", async () => {
    readers.now = 0;
    readers.most = 0;
    readers.mostPerConnection = 0;
    readers.perConnection.clear();
    const fixture = await startFixture({ probe: true, readConcurrency: 6 });
    const clients = await Promise.all([connectAs(fixture), connectAs(fixture), connectAs(fixture)]);
    const calls = clients.flatMap((c) =>
      Array.from({ length: 8 }, () => c.request("test/slow-read")),
    );
    const answers = await Promise.all(calls);
    expect(answers.every((a) => (a["result"] as { ok?: boolean }).ok === true)).toBe(true);
    // Twelve could run at once by the per-connection caps alone.
    expect(readers.most).toBe(6);
    expect(readers.mostPerConnection).toBeLessThanOrEqual(4);
    expect(readers.now).toBe(0);
  });
});

describe("shared server: refusals send the session back to a process of its own", () => {
  const cases: Array<{
    name: string;
    reason: string;
    hello: (base: Record<string, unknown>) => Record<string, unknown>;
    contains?: string;
  }> = [
    {
      name: "another installed version",
      reason: "version",
      hello: (base) => ({ ...base, version: "0.0.0-other" }),
      contains: "0.0.0-other",
    },
    { name: "another protocol", reason: "protocol", hello: (base) => ({ ...base, protocol: 99 }) },
    {
      name: "another code root",
      reason: "root",
      hello: (base) => ({ ...base, root: "/elsewhere" }),
    },
    {
      name: "a process-wide variable that differs",
      reason: "environment",
      hello: (base) => ({ ...base, env: { ...(base["env"] as object), O2B_DEVICE_ID: "another" } }),
      contains: "O2B_DEVICE_ID",
    },
    {
      name: "an embedding setting that differs",
      reason: "environment",
      hello: (base) => ({
        ...base,
        env: { ...(base["env"] as object), OPEN_SECOND_BRAIN_EMBEDDING_CONCURRENCY: "9" },
      }),
      contains: "OPEN_SECOND_BRAIN_EMBEDDING_CONCURRENCY",
    },
    {
      name: "the secret store's passphrase",
      reason: "environment",
      hello: (base) => ({
        ...base,
        env: { ...(base["env"] as object), OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE: "x" },
      }),
      contains: "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
    },
    {
      name: "another machine config",
      reason: "config",
      hello: (base) => ({ ...base, argv: ["--config", "/somewhere/else.yaml"] }),
    },
    {
      name: "an HTTP server",
      reason: "not_shareable",
      hello: (base) => ({ ...base, argv: ["--transport", "http"] }),
    },
    {
      name: "a scope o2b mcp refuses, with its words",
      reason: "launch",
      hello: (base) => ({ ...base, argv: ["--scope", "nope"] }),
      contains: "o2b mcp: invalid --scope value: nope",
    },
    {
      name: "another proxy than the runtime of the process uses",
      reason: "environment",
      hello: (base) => ({
        ...base,
        env: { ...(base["env"] as object), HTTPS_PROXY: "http://127.0.0.1:9" },
      }),
      contains: "HTTPS_PROXY",
    },
    {
      name: "another time zone",
      reason: "environment",
      hello: (base) => ({ ...base, env: { ...(base["env"] as object), TZ: "Etc/GMT+11" } }),
      contains: "TZ",
    },
    {
      name: "a relative folder",
      reason: "malformed",
      hello: (base) => ({ ...base, cwd: "relative/folder" }),
    },
    {
      name: "a first line that is no hello",
      reason: "malformed",
      hello: () => ({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      contains: "not a hello",
    },
  ];

  for (const testCase of cases) {
    test(testCase.name, async () => {
      const fixture = await startFixture();
      const base = helloFor({
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        cwd: mkTemp("o2b-shared-cwd-"),
        env: { ...process.env },
      });
      const client = await openShared(fixture.socket, testCase.hello(base));
      fixture.clients.push(client);
      expect(client.reply["o2b_refused"]).toBe(testCase.reason);
      if (testCase.contains !== undefined) {
        expect(String(client.reply["message"])).toContain(testCase.contains);
      }
      const status = fixture.handle.status();
      expect(status.refused_total).toBe(1);
      expect(status.refusals.map((r) => [r.reason, r.message])).toEqual([
        [testCase.reason, String(client.reply["message"])],
      ]);
      expect(status.connections.length).toBe(0);
      expect(fixture.log).toContain(
        `server: refused a hello (${testCase.reason}): ${String(client.reply["message"])}`,
      );
    });
  }
});

describe("shared server: life cycle", () => {
  test("it exits by itself after the idle period with no connection, and removes its socket", async () => {
    const fixture = await startFixture({ idleExitMs: 150, probe: true });
    const a = await connectAs(fixture);
    await a.request("test/probe");
    await pause(300);
    // An open connection keeps it up past the idle period.
    expect(existsSync(fixture.socket)).toBe(true);
    await a.close();
    expect(await fixture.handle.done).toBe("idle");
    expect(existsSync(fixture.socket)).toBe(false);
  });

  test("status lists the connections; drain lets a write in flight finish, then stops", async () => {
    const events: string[] = [];
    const fixture = await startFixture({ probe: true, events });
    const a = await connectAs(fixture, { argv: ["--scope", "writer"] });
    const status = await openShared(fixture.socket, { o2b_control: "status" });
    expect(status.reply["o2b_status"]).toBe(1);
    expect((status.reply["connections"] as unknown[]).length).toBe(1);
    expect((status.reply["connections"] as Array<{ scope: string }>)[0]?.scope).toBe("writer");
    const write = a.request("test/write", { n: 1 });
    await pause(1);
    const drain = await openShared(fixture.socket, { o2b_control: "drain" });
    expect(drain.reply["o2b_draining"]).toBe(true);
    expect((await write)["result"]).toEqual({ ok: true });
    expect(await fixture.handle.done).toBe("drained");
    expect(events).toEqual([
      `enter ${String(a.reply["connection"])}:1`,
      `exit ${String(a.reply["connection"])}:1`,
    ]);
  });
});

describe("shared server: hand-over order", () => {
  test("the lock is released only after the watch module stopped", async () => {
    const dir = join(mkTemp("o2b-shared-server-"), "run");
    mkdirSync(dir);
    chmodSync(dir, 0o700);
    const order: string[] = [];
    let state: WatchModuleState = { state: "on", mode: "held", address: null, since: "x" };
    const handle = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: join(dir, "s.sock"),
      configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 60_000,
      log: () => {},
      ownEnv: { ...process.env },
      surroundings: TEST_SURROUNDINGS,
      resolveLaunch: resolveMcpLaunch,
      held: true,
      releaseLock: () => order.push("lock released"),
      watch: {
        mode: "held",
        start: async () => state,
        stop: async () => {
          await pause(100);
          state = { state: "off", mode: "held", reason: "stopped" };
          order.push("watch stopped");
        },
        state: () => state,
      },
    });
    try {
      const handedOver = await handle.handOver();
      expect(handedOver.watch).toBe("stopped");
      // A process waiting for the lock (the watch service's start) must find
      // the store's watch claim free once it holds the lock.
      expect(order).toEqual(["watch stopped", "lock released"]);
    } finally {
      await handle.drain();
    }
  });
});

/** A process on `socket`, and a session on it. */
async function served(socket: string): Promise<Fixture & { readonly session: SharedTestClient }> {
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: 60_000,
    log: () => {},
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
    makeServer: (launch) => probeServer(launch, []),
  });
  const fixture: Fixture = { socket, handle, log: [], clients: [] };
  live.push(fixture);
  return { ...fixture, session: await connectAs(fixture) };
}

/** The process that answers at `socket`, by when it started; `null` when nobody does. */
const startOf = async (socket: string): Promise<unknown> =>
  openShared(socket, { o2b_control: "status" }).then(
    (client) => client.reply["started_at"],
    () => null,
  );

describe("shared server: the address of the process that serves", () => {
  /** A folder that makes the path of a key's socket `length` bytes long. */
  function socketOfLength(length: number): string {
    const base = mkdtempSync(process.platform === "win32" ? join(tmpdir(), "a-") : "/tmp/o2b-ad-");
    folders.push(base);
    const name = "s-0123456789abcdef.sock";
    const dir = join(base, "r".repeat(Math.max(1, length - base.length - name.length - 2)));
    mkdirSync(dir);
    chmodSync(dir, 0o700);
    return join(dir, name);
  }
  const folders: string[] = [];
  afterAll(() => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  });

  // The second one is the longest that can be bound: no room for a longer name beside it.
  for (const length of [70, SOCKET_PATH_MAX_BYTES]) {
    test(`stays when a process that handed over ends after its last session, a path of ${length} bytes`, async () => {
      const socket = socketOfLength(length);
      const first = await served(socket);
      await first.handle.handOver();
      // Two processes never start in the same millisecond; two servers of a test might.
      await pause(2);
      const next = await served(socket);
      expect(await startOf(socket)).toBe(next.handle.status().started_at);
      expect((await first.session.request("still/here"))["result"]).toEqual({
        method: "still/here",
      });

      await first.session.close();
      expect(await first.handle.done).toBe("handed-over");
      expect(await startOf(socket)).toBe(next.handle.status().started_at);
      expect(readdirSync(dirname(socket))).toEqual([basename(socket)]);
    });
  }

  test("stays when a process ends whose address another one replaced", async () => {
    const socket = socketOfLength(70);
    const first = await served(socket);
    unlinkSync(socket);
    await pause(2);
    const next = await served(socket);
    await first.handle.drain();
    expect(await startOf(socket)).toBe(next.handle.status().started_at);
  });
});

describe("shared server: no session is welcomed by a process on its way out", () => {
  test("a hello during an idle exit's slow watch stop is never welcomed", async () => {
    const dir = join(mkTemp("o2b-shared-server-"), "run");
    mkdirSync(dir);
    chmodSync(dir, 0o700);
    const socket = join(dir, "s.sock");
    let state: WatchModuleState = { state: "on", mode: "auto", address: null, since: "x" };
    const handle = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: socket,
      configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 50,
      log: () => {},
      ownEnv: { ...process.env },
      surroundings: TEST_SURROUNDINGS,
      resolveLaunch: resolveMcpLaunch,
      watch: {
        mode: "auto",
        start: async () => state,
        stop: async () => {
          await pause(300);
          state = { state: "off", mode: "auto", reason: "stopped" };
        },
        state: () => state,
      },
    });
    await pause(150);
    const reply = await openShared(
      socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        argv: [],
        cwd: "/",
        env: { ...process.env },
      }),
      2000,
    ).then(
      async (client) => {
        await client.close();
        return client.reply;
      },
      (): Record<string, unknown> => ({ unreachable: true }),
    );
    expect(reply["o2b_welcome"]).toBeUndefined();
    expect(await handle.done).toBe("idle");
  });

  test("a connection opened before a hand-over and greeted after it is refused", async () => {
    const fixture = await startFixture();
    const { socket: early, say } = await openSilent(fixture.socket);
    await fixture.handle.handOver();
    const line = await new Promise<string>((done) => {
      let text = "";
      early.on("data", (chunk) => {
        text += chunk.toString("utf8");
        if (text.includes("\n")) done(text);
      });
      early.on("close", () => done(text));
      say(
        helloFor({
          root: SHARED_CODE_ROOT,
          version: SERVER_VERSION,
          argv: [],
          cwd: "/",
          env: { ...process.env },
        }),
      );
    });
    early.destroy();
    expect(JSON.parse(line.split("\n")[0] ?? "{}")["o2b_refused"]).toBe("draining");
  });
});

describe("shared server: o2b mcp shared status, as text", () => {
  test("names whether it is held, a stand-in or handed over, its watch module and each connection's carrier", async () => {
    const fixture = await startFixture({ probe: true });
    await connectAs(fixture, { argv: ["--scope", "writer"] });
    const shown = await runCli(["mcp", "shared", "status", "--socket", fixture.socket]);
    expect(shown.returncode).toBe(0);
    expect(shown.stdout).toContain("held no, stand-in no, handed over no, watch module none");
    expect(shown.stdout).toMatch(/c\d+ scope writer harness - cwd \S+ (descriptor|socket)/);
  });
});

describe("shared server: memory after work", () => {
  test("one collection once the process falls quiet after work, none while it idles", async () => {
    let collections = 0;
    // Wide against a stall of a busy machine: two requests 30 ms apart must fall into one window.
    const quietMs = 500;
    const fixture = await startFixture({
      probe: true,
      collect: () => {
        collections += 1;
      },
      quietCollectMs: quietMs,
    });
    const a = await connectAs(fixture);
    await pause(quietMs + 150);
    // A connection opening is no work: nothing to collect yet.
    expect(collections).toBe(0);
    await a.request("test/probe");
    await pause(30);
    await a.request("test/probe");
    expect(collections).toBe(0);
    const deadline = Date.now() + 10_000;
    while (collections === 0 && Date.now() < deadline) await pause(20);
    expect(collections).toBe(1);
    // Idle: no repeating timer, no more collections.
    await pause(quietMs + 250);
    expect(collections).toBe(1);
    // Above the deadline, so that a miss is reported by the expectation.
  }, 30_000);
});

describe("shared server: the machine config is compared as the file it names", () => {
  test("a session that names no config beside a process started with the config named is no environment problem", () => {
    const own = {
      HOME: "/home/u",
      OPEN_SECOND_BRAIN_CONFIG: "/home/u/.config/open-second-brain/config.yaml",
    };
    expect(environmentProblem({ HOME: "/home/u" }, own)).toBeNull();
    // A relative one is still refused: it would resolve against the process's folder.
    expect(
      environmentProblem({ HOME: "/home/u", OPEN_SECOND_BRAIN_CONFIG: "rel.yaml" }, own),
    ).toContain("relative");
  });
});

describe("shared server: the environment of a connection on Windows", () => {
  const own = { USERPROFILE: "C:\\Users\\a", HTTP_PROXY: "http://p" };
  const problem = (env: Record<string, string>) => environmentProblem(env, own, "win32");

  test("a variable is the same one in any letter case", () => {
    expect(problem({ UserProfile: "C:\\Users\\a", http_proxy: "http://p" })).toBeNull();
    expect(problem({ UserProfile: "C:\\Users\\a", http_proxy: "http://q" })).toContain(
      "HTTP_PROXY",
    );
    expect(problem({ ...own, open_second_brain_embedding_model: "m" })).toContain(
      "OPEN_SECOND_BRAIN_EMBEDDING_MODEL",
    );
    expect(problem({ ...own, Open_Second_Brain_Secrets_Passphrase: "x" })).toContain("carries");
  });

  test("a path that lacks its drive is relative, but the home folder of a shell counts for nothing", () => {
    const config = (value: string) => problem({ ...own, OPEN_SECOND_BRAIN_CONFIG: value });
    expect(config("\\c.yaml")).toContain("relative");
    expect(config("C:c.yaml")).toContain("relative");
    expect(config("C:/c.yaml")).toBeNull();
    expect(config("\\\\server\\share\\c.yaml")).toBeNull();
    // Also where only one of the two has it: a shell sets it, a desktop does not.
    const home = { HOME: "/c/Users/a" };
    expect(environmentProblem({ ...own, ...home }, { ...own, ...home }, "win32")).toBeNull();
    expect(environmentProblem({ ...own, ...home }, own, "win32")).toBeNull();
    expect(environmentProblem(own, { ...own, ...home }, "win32")).toBeNull();
    expect(environmentProblem({ ...own, ...home }, own, "linux")).toContain("HOME");
    expect(problem({ USERPROFILE: "C:\\Users\\b", HTTP_PROXY: "http://p" })).toContain(
      "USERPROFILE",
    );
  });
});

describe.skipIf(process.platform !== "win32")("shared server: the word of the address", () => {
  test("a first line without it, or with another one, is told nothing", async () => {
    const fixture = await startFixture();
    for (const first of [{ o2b_control: "status" }, { o2b_control: "status", o2b_door: "0" }]) {
      // oxlint-disable-next-line no-await-in-loop -- one connection after the other
      const client = await openShared(fixture.socket, { o2b_door: undefined, ...first });
      expect(client.reply["o2b_refused"]).toBe("door");
      expect(client.reply["pid"]).toBeUndefined();
      // oxlint-disable-next-line no-await-in-loop
      await client.close();
    }
    expect(fixture.handle.status().refusals.map((r) => r.reason)).toEqual(["door", "door"]);
  });

  test("the address moves aside at a hand-over and goes with a drain", async () => {
    const fixture = await startFixture();
    const client = await connectAs(fixture, { argv: ["--scope", "writer"] });
    await fixture.handle.handOver();
    expect(existsSync(fixture.socket)).toBe(false);
    const aside = fixture.handle.status().socket;
    expect(serverAddress(aside)).not.toBeNull();
    expect((await client.request("tools/list"))["result"]).toBeDefined();
    await fixture.handle.drain();
    expect(existsSync(aside)).toBe(false);
  });

  test("one that another program has open for a moment is still this process's own", async () => {
    const fixture = await startFixture();
    const client = await connectAs(fixture, { argv: ["--scope", "writer"] });
    await heldByAnother(fixture.socket, 100);
    await fixture.handle.handOver();
    const aside = fixture.handle.status().socket;
    expect(aside).not.toBe(fixture.socket);
    expect(serverAddress(aside)).not.toBeNull();
    expect(existsSync(fixture.socket)).toBe(false);
    await client.close();
  });
});

describe("shared server: paths in this platform's own form", () => {
  test("the folder beside a socket is the one it sits in, whatever the separator", () => {
    const dir = join(mkTemp("o2b-shared-paths-"), "run");
    const paths = pathsBeside(join(dir, "s-0123456789abcdef.sock"));
    expect(paths.dir).toBe(dir);
    expect(paths.lock).toBe(join(dir, "s-0123456789abcdef.lock"));
    expect(paths.log).toBe(join(dir, "s-0123456789abcdef.log"));
  });
});
