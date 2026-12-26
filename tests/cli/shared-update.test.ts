/**
 * The shared MCP process across `o2b update` and `o2b uninstall
 * --apply-local` (`src/cli/shared-update.ts`): an older version's process
 * of this install hands over (stops accepting, removes its socket, keeps
 * its session to the end), the watch service starts again when it ran
 * there, a current or another install's process is left alone, files no
 * process holds are removed, and the uninstall drains every process of
 * this install and leaves no socket, lock or log behind.
 *
 * The processes run in this test process on sockets in a folder the test
 * owns; each is stopped here.
 */

import { pathsBeside } from "../../src/core/serving/index.ts";
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { control, SHARED_CODE_ROOT } from "../../src/cli/mcp-shared.ts";
import { privateFolder } from "../../src/core/serving/index.ts";

const SHARED_OPS = { control, privateFolder, SHARED_CODE_ROOT };
import { sharedUpdateStep } from "../../src/cli/shared-update.ts";
import { SERVER_VERSION } from "../../src/mcp/protocol.ts";
import type { MCPServer } from "../../src/mcp/server.ts";
import { takeSharedLock, type SharedLock } from "../../src/core/serving/shared/lock.ts";
import {
  startSharedServer,
  type SharedServerHandle,
} from "../../src/core/serving/shared/server.ts";
import type {
  SharedWatchModule,
  WatchModuleState,
} from "../../src/core/serving/shared/watch-module.ts";
import {
  helloFor,
  openShared,
  type SharedTestClient,
  TEST_SURROUNDINGS,
} from "../helpers/shared-client.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";

const mkTemp = tempDirs();
const servers: SharedServerHandle[] = [];
const clients: SharedTestClient[] = [];
const locks: SharedLock[] = [];
const posix = process.platform !== "win32";

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  // oxlint-disable-next-line no-await-in-loop -- each in turn
  for (const s of servers.splice(0)) await s.drain();
  for (const l of locks.splice(0)) l.release();
  for (const folder of long.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** The root of the short temporary folders; the runtime folder's length decides a hand-over socket. */
const SHORT_TEMP_ROOT = "/tmp/o2b-";

/** Folders a test made outside the temporary folder of the run. */
const long: string[] = [];

/** A short folder under `SHORT_TEMP_ROOT`, removed after the test. */
function shortTempDir(suffix: string): string {
  const dir = realpathSync(mkdtempSync(`${SHORT_TEMP_ROOT}${suffix}`));
  long.push(dir);
  return dir;
}

function runtimeDir(): string {
  const run = join(shortTempDir("shared-update-"), "run");
  const dir = join(run, "open-second-brain");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  return run;
}

/** A stand-in for the watch module that only reports a state. */
function fakeWatch(on: boolean): SharedWatchModule & { stops: number } {
  let state: WatchModuleState = on
    ? { state: "on", mode: "held", address: null, since: new Date().toISOString() }
    : { state: "off", mode: "auto", reason: "test" };
  const module = {
    mode: on ? ("held" as const) : ("auto" as const),
    stops: 0,
    start: async () => state,
    stop: async () => {
      if (state.state === "on") module.stops += 1;
      state = { state: "off", mode: module.mode, reason: "stopped" };
    },
    state: () => state,
  };
  return module;
}

function echoServer(hangs: Array<() => void> = []): MCPServer {
  return {
    vault: null,
    reach: "local",
    classifiesWrite: (request: Record<string, unknown>) =>
      String(request["method"]).startsWith("write"),
    async handleRequest(request: Record<string, unknown>) {
      if (request["method"] === "write/hangs") {
        await new Promise<void>((end) => hangs.push(end));
      }
      return { jsonrpc: "2.0", id: request["id"], result: { method: request["method"] } };
    },
  } as unknown as MCPServer;
}

/** A shared process of `version` on a keyed socket under `run`, holding its lock like the real one. */
async function startAt(
  run: string,
  key: string,
  version: string,
  options: {
    watch?: SharedWatchModule;
    root?: string;
    config?: string;
    /** Collects what ends each call whose method names a hang. */
    hangs?: Array<() => void>;
    setTimer?: (fn: () => void, ms: number) => { cancel(): void };
  } = {},
): Promise<{ handle: SharedServerHandle; socket: string }> {
  const socket = join(run, "open-second-brain", `s-${key}.sock`);
  const lock = mustLock(await takeSharedLock(pathsBeside(socket).lock));
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath: options.config ?? process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
    root: options.root ?? SHARED_CODE_ROOT,
    version,
    idleExitMs: 60_000,
    log: () => {},
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
    makeServer: () => echoServer(options.hangs),
    ...(options.setTimer !== undefined ? { setTimer: options.setTimer } : {}),
    releaseLock: () => lock.release(),
    ...(options.watch !== undefined ? { watch: options.watch, held: true } : {}),
  });
  servers.push(handle);
  return { handle, socket };
}

