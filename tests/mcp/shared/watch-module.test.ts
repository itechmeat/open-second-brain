/**
 * The pulse watch as a module of the shared MCP process
 * (`src/core/serving/shared/watch-module.ts`, `src/core/serving/shared/server.ts`): one watch
 * per store whichever way it was started, the module held by the watch
 * service's start keeps the process from its idle exit while an auto one
 * does not, and a hand-over moves the module to the newer process with one
 * delivery per change: a change seen before the hand-over is not seen again
 * after it, and one made while neither runs is seen once by the newer.
 *
 * Every service runs in this process on a fake clock over a store the test
 * owns; every server listens in a folder the test owns and is stopped here.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import type { PulseCaller } from "../../../src/core/pulse/handler.ts";
import { startPulseWatch, type PulseWatchService } from "../../../src/core/pages/pulse/watch.ts";
import { runningPulseWatch } from "../../../src/core/pages/pulse/watch-state.ts";
import { pulseWatchUnitPlace } from "../../../src/core/pages/pulse/watch-unit.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import type { MCPServer } from "../../../src/mcp/server.ts";
import {
  startSharedServer,
  type SharedServerHandle,
} from "../../../src/core/serving/shared/server.ts";
import {
  pulseWatchModule,
  WatchModuleConfigError,
} from "../../../src/core/serving/shared/watch-module.ts";
import {
  helloFor,
  openShared,
  type SharedTestClient,
  TEST_SURROUNDINGS,
} from "../../helpers/shared-client.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { deliver, machines, raiseOn, type Machine } from "../../core/pulse/fixtures/machines.ts";
import { repoProject } from "../../core/pulse/fixtures/project.ts";
import {
  enterMachine,
  TestClock,
  until,
  watchedMachine,
  type Watched,
} from "../../core/pulse/fixtures/watch.ts";
import { MCP_ASSEMBLY } from "../../../src/mcp/server.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const servers: SharedServerHandle[] = [];
const clients: SharedTestClient[] = [];
const leave: Array<() => void> = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  // oxlint-disable-next-line no-await-in-loop -- each server in turn
  for (const s of servers.splice(0)) await s.drain();
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "watch-module-session",
  authority: "agent",
};

function writerMachine(): Watched {
  const w = watchedMachine(stores, mkTemp, "dev-a", { writer: true, keys: { pulse_web: "off" } });
  leave.push(enterMachine(w));
  return w;
}

/**
 * This process's environment as a person's session has it: the machine
 * switch the suite sets off for every test lifted, and no automated run.
 */
function autoAllowed(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env["OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO"];
  delete env["CI"];
  return env;
}

/** The lines of the service's log that report a change it wrote. */
const changeLines = (w: Watched): string[] => w.log().filter((l) => / change: record /.test(l));

function socketDir(): string {
  const dir = join(mkTemp("o2b-watch-module-"), "run");
  mkdirSync(dir);
  chmodSync(dir, 0o700);
  return dir;
}

/** A server that answers every request with its method (the module is what is tested). */
function echoServer(): MCPServer {
  return {
    vault: null,
    reach: "local",
    classifiesWrite: () => false,
    async handleRequest(request: Record<string, unknown>) {
      return { jsonrpc: "2.0", id: request["id"], result: { method: request["method"] } };
    },
  } as unknown as MCPServer;
}

async function startServer(
  w: Watched,
  socket: string,
  options: {
    mode: "held" | "auto";
    clock: TestClock;
    idleExitMs?: number;
    released?: { count: number };
    log?: string[];
  },
): Promise<SharedServerHandle> {
  const log = options.log ?? [];
  const watch = pulseWatchModule({
    mode: options.mode,
    configPath: w.config,
    env: autoAllowed(),
    log: (line) => log.push(line),
    clock: options.clock,
  });
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: socket,
    configPath: w.config,
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: options.idleExitMs ?? 60_000,
    log: (line) => log.push(line),
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
    makeServer: () => echoServer(),
    watch,
    held: options.mode === "held",
    releaseLock: () => {
      if (options.released !== undefined) options.released.count += 1;
    },
  });
  servers.push(handle);
  return handle;
}

