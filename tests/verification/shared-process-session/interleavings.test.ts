/**
 * What a session keeps while its process stops, hands over or lets its
 * sessions go (`verification/shared-process-session/`): the real server over
 * real sockets, with calls the test holds and lets go and a clock it moves,
 * so every order here is chosen and none is a matter of speed.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../../src/cli/dispatch.ts";
import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import { loadSharedListener } from "../../../src/core/serving/index.ts";
import { MCP_ASSEMBLY, type MCPServer } from "../../../src/mcp/server.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import {
  helloFor,
  openShared,
  openSilent,
  type SharedTestClient,
  TEST_SURROUNDINGS,
} from "../../helpers/shared-client.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const { startSharedServer } = await loadSharedListener();
type SharedServerHandle = Awaited<ReturnType<typeof startSharedServer>>;

const mkTemp = tempDirs();
/** How long a call waits for its turn. */
const TURN_WAIT_MS = 60_000;
const IDLE_MS = 600_000;

/** A clock whose timers run only when the test says so. */
class HeldClock {
  readonly #timers = new Set<{ readonly fn: () => void; at: number }>();
  #now = 0;

  /** Timers that wait: one for each waiting call, one for an idle process, one after work. */
  get armed(): number {
    return this.#timers.size;
  }

  readonly setTimer = (fn: () => void, ms: number): { cancel(): void } => {
    const timer = { fn, at: this.#now + ms };
    this.#timers.add(timer);
    return { cancel: () => this.#timers.delete(timer) };
  };

  pass(ms: number): void {
    this.#now += ms;
    for (const timer of [...this.#timers].filter((t) => t.at <= this.#now)) {
      if (this.#timers.delete(timer)) timer.fn();
    }
  }
}

/** Calls that run until the test lets them go, and what each did. */
class Work {
  readonly ran: string[] = [];
  readonly #held = new Map<string, () => void>();

  async carryOut(name: string, hold: boolean): Promise<void> {
    this.ran.push(name);
    if (hold) await new Promise<void>((done) => this.#held.set(name, done));
  }

  end(name: string): void {
    const done = this.#held.get(name);
    if (done === undefined) throw new Error(`${name} does not run`);
    this.#held.delete(name);
    done();
  }

  endAll(): void {
    for (const name of Array.from(this.#held.keys())) this.end(name);
  }
}

interface Process {
  readonly socket: string;
  readonly handle: SharedServerHandle;
  readonly clock: HeldClock;
  readonly work: Work;
  readonly events: string[];
  readonly log: string[];
  ended: string | null;
}

/** How a process runs the watch module, where a test gives it one. */
interface Watching {
  readonly mode: "held" | "auto";
  readonly standIn?: boolean;
  /** What its stop waits for; a rejection is a stop that fails. */
  readonly stopping?: () => Promise<void>;
}

const processes: Process[] = [];
const clients: SharedTestClient[] = [];
afterEach(async () => {
  for (const p of processes) p.work.endAll();
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await Promise.all(processes.splice(0).map((p) => p.handle.drain()));
});

function heldServer(work: Work): MCPServer {
  return {
    vault: null,
    reach: "local",
    classifiesWrite: (request: Record<string, unknown>) =>
      String(request["method"]).startsWith("write"),
    async handleRequest(request: Record<string, unknown>) {
      const params = request["params"] as { name: string; hold?: boolean };
      await work.carryOut(params.name, params.hold === true);
      return { jsonrpc: "2.0", id: request["id"], result: { ok: params.name } };
    },
  } as unknown as MCPServer;
}

/**
 * A watch module that only says whether it runs, and when it stopped. As the
 * real one it stops once: a second stop finds nothing to wait for.
 */
function watchModule({ mode, stopping }: Watching, events: string[]) {
  let on = false;
  const state = () =>
    on
      ? ({ state: "on", mode, address: null, since: "" } as const)
      : ({ state: "off", mode, reason: "" } as const);
  return {
    mode,
    start: async () => {
      on = true;
      return state();
    },
    stop: async () => {
      if (!on) return;
      on = false;
      await stopping?.();
      events.push("watch stopped");
    },
    state,
  };
}

async function startProcess(socket?: string, watching?: Watching): Promise<Process> {
  const dir = socket === undefined ? join(mkTemp("o2b-session-"), "run") : join(socket, "..");
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o700);
  const at = socket ?? join(dir, "s.sock");
  const clock = new HeldClock();
  const work = new Work();
  const events: string[] = [];
  const log: string[] = [];
  const handle = await startSharedServer({
    assembly: MCP_ASSEMBLY,
    socketPath: at,
    configPath: process.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    idleExitMs: IDLE_MS,
    log: (line) => log.push(line),
    ownEnv: { ...process.env },
    surroundings: TEST_SURROUNDINGS,
    resolveLaunch: resolveMcpLaunch,
    makeServer: () => heldServer(work),
    setTimer: clock.setTimer,
    readConcurrency: 1,
    collect: () => {},
    releaseLock: () => events.push("lock"),
    ...(watching === undefined
      ? {}
      : {
          watch: watchModule(watching, events),
          held: watching.mode === "held",
          standIn: watching.standIn === true,
        }),
  });
  const started: Process = { socket: at, handle, clock, work, events, log, ended: null };
  void handle.done.then((how) => {
    started.ended = how;
    events.push(`ended ${how}`);
  });
  processes.push(started);
  return started;
}

async function joined(p: Process): Promise<SharedTestClient> {
  const client = await openShared(
    p.socket,
    helloFor({
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      cwd: mkTemp("o2b-session-cwd-"),
      env: { ...process.env },
    }),
  );
  if (client.reply["o2b_welcome"] === 1) clients.push(client);
  return client;
}

async function until(met: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!met()) {
    if (Date.now() > end) throw new Error(`never: ${met.toString()}`);
    // oxlint-disable-next-line no-await-in-loop -- a poll of what the server did
    await Bun.sleep(2);
  }
}

const open = (p: Process): number => p.handle.status().connections.length;
const messageOf = (frame: Record<string, unknown>): string =>
  String((frame["error"] as { message?: string } | undefined)?.message ?? "");

/** A process whose only call hangs, after the minute another one waited behind it. */
async function letGo(watching: Watching): Promise<{ p: Process; stuck: Promise<unknown> }> {
  const p = await startProcess(undefined, watching);
  const [a, b] = [await joined(p), await joined(p)];
  const stuck = a.request("write", { name: "stuck", hold: true });
  await until(() => p.work.ran.includes("stuck"));
  const waits = b.request("write", { name: "waits" });
  await until(() => p.clock.armed === 1);
  p.clock.pass(TURN_WAIT_MS);
  expect(messageOf(await waits)).toContain("was not carried out");
  await until(() => open(p) === 1 && p.events.includes("lock"));
  return { p, stuck };
}

describe("a call that waits behind a stuck one of another session", () => {
  for (const kind of ["write", "read"] as const) {
    test(`a ${kind}: after a minute it is told that it was not carried out, and it never is`, async () => {
      const p = await startProcess();
      const [a, b, idle] = [await joined(p), await joined(p), await joined(p)];
      const stuck = a.request(kind, { name: "stuck", hold: true });
      await until(() => p.work.ran.includes("stuck"));
      const waiting = b.request(kind, { name: "waits" });
      await until(() => p.clock.armed === 1);

      p.clock.pass(TURN_WAIT_MS - 1);
      await Bun.sleep(20);
      expect(p.events).toEqual([]);
      expect(open(p)).toBe(3);

      p.clock.pass(1);
      expect(messageOf(await waiting)).toContain("was not carried out");
      // Both sessions without a running call are let go; the address and the
      // lock are free for the next process, which serves them.
      await until(() => open(p) === 1);
      expect(p.events).toEqual(["lock"]);
      expect(existsSync(p.socket)).toBe(false);
      const next = await startProcess(p.socket);
      const again = await joined(next);
      expect((await again.request(kind, { name: "again" }))["result"]).toEqual({ ok: "again" });

      // The stuck call ends: it is answered, its session is let go as well,
      // and the process ends. The other call never ran.
      p.work.end("stuck");
      expect((await stuck)["result"]).toEqual({ ok: "stuck" });
      await until(() => p.ended !== null);
      expect(p.ended).toBe("handed-over");
      expect(p.work.ran).toEqual(["stuck"]);
      expect(next.work.ran).toEqual(["again"]);
      void idle;
      // The end of the first process leaves the address of the second alone.
      expect((await joined(next)).reply["o2b_welcome"]).toBe(1);
    });
  }

  test("a session kept for its running call: a write it sends later is told so within its own minute", async () => {
    const p = await startProcess();
    const [a, b, c] = [await joined(p), await joined(p), await joined(p)];
    const stuck = a.request("write", { name: "stuck", hold: true });
    await until(() => p.work.ran.includes("stuck"));
    const reads = b.request("read", { name: "reads", hold: true });
    await until(() => p.work.ran.includes("reads"));
    const waits = c.request("write", { name: "waits" });
    await until(() => p.clock.armed === 1);
    p.clock.pass(TURN_WAIT_MS);
    expect(messageOf(await waits)).toContain("was not carried out");
    await until(() => open(p) === 2);

    // The write of the session that stayed waits behind the same stuck one.
    let told = "";
    void b.request("write", { name: "later" }).then((frame) => (told = messageOf(frame)));
    await until(() => p.clock.armed === 1);
    p.clock.pass(TURN_WAIT_MS - 1);
    await Bun.sleep(20);
    expect(told).toBe("");
    p.clock.pass(1);
    await until(() => told !== "");
    expect(told).toContain("was not carried out");
    // Its read still runs and is answered; then the session is let go as well.
    expect(open(p)).toBe(2);
    p.work.end("reads");
    expect((await reads)["result"]).toEqual({ ok: "reads" });
    await until(() => open(p) === 1);

    p.work.end("stuck");
    expect((await stuck)["result"]).toEqual({ ok: "stuck" });
    await until(() => p.ended !== null);
    expect(p.work.ran).toEqual(["stuck", "reads"]);
    expect(p.log.filter((line) => line.includes("handed over"))).toHaveLength(1);
    expect(p.log.filter((line) => line.includes("for its turn"))).toHaveLength(1);
    // Above the wait of `until`, so that a miss is reported by it.
  }, 15_000);

  test("the process of the watch service keeps the module until its last call ended", async () => {
    const { p, stuck } = await letGo({ mode: "held" });
    expect(p.events).toEqual(["lock"]);
    expect(p.handle.status().watch?.state).toBe("on");
    expect(p.handle.status().handed_over).toBe(true);
    const next = await startProcess(p.socket);
    expect((await joined(next)).reply["o2b_welcome"]).toBe(1);
    p.work.end("stuck");
    await stuck;
    await until(() => p.ended !== null);
    expect(p.events).toEqual(["lock", "watch stopped", "lock", "ended handed-over"]);
  });

  test("and it stops the module once it is asked to hand over at its own address", async () => {
    const { p, stuck } = await letGo({ mode: "held" });
    const asked = await openShared(p.handle.status().socket, { o2b_control: "handover" });
    clients.push(asked);
    expect(asked.reply["watch"]).toBe("stopped");
    expect(asked.reply["connections"]).toBe(1);
    expect(p.events).toEqual(["lock", "watch stopped", "lock"]);
    // Its session is served on.
    p.work.end("stuck");
    expect(await stuck).toHaveProperty("result", { ok: "stuck" });
    await until(() => p.ended === "handed-over");
  });

  for (const watching of [{ mode: "auto" }, { mode: "held", standIn: true }] as const) {
    const who = watching.mode === "auto" ? "a process a session started" : "a stand-in";
    test(`${who} stops its module before the lock goes: the next process may run it`, async () => {
      const { p } = await letGo(watching);
      expect(p.events).toEqual(["watch stopped", "lock"]);
    });
  }

  test("a turn that comes within the minute is a result, and nobody is let go", async () => {
    const p = await startProcess();
    const [a, b] = [await joined(p), await joined(p)];
    const first = a.request("write", { name: "long", hold: true });
    await until(() => p.work.ran.includes("long"));
    const second = b.request("write", { name: "waits" });
    await until(() => p.clock.armed === 1);
    p.clock.pass(TURN_WAIT_MS - 1);
    p.work.end("long");
    expect((await first)["result"]).toEqual({ ok: "long" });
    expect((await second)["result"]).toEqual({ ok: "waits" });
    p.clock.pass(TURN_WAIT_MS);
    await Bun.sleep(20);
    expect(open(p)).toBe(2);
    expect(p.events).toEqual([]);
  });

  test("a call that itself takes longer than a minute, with nobody behind it, is left alone", async () => {
    const p = await startProcess();
    const a = await joined(p);
    const long = a.request("write", { name: "long", hold: true });
    await until(() => p.work.ran.includes("long"));
    p.clock.pass(10 * TURN_WAIT_MS);
    await Bun.sleep(20);
    expect(open(p)).toBe(1);
    p.work.end("long");
    expect((await long)["result"]).toEqual({ ok: "long" });
  });
});

describe("a process that drains", () => {
  test("its address and lock are free while a call still runs, and the call is answered", async () => {
    const p = await startProcess();
    const a = await joined(p);
    await joined(p);
    const long = a.request("write", { name: "long", hold: true });
    await until(() => p.work.ran.includes("long"));
    const drained = p.handle.drain();
    await until(() => p.events.includes("lock"));
    // The session without a call is let go at once, the other one stays.
    await until(() => open(p) === 1);
    expect(existsSync(p.socket)).toBe(false);
    expect(p.ended).toBeNull();
    const next = await startProcess(p.socket);
    expect((await joined(next)).reply["o2b_welcome"]).toBe(1);
    p.work.end("long");
    expect((await long)["result"]).toEqual({ ok: "long" });
    await drained;
    expect(p.events).toEqual(["lock", "ended drained"]);
    // The end of the first process leaves the address of the second alone.
    expect(existsSync(p.socket)).toBe(true);
  });
});

describe("the lock and the watch module", () => {
  for (const next of ["a drain", "the end of its last session"]) {
    test(`${next} during a hand-over: the lock waits for the module that still stops`, async () => {
      let stopped = (): void => {};
      const p = await startProcess(undefined, {
        mode: "auto",
        stopping: () => new Promise((end) => (stopped = end)),
      });
      const a = await joined(p);
      const handedOver = p.handle.handOver();
      const ends = next === "a drain" ? p.handle.drain() : a.close();
      await until(() => open(p) === 0);
      await Bun.sleep(20);
      expect(p.events).toEqual([]);
      expect(p.ended).toBeNull();
      stopped();
      await Promise.all([handedOver, ends]);
      await until(() => p.ended !== null);
      expect(p.events.slice(0, 2)).toEqual(["watch stopped", "lock"]);
    });
  }

  const fails = {
    mode: "auto",
    stopping: () => Promise.reject(new Error("no clean end")),
  } as const;

  test("a module that fails to stop holds up neither the lock nor the end of a drain", async () => {
    const p = await startProcess(undefined, fails);
    await p.handle.drain();
    expect(p.events).toEqual(["lock", "ended drained"]);
    expect(p.log.filter((line) => line.includes("no clean end"))).toHaveLength(1);
  });

  test("nor a hand-over because of a stuck call, and the process ends after the call", async () => {
    const { p, stuck } = await letGo(fails);
    expect((await p.handle.handOver()).connections).toBeGreaterThan(0);
    p.work.end("stuck");
    await stuck;
    await until(() => p.ended === "handed-over");
    expect(p.log.filter((line) => line.includes("no clean end"))).toHaveLength(1);
  });
});

describe("idleness and hand-over", () => {
  test("the ten minutes run from the end of the last session, not while one is open", async () => {
    const p = await startProcess();
    const a = await joined(p);
    p.clock.pass(3 * IDLE_MS);
    await Bun.sleep(20);
    expect(p.ended).toBeNull();
    expect((await a.request("read", { name: "late" }))["result"]).toEqual({ ok: "late" });
    await a.close();
    // The idle period runs, and the collection after the call.
    await until(() => open(p) === 0 && p.clock.armed === 2);
    p.clock.pass(IDLE_MS - 1);
    await Bun.sleep(20);
    expect(p.ended).toBeNull();
    p.clock.pass(1);
    await until(() => p.ended === "idle");
    expect(p.events).toEqual(["lock", "ended idle"]);
    expect(existsSync(p.socket)).toBe(false);
  });

  test("a connection that has not sent its hello yet keeps an idle process up", async () => {
    const p = await startProcess();
    const { socket: raw } = await openSilent(p.socket);
    await until(() => p.clock.armed === 0);
    p.clock.pass(IDLE_MS);
    await Bun.sleep(20);
    expect(p.ended).toBeNull();
    raw.destroy();
  });

  test("a process that handed over serves its session until it ends, and then goes", async () => {
    const p = await startProcess();
    const a = await joined(p);
    await p.handle.handOver();
    expect(p.events).toEqual(["lock"]);
    expect((await a.request("write", { name: "after" }))["result"]).toEqual({ ok: "after" });
    expect(p.ended).toBeNull();
    await a.close();
    await until(() => p.ended === "handed-over");
  });
});