/** The lock, which the test expects to get; let go after the test. */
function mustLock(answer: Awaited<ReturnType<typeof takeSharedLock>>): SharedLock {
  if (answer.kind !== "taken") throw new Error(`lock ${answer.kind}`);
  locks.push(answer);
  return answer;
}

/** What a key's socket adds to the runtime folder. */
const KEY_SOCKET = "/open-second-brain/s-9999999999999999.sock";

const config = (): string => process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "";

describe.skipIf(!posix)("o2b update and the shared MCP process", () => {
  test("an older version's process hands over, keeps its session, and the watch starts again", async () => {
    const run = runtimeDir();
    const watch = fakeWatch(true);
    const old = await startAt(run, "1111111111111111", "0.0.1", { watch });
    const session = await openShared(
      old.socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: "0.0.1",
        cwd: mkTemp("o2b-shared-update-cwd-"),
        env: { ...process.env },
      }),
    );
    clients.push(session);
    const current = await startAt(run, "2222222222222222", SERVER_VERSION);
    let started = 0;
    const report = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        startWatch: async () => {
          started += 1;
          return 4242;
        },
      },
      SHARED_OPS,
    );
    const byKey = (key: string) => report.processes.find((p) => p.socket.includes(key));
    expect(byKey("1111111111111111")?.action).toBe("handed-over");
    expect(byKey("1111111111111111")?.connections).toBe(1);
    expect(byKey("1111111111111111")?.watch).toBe("stopped");
    expect(byKey("2222222222222222")?.action).toBe("current");
    expect(watch.stops).toBe(1);
    expect(started).toBe(1);
    expect(report.watch_started).toBe(4242);
    expect(report.detail).toContain("handed over");
    // The old process takes no new session, and serves the one it has.
    expect(existsSync(old.socket)).toBe(false);
    expect(old.handle.status().handed_over).toBe(true);
    expect((await session.request("still/here"))["result"]).toEqual({ method: "still/here" });
    await session.close();
    expect(await old.handle.done).toBe("handed-over");
    servers.splice(servers.indexOf(old.handle), 1);
    // The current one is untouched.
    expect(current.handle.status().handed_over).toBe(false);
  });

  test("an older version's process that let its sessions go and kept the watch gives it up", async () => {
    const run = runtimeDir();
    const watch = fakeWatch(true);
    const calls: Array<() => void> = [];
    const clock: Array<() => void> = [];
    const old = await startAt(run, "1111111111111111", "0.0.1", {
      watch,
      hangs: calls,
      setTimer: (fn) => {
        clock.push(fn);
        return { cancel: () => void clock.splice(clock.indexOf(fn), 1) };
      },
    });
    const joined = async (): Promise<SharedTestClient> => {
      const client = await openShared(
        old.socket,
        helloFor({
          root: SHARED_CODE_ROOT,
          version: "0.0.1",
          cwd: mkTemp("o2b-shared-update-cwd-"),
          env: { ...process.env },
        }),
      );
      clients.push(client);
      return client;
    };
    // A write hangs, another one waited its minute: the process hands over by itself.
    const [a, b] = [await joined(), await joined()];
    const hung = a.request("write/hangs");
    // oxlint-disable-next-line no-await-in-loop -- until the write runs
    while (calls.length === 0) await Bun.sleep(2);
    const before = clock.length;
    const waited = b.request("write/waits");
    // oxlint-disable-next-line no-await-in-loop -- until the write waits
    while (clock.length === before) await Bun.sleep(2);
    clock.at(-1)?.();
    expect((await waited)["error"]).toBeDefined();
    expect(old.handle.status().watch?.state).toBe("on");

    let started = 0;
    const step = (dryRun: boolean, running = SERVER_VERSION) =>
      sharedUpdateStep(
        {
          configPath: config(),
          env: { XDG_RUNTIME_DIR: run },
          running,
          dryRun,
          startWatch: async () => {
            started += 1;
            return 4242;
          },
        },
        SHARED_OPS,
      );
    const outcomes = (report: Awaited<ReturnType<typeof step>>) =>
      report.processes.map((p) => [p.action, p.watch, p.connections]);
    // Not one of this very version, and nothing in a dry run.
    expect(outcomes(await step(false, "0.0.1"))).toEqual([]);
    expect(outcomes(await step(true))).toEqual([["would-hand-over", "stopped", 1]]);
    expect([watch.stops, started]).toEqual([0, 0]);

    const report = await step(false);
    expect(outcomes(report)).toEqual([["handed-over", "stopped", 1]]);
    expect(report.watch_started).toBe(4242);
    expect([watch.stops, started]).toEqual([1, 1]);
    // The hung call's session is kept.
    calls[0]?.();
    expect((await hung)["result"]).toEqual({ method: "write/hangs" });
    // A second run finds nothing left to ask of it.
    expect(await old.handle.done).toBe("handed-over");
    servers.splice(servers.indexOf(old.handle), 1);
    expect(outcomes(await step(false))).toEqual([]);
  });

  test("a dry run hands nothing over; another install's process is left alone", async () => {
    const run = runtimeDir();
    const old = await startAt(run, "3333333333333333", "0.0.1");
    const other = await startAt(run, "4444444444444444", "0.0.1", { root: "/another/install" });
    const report = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: true,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(report.processes.map((p) => p.action).toSorted()).toEqual([
      "other-install",
      "would-hand-over",
    ]);
    expect(old.handle.status().handed_over).toBe(false);
    expect(other.handle.status().handed_over).toBe(false);
  });

  test("files of a key no process holds are removed; a held one's are kept", async () => {
    const run = runtimeDir();
    const dir = join(run, "open-second-brain");
    for (const ext of ["sock", "lock", "start", "log"]) {
      writeFileSync(join(dir, `s-5555555555555555.${ext}`), "");
    }
    // What a process of Windows left that ended before its address was in place.
    writeFileSync(join(dir, "s-5555555555555555.sock.77.tmp"), "");
    writeFileSync(join(dir, "s-7777777777777777.sock.78.tmp"), "");
    const live = await startAt(run, "6666666666666666", SERVER_VERSION);
    const starting = mustLock(await takeSharedLock(join(dir, "s-8888888888888888.lock")));
    writeFileSync(join(dir, "s-8888888888888888.sock.79.tmp"), "");
    const report = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(report.removed.length).toBe(6);
    expect(readdirSync(dir).filter((n) => /^s-(?:5555|7777)/.test(n))).toEqual([]);
    expect(existsSync(join(dir, "s-8888888888888888.sock.79.tmp"))).toBe(true);
    starting.release();
    expect(existsSync(live.socket)).toBe(true);
    expect(existsSync(pathsBeside(live.socket).lock)).toBe(true);
  });

  test("a process that handed over keeps its files while it serves, a dead one's socket goes, and uninstall drains it", async () => {
    const run = runtimeDir();
    const dir = join(run, "open-second-brain");
    const old = await startAt(run, "9999999999999999", "0.0.1");
    writeFileSync(join(dir, "s-9999999999999999.log"), "a log\n");
    const session = await openShared(
      old.socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: "0.0.1",
        cwd: mkTemp("o2b-shared-update-cwd-"),
        env: { ...process.env },
      }),
    );
    clients.push(session);
    await old.handle.handOver();
    locks.splice(0);
    // A handed-over socket nothing answers on: its process is gone.
    writeFileSync(join(dir, "s-aaaaaaaaaaaaaaaa.h1.sock"), "");
    const update = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(update.removed).toEqual([join(dir, "s-aaaaaaaaaaaaaaaa.h1.sock")]);
    expect(existsSync(join(dir, "s-9999999999999999.lock"))).toBe(true);
    expect(existsSync(join(dir, "s-9999999999999999.log"))).toBe(true);
    expect((await session.request("still/here"))["result"]).toEqual({ method: "still/here" });
    const uninstall = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        uninstall: true,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(uninstall.processes.map((p) => p.action)).toEqual(["drained"]);
    expect(await old.handle.done).toBe("drained");
    servers.splice(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a process that handed over where its own socket name is too long to bind keeps its files", async () => {
    // A short folder of its own: a temporary folder may be too long for this alone (macOS).
    const base = shortTempDir("");
    // The key's socket is bound; the longer name of a hand-over is not.
    const run = join(base, "r".repeat(100 - base.length - 1 - KEY_SOCKET.length));
    const dir = join(run, "open-second-brain");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o700);
    const old = await startAt(run, "9999999999999999", "0.0.1");
    expect(old.socket.length).toBe(100);
    const files = ["lock", "log"].map((ext) => join(dir, `s-9999999999999999.${ext}`));
    writeFileSync(files[1]!, "a log\n");
    const session = await openShared(
      old.socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: "0.0.1",
        cwd: mkTemp("o2b-shared-update-cwd-"),
        env: { ...process.env },
      }),
    );
    clients.push(session);
    await old.handle.handOver();
    locks.splice(0);
    const update = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect((await session.request("still/here"))["result"]).toEqual({ method: "still/here" });
    expect(update.removed).toEqual([]);
    expect(files.map((file) => existsSync(file))).toEqual([true, true]);
    expect(update.detail).toContain("too long");
  });

  test("a process id is taken as long as its system gives one, no longer", async () => {
    // The usual temporary folder of macOS for a user id of four digits: a
    // hand-over with a process id of five digits can be bound, one of seven not.
    const base = shortTempDir("");
    const rest = 102 - base.length - 1 - KEY_SOCKET.length - ".h12345".length;
    const run = join(base, "r".repeat(rest));
    const dir = join(run, "open-second-brain");
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o700);
    const lock = join(dir, "s-9999999999999999.lock");
    for (const [platform, kept] of [
      ["linux", true],
      ["darwin", false],
    ] as const) {
      writeFileSync(lock, "");
      // oxlint-disable-next-line no-await-in-loop -- one system after the other
      await sharedUpdateStep(
        {
          configPath: config(),
          env: { XDG_RUNTIME_DIR: run },
          running: SERVER_VERSION,
          dryRun: false,
          startWatch: async () => null,
          platform,
        },
        SHARED_OPS,
      );
      expect([platform, existsSync(lock)]).toEqual([platform, kept]);
    }
  });

  test("a start lock a forwarder holds keeps its key's files while its process starts", async () => {
    const run = runtimeDir();
    const dir = join(run, "open-second-brain");
    writeFileSync(join(dir, "s-bbbbbbbbbbbbbbbb.log"), "");
    const start = await takeSharedLock(join(dir, "s-bbbbbbbbbbbbbbbb.start"));
    if (start.kind !== "taken") throw new Error(`lock ${start.kind}`);
    locks.push(start);
    const report = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(report.removed).toEqual([]);
    expect(existsSync(join(dir, "s-bbbbbbbbbbbbbbbb.start"))).toBe(true);
    expect(existsSync(join(dir, "s-bbbbbbbbbbbbbbbb.log"))).toBe(true);
  });

  test("uninstall waits for none of another install's processes and leaves its files alone", async () => {
    const run = runtimeDir();
    const dir = join(run, "open-second-brain");
    const other = await startAt(run, "cccccccccccccccc", "0.0.1", { root: "/another/install" });
    writeFileSync(join(dir, "s-cccccccccccccccc.log"), "theirs\n");
    const ours = await startAt(run, "dddddddddddddddd", SERVER_VERSION);
    void ours.handle.done.then(() => locks.pop()?.release());
    const began = Date.now();
    const report = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        uninstall: true,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(Date.now() - began).toBeLessThan(2000);
    expect(report.processes.map((p) => p.action).toSorted()).toEqual(["drained", "other-install"]);
    expect(await ours.handle.done).toBe("drained");
    servers.splice(servers.indexOf(ours.handle), 1);
    expect(
      readdirSync(dir)
        .filter((n) => n.startsWith("s-cccc"))
        .toSorted(),
    ).toEqual(["s-cccccccccccccccc.lock", "s-cccccccccccccccc.log", "s-cccccccccccccccc.sock"]);
    expect(other.handle.status().draining).toBe(false);
  });

  test("uninstall drains every process of this install and leaves no socket, lock or log", async () => {
    const run = runtimeDir();
    const dir = join(run, "open-second-brain");
    const watch = fakeWatch(true);
    const a = await startAt(run, "7777777777777777", SERVER_VERSION, { watch });
    const b = await startAt(run, "8888888888888888", "0.0.1");
    writeFileSync(join(dir, "s-7777777777777777.log"), "a log\n");
    // The drained servers release their locks when their command ends; here
    // the test holds them, so release them as the drain completes.
    void a.handle.done.then(() => locks.shift()?.release());
    void b.handle.done.then(() => locks.shift()?.release());
    const report = await sharedUpdateStep(
      {
        configPath: config(),
        env: { XDG_RUNTIME_DIR: run },
        running: SERVER_VERSION,
        dryRun: false,
        uninstall: true,
        startWatch: async () => null,
      },
      SHARED_OPS,
    );
    expect(report.processes.map((p) => p.action)).toEqual(["drained", "drained"]);
    expect(await a.handle.done).toBe("drained");
    expect(await b.handle.done).toBe("drained");
    servers.splice(0);
    expect(watch.stops).toBe(1);
    expect(readdirSync(dir)).toEqual([]);
  });
});