async function connect(socket: string, config: string): Promise<SharedTestClient> {
  const client = await openShared(
    socket,
    helloFor({
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      argv: ["--config", config],
      cwd: mkTemp("o2b-watch-module-cwd-"),
      env: { ...process.env },
    }),
  );
  clients.push(client);
  return client;
}

describe("one watch per store, whichever way it started", () => {
  test("a module beside a service of its own: the module stays off and says why", async () => {
    const w = writerMachine();
    const own = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    if (own.kind !== "started") throw new Error("not started");
    services.push(own.service);
    const module = pulseWatchModule({
      mode: "held",
      configPath: w.config,
      env: process.env,
      log: () => {},
      clock: new TestClock(),
    });
    const state = await module.start();
    expect(state.state).toBe("off");
    expect(state.state === "off" ? state.reason : "").toContain("another watch service runs");
    expect(module.service()).toBeNull();
  });

  test("a service of its own beside a module: the start reports the module's service", async () => {
    const w = writerMachine();
    const module = pulseWatchModule({
      mode: "held",
      configPath: w.config,
      env: process.env,
      log: () => {},
      clock: new TestClock(),
    });
    expect((await module.start()).state).toBe("on");
    services.push(module.service()!);
    const own = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new TestClock(),
    });
    expect(own.kind).toBe("running");
  });

  test("an auto module stays off where the unit runs the service or the machine switch keeps it off", async () => {
    const w = writerMachine();
    const off = pulseWatchModule({
      mode: "auto",
      configPath: w.config,
      env: { ...process.env, OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO: "false" },
      log: () => {},
      clock: new TestClock(),
    });
    const offState = await off.start();
    expect(offState.state === "off" ? offState.reason : "").toContain("machine switch");
    // A unit of the installer on this machine (its file is what counts).
    // Linux only: the unit file lives under the suite's own config folder
    // there (macOS keeps it under the real home, which a test never writes).
    const place = process.platform === "linux" ? pulseWatchUnitPlace(processDirsEnv()) : null;
    if (place !== null && !existsSync(place.path)) {
      mkdirSync(join(place.path, ".."), { recursive: true });
      writeFileSync(place.path, "# a unit for this test\n");
      try {
        const unit = pulseWatchModule({
          mode: "auto",
          configPath: w.config,
          env: autoAllowed(),
          log: () => {},
          clock: new TestClock(),
        });
        const unitState = await unit.start();
        expect(unitState.state === "off" ? unitState.reason : "").toContain("unit");
      } finally {
        const { rmSync } = await import("node:fs");
        rmSync(place.path, { force: true });
      }
    }
    expect(runningPulseWatch(w.store)).toBeNull();
  });

  test("an auto module of a process an automated run started stays off; a held one runs", async () => {
    const w = writerMachine();
    const moduleOf = (mode: "held" | "auto", ci: string) =>
      pulseWatchModule({
        mode,
        configPath: w.config,
        env: { ...autoAllowed(), CI: ci },
        log: () => {},
        clock: new TestClock(),
      });
    const state = await moduleOf("auto", "true").start();
    expect(state).toEqual({
      state: "off",
      mode: "auto",
      reason: "an automated run started this process",
    });
    expect(runningPulseWatch(w.store)).toBeNull();
    // `CI=false` names no automated run, and the watch command was asked for by name.
    for (const [mode, ci] of [
      ["auto", "false"],
      ["held", "true"],
    ] as const) {
      const module = moduleOf(mode, ci);
      // oxlint-disable-next-line no-await-in-loop -- one service at a time on the store
      expect([mode, (await module.start()).state]).toEqual([mode, "on"]);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await module.stop();
    }
  });

  test("a held module on a machine that is not on the brain store is a configuration error", async () => {
    const dir = mkTemp("o2b-watch-module-nostore-");
    const config = join(dir, "config.yaml");
    writeFileSync(config, "brain_store: off\n");
    const module = pulseWatchModule({
      mode: "held",
      configPath: config,
      env: { ...process.env, OPEN_SECOND_BRAIN_STORE_ROOT: join(dir, "no-store") },
      log: () => {},
    });
    await expect(module.start()).rejects.toBeInstanceOf(WatchModuleConfigError);
  });
});

describe("idle exit and the module", () => {
  test("a process held by the watch service's start does not exit for idleness", async () => {
    const w = writerMachine();
    const socket = join(socketDir(), "s.sock");
    const handle = await startServer(w, socket, {
      mode: "held",
      clock: new TestClock(),
      idleExitMs: 50,
    });
    expect(handle.status().held).toBe(true);
    expect(handle.status().watch?.state).toBe("on");
    await Bun.sleep(300);
    expect(existsSync(socket)).toBe(true);
    expect(runningPulseWatch(w.store)?.pid).toBe(process.pid);
  });

  test("an auto module does not hold the process: the idle exit stops the module and frees its claim", async () => {
    const w = writerMachine();
    const socket = join(socketDir(), "s.sock");
    const handle = await startServer(w, socket, {
      mode: "auto",
      clock: new TestClock(),
      idleExitMs: 100,
    });
    expect(handle.status().watch?.state).toBe("on");
    expect(await handle.done).toBe("idle");
    expect(existsSync(socket)).toBe(false);
    expect(runningPulseWatch(w.store)).toBeNull();
  });
});

describe("hand-over to a newer process", () => {
  test("the old process stops accepting and its module, serves its session to the end; the new one's module delivers each change once", async () => {
    // Every store first: making one points the process at it.
    const b: Machine = machines(stores, "dev-b")[0]!;
    const w = writerMachine();
    const dir = socketDir();
    const oldSocket = join(dir, "old.sock");
    const newSocket = join(dir, "new.sock");
    const released = { count: 0 };
    const oldClock = new TestClock();
    const old = await startServer(w, oldSocket, { mode: "held", clock: oldClock, released });
    const session = await connect(oldSocket, w.config);
    expect(await until(() => oldClock.sleeps.length >= 2)).toBe(true);

    // A change that arrives by sync while the old module runs (only a watch
    // delivers those): delivered once, by it.
    raiseOn(b, caller, "Before the hand-over");
    deliver(b, w.machine);
    const seen = await until(() => changeLines(w).length === 1, 10_000);
    if (!seen) throw new Error(`no change line: ${w.log().join("\n")}`);

    const answer = await openShared(oldSocket, { o2b_control: "handover" });
    clients.push(answer);
    expect(answer.reply["o2b_handover"]).toBe(true);
    expect(answer.reply["watch"]).toBe("stopped");
    expect(answer.reply["connections"]).toBe(1);
    expect(released.count).toBe(1);
    expect(old.status().handed_over).toBe(true);
    expect(old.status().watch?.state).toBe("off");
    expect(runningPulseWatch(w.store)).toBeNull();
    // It accepts no new session, and its socket is gone.
    expect(existsSync(oldSocket)).toBe(false);
    // Its session is still served.
    expect((await session.request("still/here"))["result"]).toEqual({ method: "still/here" });

    // A change while no module runs: the newer one sees it once.
    raiseOn(b, caller, "Between the two");
    deliver(b, w.machine);
    const newClock = new TestClock();
    const fresh = await startServer(w, newSocket, { mode: "held", clock: newClock });
    expect(fresh.status().watch?.state).toBe("on");
    expect(await until(() => changeLines(w).length === 2, 10_000)).toBe(true);
    expect(await until(() => (w.page() ?? "").includes("Between the two"), 10_000)).toBe(true);
    // The newer module's checks go on and see nothing new.
    const from = newClock.sleeps.length;
    expect(await until(() => newClock.sleeps.length >= from + 3, 10_000)).toBe(true);
    expect(changeLines(w)).toHaveLength(2);

    // The old process ends when its last session does.
    await session.close();
    expect(await old.done).toBe("handed-over");
    servers.splice(servers.indexOf(old), 1);
  }, 30_000);
});
