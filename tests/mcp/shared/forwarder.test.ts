/**
 * The native forwarder (`native/forward/o2b-forward.c`) against real shared
 * processes, in folders the test owns: the socket path it derives equals
 * the TypeScript one, sessions join one shared process, ten simultaneous
 * starts leave exactly one, a folder it cannot use and a refused hello fall
 * back to a server of the session's own, a drained process is replaced and
 * the session's `initialize` replayed, and an idle process exits by itself.
 *
 * Every test compiles nothing itself: the binary is built once per file into
 * the file's temp folder (skipped where no C compiler or no Unix socket
 * exists). Every process a test starts is a forwarder it spawned or a shared
 * process found by the socket path in its own folder; each is ended by its
 * pid in `afterEach`, and nothing is left behind.
 */

import { sharedPaths } from "../../../src/core/serving/index.ts";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";

import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import { SHARED_HELLO_MAX_BYTES } from "../../../src/core/serving/shared/protocol.ts";
import { SHARED_SESSION_ONLY_ENV } from "../../../src/core/runtime/index.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { openShared } from "../../helpers/shared-client.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const compiler = process.platform === "win32" ? null : (Bun.which("cc") ?? Bun.which("gcc"));
const canRun = compiler !== null && process.platform !== "win32";
const BUN = process.execPath;
const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "t", version: "1" },
  },
};
const INITED = { jsonrpc: "2.0", method: "notifications/initialized" };

let forwarder = "";
beforeAll(() => {
  if (!canRun) return;
  const out = join(mkTemp("o2b-forward-bin-"), "o2b-forward");
  const built = Bun.spawnSync({
    cmd: [
      compiler as string,
      "-std=c11",
      "-O2",
      "-Wall",
      "-Wextra",
      "-Werror",
      join(SHARED_CODE_ROOT, "native", "forward", "o2b-forward.c"),
      "-o",
      out,
    ],
    stdout: "pipe",
    stderr: "pipe",
  });
  if (built.exitCode !== 0) throw new Error(`cc failed: ${built.stderr.toString()}`);
  forwarder = out;
});

/** Pids this file started (forwarders) or found under its own socket folders (shared processes). */
const started = new Set<number>();
/** The forwarders among them: ended first, so none starts a new process after the drain below. */
const forwarders = new Set<number>();
const runDirs: string[] = [];

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Shared processes whose command line names a socket under `dir` (Linux `/proc`). */
function sharedPidsUnder(dir: string): number[] {
  if (process.platform !== "linux") return [];
  const pids: number[] = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const cmdline = readFileSync(`/proc/${name}/cmdline`, "utf8");
      if (cmdline.includes(dir) && cmdline.includes("shared\0serve")) pids.push(Number(name));
    } catch {
      // gone
    }
  }
  return pids;
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    // oxlint-disable-next-line no-await-in-loop -- polling a process state
    await Bun.sleep(25);
  }
  return check();
}

afterEach(async () => {
  for (const pid of forwarders) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("o2b-forward")) {
        process.kill(pid, "SIGKILL");
      }
    } catch {
      // gone, or no /proc: the waits below end it
    }
  }
  forwarders.clear();
  for (const dir of runDirs.splice(0)) {
    const sockets = existsSync(join(dir, "open-second-brain"))
      ? readdirSync(join(dir, "open-second-brain")).filter((n) => n.endsWith(".sock"))
      : [];
    for (const name of sockets) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- one drain at a time
        const c = await openShared(
          join(dir, "open-second-brain", name),
          { o2b_control: "drain" },
          3000,
        );
        // oxlint-disable-next-line no-await-in-loop
        await c.close();
      } catch {
        // already gone
      }
    }
    for (const pid of sharedPidsUnder(dir)) started.add(pid);
  }
  for (const pid of started) {
    // oxlint-disable-next-line no-await-in-loop -- each pid in turn
    if (!(await waitFor(() => !alive(pid), 3000))) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // gone
      }
    }
    started.delete(pid);
  }
});

afterAll(() => {
  for (const pid of started) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone
    }
  }
});

interface Session {
  readonly pid: number;
  send(frame: object): void;
  /** Send one line as it is (it may not be JSON). */
  sendRaw(line: string): void;
  /** Every line the session read from the forwarder so far. */
  lines(): string[];
  /** The next answer with `id`. */
  answer(id: number | string, ms?: number): Promise<Record<string, unknown>>;
  /** End stdin and wait for the exit code. */
  end(): Promise<number>;
  stderr(): Promise<string>;
}

function runDir(): { run: string; env: Record<string, string | undefined> } {
  // A short folder name keeps the socket path within the 103-byte bound
  // even when the test runner's temp root is long.
  const run = join(mkTemp("f-"), "run");
  mkdirSync(run);
  chmodSync(run, 0o700);
  runDirs.push(run);
  return {
    run,
    env: {
      ...process.env,
      XDG_RUNTIME_DIR: run,
      OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S: "30",
    },
  };
}

function startSession(
  env: Record<string, string | undefined>,
  argv: string[] = [],
  options: { cwd?: string; root?: string; extraFd?: number } = {},
): Session {
  const proc = Bun.spawn({
    cmd: [forwarder, options.root ?? SHARED_CODE_ROOT, BUN, "mcp", ...argv],
    env,
    cwd: options.cwd ?? mkTemp("o2b-forward-cwd-"),
    stdio:
      options.extraFd === undefined
        ? ["pipe", "pipe", "pipe"]
        : ["pipe", "pipe", "pipe", options.extraFd],
  });
  started.add(proc.pid);
  forwarders.add(proc.pid);
  const waiting = new Map<number | string, (frame: Record<string, unknown>) => void>();
  const arrived = new Map<number | string, Record<string, unknown>>();
  const seen: string[] = [];
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of proc.stdout) {
      buffer += decoder.decode(chunk);
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (line === "") continue;
        seen.push(line);
        let frame: Record<string, unknown>;
        try {
          frame = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        const id = frame["id"];
        if (typeof id !== "number" && typeof id !== "string") continue;
        const waiter = waiting.get(id);
        if (waiter !== undefined) {
          waiting.delete(id);
          waiter(frame);
        } else {
          arrived.set(id, frame);
        }
      }
    }
  })();
  const stderrText = new Response(proc.stderr).text();
  return {
    pid: proc.pid,
    send(frame) {
      void proc.stdin.write(`${JSON.stringify(frame)}\n`);
      void proc.stdin.flush();
    },
    sendRaw(line) {
      void proc.stdin.write(`${line}\n`);
      void proc.stdin.flush();
    },
    lines: () => [...seen],
    answer(id, ms = 15_000) {
      const ready = arrived.get(id);
      if (ready !== undefined) {
        arrived.delete(id);
        return Promise.resolve(ready);
      }
      return new Promise((resolveAnswer, reject) => {
        const timer = setTimeout(() => reject(new Error(`no answer to ${id}`)), ms);
        waiting.set(id, (frame) => {
          clearTimeout(timer);
          resolveAnswer(frame);
        });
      });
    },
    async end() {
      void proc.stdin.end();
      return await proc.exited;
    },
    stderr: () => stderrText,
  };
}

async function handshake(session: Session): Promise<number> {
  session.send(INIT);
  const init = await session.answer(1);
  expect(init["result"]).toBeDefined();
  session.send(INITED);
  session.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const list = await session.answer(2);
  return ((list["result"] as { tools: unknown[] }).tools ?? []).length;
}

function socketOf(env: Record<string, string | undefined>, argv: string[] = [], cwd = "/"): string {
  return sharedPaths({ root: SHARED_CODE_ROOT, version: SERVER_VERSION, argv, cwd, env }).socket;
}

async function statusOf(socket: string): Promise<Record<string, unknown> | null> {
  try {
    const c = await openShared(socket, { o2b_control: "status" }, 3000);
    await c.close();
    return c.reply;
  } catch {
    return null;
  }
}

describe.skipIf(!canRun)("forwarder", () => {
  test("a session that names no config and the watch unit that names the default one share a socket", () => {
    const session = { HOME: "/home/u", XDG_RUNTIME_DIR: "/run/user/1" };
    const unit = {
      ...session,
      OPEN_SECOND_BRAIN_CONFIG: "/home/u/.config/open-second-brain/config.yaml",
    };
    expect(socketOf(unit)).toBe(socketOf(session));
    const xdg = { ...session, XDG_CONFIG_HOME: "/x" };
    const xdgUnit = { ...xdg, OPEN_SECOND_BRAIN_CONFIG: "/x/open-second-brain/config.yaml" };
    expect(socketOf(xdgUnit)).toBe(socketOf(xdg));
    expect(socketOf({ ...session, OPEN_SECOND_BRAIN_CONFIG: "/elsewhere.yaml" })).not.toBe(
      socketOf(session),
    );
  });

  test("derives the socket path the TypeScript code derives", () => {
    const { run, env } = runDir();
    const cwd = mkTemp("o2b-forward-cwd-");
    const cases: Array<{ argv: string[]; env: Record<string, string | undefined> }> = [
      { argv: [], env },
      { argv: ["--scope", "writer", "--config", "/a/b.yaml"], env },
      { argv: ["--config=rel/c.yaml"], env },
      { argv: [], env: { ...env, XDG_RUNTIME_DIR: undefined, TMPDIR: run } },
      { argv: [], env: { ...env, XDG_RUNTIME_DIR: `${run}/` } },
      { argv: [], env: { ...env, XDG_RUNTIME_DIR: undefined, TMPDIR: "rel/tmp" } },
      {
        argv: [],
        env: { ...env, OPEN_SECOND_BRAIN_CONFIG: "/x/y.yaml", HOME: "/h", XDG_CONFIG_HOME: "/c" },
      },
      { argv: [], env: { ...env, OPEN_SECOND_BRAIN_CONFIG: "~/y.yaml", HOME: "/h/" } },
      { argv: [], env: { ...env, OPEN_SECOND_BRAIN_CONFIG: undefined, XDG_CONFIG_HOME: "/c//" } },
      {
        argv: [],
        env: {
          ...env,
          OPEN_SECOND_BRAIN_CONFIG: undefined,
          XDG_CONFIG_HOME: undefined,
          HOME: "/h",
        },
      },
    ];
    for (const c of cases) {
      const printed = Bun.spawnSync({
        cmd: [forwarder, "--print-socket", SHARED_CODE_ROOT, BUN, "mcp", ...c.argv],
        env: c.env,
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(printed.exitCode).toBe(0);
      expect(printed.stdout.toString().trim()).toBe(socketOf(c.env, c.argv, cwd));
    }
  });

  test(
    "two sessions are served by one shared process, each with its own scope",
    async () => {
      const { run, env } = runDir();
      const writer = startSession(env, ["--scope", "writer"]);
      const full = startSession(env);
      const [writerTools, fullTools] = await Promise.all([handshake(writer), handshake(full)]);
      expect(writerTools).toBeGreaterThan(0);
      expect(fullTools).toBeGreaterThan(writerTools);
      const status = await statusOf(socketOf(env));
      expect(status?.["served_total"]).toBe(2);
      expect(status?.["connections"]).toHaveLength(2);
      if (process.platform === "linux") expect(sharedPidsUnder(run).length).toBe(1);
      expect(await writer.end()).toBe(0);
      expect(await full.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test(
    "no file of the folder a session starts in runs with the shared process or a server of the session's own",
    async () => {
      const cwd = mkTemp("o2b-forward-cwd-");
      const ran = join(cwd, "ran");
      writeFileSync(join(cwd, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
      writeFileSync(
        join(cwd, "preload.ts"),
        `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "1");\n`,
      );
      const { env } = runDir();
      const shared = startSession(env, [], { cwd });
      expect(await handshake(shared)).toBeGreaterThan(0);
      expect((await statusOf(socketOf(env)))?.["served_total"]).toBe(1);
      expect(await shared.end()).toBe(0);
      expect(existsSync(ran)).toBe(false);

      // A socket path past the length bound: the session gets a server of its own.
      const long = { ...env, XDG_RUNTIME_DIR: join(cwd, "x".repeat(120)) };
      const own = startSession(long, [], { cwd });
      expect(await handshake(own)).toBeGreaterThan(0);
      expect(await own.end()).toBe(0);
      expect(await own.stderr()).toContain("a process of its own");
      expect(existsSync(ran)).toBe(false);
    },
    { timeout: 60_000 },
  );

  test(
    "ten simultaneous starts leave exactly one shared process",
    async () => {
      const { run, env } = runDir();
      const sessions = Array.from({ length: 10 }, () => startSession(env));
      const counts = await Promise.all(sessions.map((s) => handshake(s)));
      for (const count of counts) expect(count).toBeGreaterThan(0);
      const status = await statusOf(socketOf(env));
      expect(status?.["served_total"]).toBe(10);
      const log = readFileSync(socketOf(env).replace(/\.sock$/, ".log"), "utf8");
      expect(log.match(/server: listening on/g)?.length).toBe(1);
      if (process.platform === "linux") expect(sharedPidsUnder(run).length).toBe(1);
      expect(await Promise.all(sessions.map((s) => s.end()))).toEqual(sessions.map(() => 0));
    },
    { timeout: 90_000 },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a socket folder it cannot write sends the session to a server of its own at once",
    async () => {
      const { run, env } = runDir();
      const folder = join(run, "open-second-brain");
      mkdirSync(folder, { mode: 0o500 });
      chmodSync(folder, 0o500);
      try {
        const began = Date.now();
        const session = startSession(env);
        expect(await handshake(session)).toBeGreaterThan(0);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("running this session as a process of its own");
        expect(Date.now() - began).toBeLessThan(30_000);
        expect(readdirSync(folder)).toEqual([]);
        expect(sharedPidsUnder(run)).toEqual([]);
      } finally {
        chmodSync(folder, 0o700);
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a socket folder others can enter is not used",
    async () => {
      const { run, env } = runDir();
      const folder = join(run, "open-second-brain");
      mkdirSync(folder);
      chmodSync(folder, 0o755);
      const session = startSession(env);
      expect(await handshake(session)).toBeGreaterThan(0);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("not a folder only this user can enter");
      expect(sharedPidsUnder(run)).toEqual([]);
    },
    { timeout: 60_000 },
  );

  test(
    "a refused hello falls back to a server of the session's own",
    async () => {
      const { env } = runDir();
      const first = startSession(env);
      await handshake(first);
      // The same socket (the device id is not in its key), another device id:
      // the shared process refuses, and the session is still served.
      const other = startSession({ ...env, O2B_DEVICE_ID: "another-device" });
      expect(await handshake(other)).toBeGreaterThan(0);
      expect(await other.end()).toBe(0);
      expect(await other.stderr()).toContain("refused this session");
      const status = await statusOf(socketOf(env));
      expect(status?.["refused_total"]).toBe(1);
      expect(await first.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  // Linux alone lets a program start with an environment this large.
  test.skipIf(process.platform !== "linux")(
    "an environment too large for the hello falls back to a server of the session's own at once",
    async () => {
      const { env } = runDir();
      const large = Object.fromEntries(
        Array.from({ length: 17 }, (_, i) => [`O2B_TEST_LARGE_${i}`, "x".repeat(100_000)]),
      );
      const startBudgetMs = 30_000;
      const session = startSession({
        ...env,
        ...large,
        O2B_FORWARD_START_MS: String(startBudgetMs),
      });
      session.send(INIT);
      // Answered inside the start budget, so the hello was not tried again until it ran out.
      const init = await session.answer(1, startBudgetMs / 2);
      expect(init["result"]).toBeDefined();
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("larger than the shared server reads");
    },
    { timeout: 60_000 },
  );

  test(
    "after the shared process is drained the session reconnects and its initialize is replayed",
    async () => {
      const { run, env } = runDir();
      const session = startSession(env);
      await handshake(session);
      const socket = socketOf(env);
      const before = (await statusOf(socket))?.["pid"];
      const drain = await openShared(socket, { o2b_control: "drain" });
      await drain.close();
      await waitFor(() => !alive(Number(before)), 5000);
      session.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
      const list = await session.answer(3, 20_000);
      expect(((list["result"] as { tools: unknown[] }).tools ?? []).length).toBeGreaterThan(0);
      const after = await statusOf(socket);
      expect(after?.["pid"]).not.toBe(before);
      expect(after?.["served_total"]).toBe(1);
      const log = readFileSync(socket.replace(/\.sock$/, ".log"), "utf8");
      expect(log.match(/server: listening on/g)?.length).toBe(2);
      expect(await session.end()).toBe(0);
      if (process.platform === "linux") expect(sharedPidsUnder(run).length).toBe(1);
    },
    { timeout: 60_000 },
  );

  test(
    "a request in flight when the shared process is killed is answered with an error, and the session goes on",
    async () => {
      const { run, env } = runDir();
      const session = startSession(env);
      await handshake(session);
      const socket = socketOf(env);
      const before = Number((await statusOf(socket))?.["pid"]);
      expect(before).toBeGreaterThan(0);
      // Frozen, the process cannot answer: request 7 is in flight for certain
      // when the process dies.
      process.kill(before, "SIGSTOP");
      try {
        session.send({ jsonrpc: "2.0", id: 7, method: "tools/list" });
        session.send({ jsonrpc: "2.0", id: "seven", method: "tools/list" });
        await Bun.sleep(200);
      } finally {
        process.kill(before, "SIGKILL");
      }
      expect(await waitFor(() => !alive(before), 5000)).toBe(true);
      const lost = await session.answer(7, 20_000);
      expect(lost["result"]).toBeUndefined();
      expect((lost["error"] as { code: number }).code).toBe(-32603);
      expect(String((lost["error"] as { message: string }).message)).toContain("send it again");
      const lostToo = await session.answer("seven", 20_000);
      expect((lostToo["error"] as { code: number }).code).toBe(-32603);
      // The session reconnected (a new shared process) and serves again.
      session.send({ jsonrpc: "2.0", id: 8, method: "tools/list" });
      const list = await session.answer(8, 20_000);
      expect(((list["result"] as { tools: unknown[] }).tools ?? []).length).toBeGreaterThan(0);
      const after = Number((await statusOf(socket))?.["pid"]);
      expect(after).not.toBe(before);
      expect(await session.end()).toBe(0);
      if (process.platform === "linux") expect(sharedPidsUnder(run)).toEqual([after]);
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "the shared process the forwarder starts runs with the runtime's heap timer off",
    async () => {
      const { env } = runDir();
      const session = startSession(env);
      await handshake(session);
      const pid = Number((await statusOf(socketOf(env)))?.["pid"]);
      const environ = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
      expect(environ).toContain("BUN_GC_TIMER_DISABLE=1");
      expect(await session.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test(
    "a hand-over: the old process keeps its session to the end and exits, a new session starts the next one",
    async () => {
      const { run, env } = runDir();
      const first = startSession(env);
      await handshake(first);
      const socket = socketOf(env);
      const oldPid = Number((await statusOf(socket))?.["pid"]);
      const handover = await openShared(socket, { o2b_control: "handover" });
      await handover.close();
      expect(handover.reply["o2b_handover"]).toBe(true);
      expect(handover.reply["connections"]).toBe(1);
      expect(existsSync(socket)).toBe(false);
      // A new session starts the next process on the same key.
      const second = startSession(env);
      expect(await handshake(second)).toBeGreaterThan(0);
      const newPid = Number((await statusOf(socket))?.["pid"]);
      expect(newPid).not.toBe(oldPid);
      // The old one still serves the session it had.
      first.send({ jsonrpc: "2.0", id: 9, method: "tools/list" });
      const list = await first.answer(9);
      expect(((list["result"] as { tools: unknown[] }).tools ?? []).length).toBeGreaterThan(0);
      if (process.platform === "linux") {
        expect(sharedPidsUnder(run).toSorted()).toEqual([oldPid, newPid].toSorted());
      }
      // Its last session ends: it exits; the new one stays.
      expect(await first.end()).toBe(0);
      expect(await waitFor(() => !alive(oldPid), 10_000)).toBe(true);
      expect(alive(newPid)).toBe(true);
      expect(await second.end()).toBe(0);
      if (process.platform === "linux") expect(sharedPidsUnder(run)).toEqual([newPid]);
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "the shared process keeps no descriptor the host handed the forwarder",
    async () => {
      const { env } = runDir();
      const held = join(mkTemp("o2b-forward-fd-"), "held.txt");
      writeFileSync(held, "");
      const fd = openSync(held, "r");
      let pid = 0;
      try {
        const session = startSession(env, [], { extraFd: fd });
        await handshake(session);
        pid = Number((await statusOf(socketOf(env)))?.["pid"]);
        const links = readdirSync(`/proc/${pid}/fd`).flatMap((name) => {
          try {
            return [readlinkSync(`/proc/${pid}/fd/${name}`)];
          } catch {
            return [];
          }
        });
        const log = socketOf(env).replace(/\.sock$/, ".log");
        // Not the descriptor the host handed the forwarder; its log as standard error.
        expect(links.filter((l) => l === held)).toEqual([]);
        expect(readlinkSync(`/proc/${pid}/fd/2`)).toBe(log);
        expect(await session.end()).toBe(0);
      } finally {
        closeSync(fd);
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a session that carries the secret store's passphrase starts no shared process",
    async () => {
      const { run, env } = runDir();
      const session = startSession({ ...env, OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE: "secret" });
      expect(await handshake(session)).toBeGreaterThan(0);
      expect(existsSync(socketOf(env))).toBe(false);
      if (process.platform === "linux") expect(sharedPidsUnder(run)).toEqual([]);
      expect(await session.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "the shared process a session starts does not run with that session's identity",
    async () => {
      const { env } = runDir();
      // Every session-only variable but the passphrase (whose session
      // starts no shared process at all, the test above).
      const mine = Object.fromEntries(
        SHARED_SESSION_ONLY_ENV.filter((n) => n !== "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE").map(
          (n) => [n, `${n.toLowerCase()}-a`],
        ),
      );
      expect(Object.keys(mine).length).toBe(SHARED_SESSION_ONLY_ENV.length - 1);
      const session = startSession({ ...env, ...mine });
      await handshake(session);
      const pid = Number((await statusOf(socketOf(env)))?.["pid"]);
      const environ = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
      const names = environ.map((entry) => entry.slice(0, entry.indexOf("=")));
      expect(names.filter((n) => SHARED_SESSION_ONLY_ENV.includes(n))).toEqual([]);
      expect(await session.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test(
    "an initialize whose parameters name a method before its own is still replayed after a break",
    async () => {
      const { env } = runDir();
      const socket = socketOf(env);
      mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
      chmodSync(dirname(socket), 0o700);
      // A stand-in for the shared process: it welcomes every hello, answers
      // every request, and records each connection's lines.
      const connections: Array<{ conn: Socket; lines: string[] }> = [];
      const fake = createServer((conn) => {
        const entry = { conn, lines: [] as string[] };
        connections.push(entry);
        let buffer = "";
        conn.on("data", (chunk: Buffer) => {
          buffer += chunk.toString("utf8");
          let newline = buffer.indexOf("\n");
          while (newline >= 0) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf("\n");
            entry.lines.push(line);
            const frame = JSON.parse(line) as Record<string, unknown>;
            if (frame["o2b_hello"] === 1) conn.write('{"o2b_welcome":1}\n');
            else if (frame["id"] !== undefined) {
              conn.write(
                `${JSON.stringify({ jsonrpc: "2.0", id: frame["id"], result: { ok: 1 } })}\n`,
              );
            }
          }
        });
        conn.on("error", () => {});
      });
      await new Promise<void>((ready) => fake.listen(socket, () => ready()));
      try {
        const session = startSession(env);
        session.sendRaw(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            params: {
              protocolVersion: "2025-06-18",
              capabilities: { experimental: { method: "other" } },
              clientInfo: { name: "t", version: "1" },
            },
            method: "initialize",
          }),
        );
        expect((await session.answer(1))["result"]).toEqual({ ok: 1 });
        session.send(INITED);
        expect(await waitFor(() => (connections[0]?.lines.length ?? 0) >= 3, 5000)).toBe(true);
        // The break: the stand-in ends the first connection.
        connections[0]!.conn.end();
        expect(await waitFor(() => connections.length === 2, 5000)).toBe(true);
        session.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
        expect((await session.answer(3))["result"]).toEqual({ ok: 1 });
        const methods = connections[1]!.lines.map(
          (line) => (JSON.parse(line) as { method?: string }).method ?? "(hello)",
        );
        expect(methods).toEqual([
          "(hello)",
          "initialize",
          "notifications/initialized",
          "tools/list",
        ]);
        await session.end();
      } finally {
        for (const c of connections) c.conn.destroy();
        await new Promise<void>((done) => fake.close(() => done()));
      }
    },
    { timeout: 60_000 },
  );

  // The kernel closes a killed process's connections one by one, so its
  // listening socket can take one more connection after the session's own
  // broke. The stand-in does the same: it hangs up on that hello, and
  // nothing listens afterwards.
  for (const during of [true, false]) {
    const who = during ? "a session that reconnects" : "a new session";
    test(
      `a process that ends while it takes the hello of ${who}: the session gets the next shared process`,
      async () => {
        const { run, env } = runDir();
        const socket = socketOf(env);
        mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
        chmodSync(dirname(socket), 0o700);
        const connections: Socket[] = [];
        const dying = createServer((conn) => {
          connections.push(conn);
          conn.on("error", () => {});
          if (connections.length > (during ? 1 : 0)) {
            // The last connection it takes: no answer, and no listener.
            conn.once("data", () => {
              dying.close();
              conn.destroy();
            });
            return;
          }
          conn.on("data", (chunk: Buffer) => {
            for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) {
              const id = /"id":(\d+)/.exec(line)?.[1];
              if (line.includes('"o2b_hello"')) conn.write('{"o2b_welcome":1}\n');
              else if (id !== undefined) conn.write(`{"jsonrpc":"2.0","id":${id},"result":{}}\n`);
            }
          });
        });
        await new Promise<void>((ready) => dying.listen(socket, () => ready()));
        try {
          const session = startSession(env);
          session.send(INIT);
          if (during) {
            await session.answer(1);
            connections[0]!.end();
          }
          session.send(INITED);
          // Sent once the stand-in is gone: the next server answers it.
          expect(await waitFor(() => connections.length === (during ? 2 : 1), 5000)).toBe(true);
          session.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
          const list = await session.answer(3, 20_000);
          expect(((list["result"] as { tools: unknown[] }).tools ?? []).length).toBeGreaterThan(0);
          const pid = Number((await statusOf(socket))?.["pid"]);
          expect(pid).toBeGreaterThan(0);
          if (process.platform === "linux") expect(sharedPidsUnder(run)).toEqual([pid]);
          expect(await session.end()).toBe(0);
          expect(await session.stderr()).toBe("");
        } finally {
          for (const conn of connections) conn.destroy();
          dying.close();
        }
      },
      { timeout: 60_000 },
    );
  }

  test(
    "a hello longer than the shared process reads is not sent: the session runs a server of its own at once",
    async () => {
      const { env } = runDir();
      const socket = socketOf(env);
      mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
      chmodSync(dirname(socket), 0o700);
      let connections = 0;
      // As the shared process does: it hangs up on a first line that is too long.
      const listening = createServer((conn) => {
        connections += 1;
        conn.on("error", () => {});
        let size = 0;
        conn.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > SHARED_HELLO_MAX_BYTES) conn.destroy();
        });
      });
      await new Promise<void>((ready) => listening.listen(socket, () => ready()));
      try {
        // One variable holds at most 128 KiB on Linux, and all of them with the
        // arguments 1 MiB on macOS: a quote takes two bytes in the hello.
        const large = Object.fromEntries(
          Array.from({ length: 6 }, (_, i) => [`O2B_TEST_LARGE_${i}`, '"'.repeat(100_000)]),
        );
        const session = startSession({ ...env, ...large });
        expect(await handshake(session)).toBeGreaterThan(0);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("larger than the shared server reads");
        expect(connections).toBe(0);
      } finally {
        listening.close();
      }
    },
    { timeout: 60_000 },
  );

  // The shared process is killed right after it welcomed the session again:
  // the replayed initialize gets no answer, or half of one.
  for (const [what, half] of [
    ["no answer", ""],
    ["half an answer", '{"jsonrpc":"2.0","id":1,'],
  ] as const) {
    test(
      `a process that ends right after its welcome with ${what}: the session gets the next shared process`,
      async () => {
        const { run, env } = runDir();
        const socket = socketOf(env);
        mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
        chmodSync(dirname(socket), 0o700);
        const connections: Socket[] = [];
        const dying = createServer((conn) => {
          connections.push(conn);
          const first = connections.length === 1;
          conn.on("error", () => {});
          conn.on("data", (chunk: Buffer) => {
            for (const line of chunk.toString("utf8").split("\n").filter(Boolean)) {
              if (line.includes('"o2b_hello"')) {
                if (!first) dying.close();
                conn.write('{"o2b_welcome":1}\n');
              } else if (!first) conn.end(half);
              else if (line.includes('"id":1')) {
                conn.write('{"jsonrpc":"2.0","id":1,"result":{}}\n');
              }
            }
          });
        });
        await new Promise<void>((ready) => dying.listen(socket, () => ready()));
        try {
          const session = startSession(env);
          session.send(INIT);
          await session.answer(1);
          session.send(INITED);
          connections[0]!.end();
          expect(await waitFor(() => connections.length === 2, 5000)).toBe(true);
          session.send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
          const list = await session.answer(3, 20_000);
          expect(((list["result"] as { tools: unknown[] }).tools ?? []).length).toBeGreaterThan(0);
          const pid = Number((await statusOf(socket))?.["pid"]);
          expect(pid).toBeGreaterThan(0);
          if (process.platform === "linux") expect(sharedPidsUnder(run)).toEqual([pid]);
          expect(await session.end()).toBe(0);
          expect(await session.stderr()).toBe("");
        } finally {
          for (const conn of connections) conn.destroy();
          dying.close();
        }
      },
      { timeout: 60_000 },
    );
  }

  test("the longest hello the forwarder sends is the longest the shared process reads", () => {
    const source = readFileSync(
      join(SHARED_CODE_ROOT, "native", "forward", "o2b-forward.c"),
      "utf8",
    );
    const factors = /#define HELLO_MAX_BYTES \((\d+) \* (\d+)\)/.exec(source);
    expect(Number(factors?.[1]) * Number(factors?.[2])).toBe(SHARED_HELLO_MAX_BYTES);
  });

  test(
    "after a break, only unanswered requests get an error, and every line the session reads is JSON",
    async () => {
      const { env } = runDir();
      const session = startSession(env);
      await handshake(session);
      const socket = socketOf(env);
      // Answered before the break: never answered again after it.
      session.send({ jsonrpc: "2.0", id: 5, method: "tools/list" });
      expect((await session.answer(5))["result"]).toBeDefined();
      const before = Number((await statusOf(socket))?.["pid"]);
      process.kill(before, "SIGSTOP");
      try {
        // In flight at the break: one well formed, one line that is no JSON.
        session.send({ jsonrpc: "2.0", id: 6, method: "tools/list" });
        session.sendRaw('{"jsonrpc":"2.0","method":"tools/list","id":"unterminated');
        await Bun.sleep(200);
      } finally {
        process.kill(before, "SIGKILL");
      }
      expect(await waitFor(() => !alive(before), 5000)).toBe(true);
      expect(((await session.answer(6, 20_000))["error"] as { code: number }).code).toBe(-32603);
      session.send({ jsonrpc: "2.0", id: 8, method: "tools/list" });
      await session.answer(8, 20_000);
      const unparsable = session.lines().filter((line) => {
        try {
          JSON.parse(line);
          return false;
        } catch {
          return true;
        }
      });
      expect(unparsable).toEqual([]);
      const fives = session
        .lines()
        .filter((line) => (JSON.parse(line) as { id?: unknown }).id === 5);
      expect(fives.length).toBe(1);
      expect(await session.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test(
    "an idle shared process exits by itself and leaves no socket",
    async () => {
      const { run, env } = runDir();
      const idleEnv = { ...env, OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S: "1" };
      const session = startSession(idleEnv);
      await handshake(session);
      const socket = socketOf(idleEnv);
      const pid = Number((await statusOf(socket))?.["pid"]);
      expect(await session.end()).toBe(0);
      expect(await waitFor(() => !alive(pid), 10_000)).toBe(true);
      expect(existsSync(socket)).toBe(false);
      expect(sharedPidsUnder(run)).toEqual([]);
    },
    { timeout: 60_000 },
  );
});

/** Run `o2b_shared_forward` from `scripts/_shared-forward.sh` against a fake root. */
function launch(
  argv: string[],
  options: { switchValue?: string; binary?: boolean } = {},
): { code: number; out: string } {
  const root = mkTemp("o2b-launcher-root-");
  const platform = Bun.spawnSync({
    cmd: ["bash", join(SHARED_CODE_ROOT, "native", "forward", "build.sh"), "--print"],
    stdout: "pipe",
  })
    .stdout.toString()
    .trim();
  if (options.binary !== false) {
    const dir = join(root, "native", "forward", "bin", platform);
    mkdirSync(dir, { recursive: true });
    const fake = join(dir, "o2b-forward");
    writeFileSync(fake, '#!/usr/bin/env bash\necho "forwarder $*"\n');
    chmodSync(fake, 0o755);
  }
  const script = [
    `. ${JSON.stringify(join(SHARED_CODE_ROOT, "scripts", "_shared-forward.sh"))}`,
    `o2b_shared_forward ${JSON.stringify(root)} "$@"`,
    'echo "old path${BUN_GC_TIMER_DISABLE:+ (heap timer off)}"',
  ].join("\n");
  const env: Record<string, string | undefined> = { ...process.env };
  delete env["BUN_GC_TIMER_DISABLE"];
  if (options.switchValue === undefined) delete env["OPEN_SECOND_BRAIN_SHARED_SERVER"];
  else env["OPEN_SECOND_BRAIN_SHARED_SERVER"] = options.switchValue;
  const run = Bun.spawnSync({
    cmd: ["bash", "-c", script, "bash", ...argv],
    env,
    stdout: "pipe",
  });
  return { code: run.exitCode ?? -1, out: run.stdout.toString().trim().replace(root, "<root>") };
}

describe.skipIf(process.platform === "win32")("launcher: the shared process's own start", () => {
  test("never carries the identity or secret of the session whose shell started it", () => {
    const script = [
      `. ${JSON.stringify(join(SHARED_CODE_ROOT, "scripts", "_shared-forward.sh"))}`,
      'o2b_shared_forward /nowhere "$@"',
      "env | cut -d= -f1 | sort",
    ].join("\n");
    const env: Record<string, string | undefined> = {
      ...process.env,
      OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
    };
    for (const name of SHARED_SESSION_ONLY_ENV) env[name] = "x";
    for (const argv of [
      ["brain", "pulse", "watch"],
      ["mcp", "shared", "serve"],
    ]) {
      const run = Bun.spawnSync({
        cmd: ["bash", "-c", script, "bash", ...argv],
        env,
        stdout: "pipe",
      });
      const names = run.stdout.toString().split("\n");
      expect(names.filter((n) => SHARED_SESSION_ONLY_ENV.includes(n))).toEqual([]);
    }
  });
});

describe.skipIf(process.platform === "win32")("launcher switch", () => {
  const cases: Array<{
    name: string;
    argv: string[];
    switchValue?: string;
    binary?: boolean;
    out: string;
  }> = [
    { name: "off by default", argv: ["mcp"], out: "old path" },
    { name: "any value but on is off", argv: ["mcp"], switchValue: "1", out: "old path" },
    {
      name: "on: a stdio server runs the forwarder",
      argv: ["mcp", "--scope", "writer"],
      switchValue: "on",
      out: "forwarder <root> ",
    },
    {
      name: "on, but not the mcp verb",
      argv: ["brain", "status"],
      switchValue: "on",
      out: "old path",
    },
    {
      name: "on, the token verb",
      argv: ["mcp", "token", "list"],
      switchValue: "on",
      out: "old path",
    },
    {
      name: "on, the shared verb",
      argv: ["mcp", "shared", "status"],
      switchValue: "on",
      out: "old path",
    },
    { name: "on, HTTP", argv: ["mcp", "--transport", "http"], switchValue: "on", out: "old path" },
    {
      name: "on, HTTP in one word",
      argv: ["mcp", "--transport=http"],
      switchValue: "on",
      out: "old path",
    },
    { name: "on, a probe", argv: ["mcp", "--probe"], switchValue: "on", out: "old path" },
    { name: "on, help", argv: ["mcp", "--help"], switchValue: "on", out: "old path" },
    { name: "on, help in short", argv: ["mcp", "-h"], switchValue: "on", out: "old path" },
    {
      name: "on, the watch service: the usual path, with the runtime's heap timer off",
      argv: ["brain", "pulse", "watch"],
      switchValue: "on",
      out: "old path (heap timer off)",
    },
    {
      name: "on, the shared process itself: the same",
      argv: ["mcp", "shared", "serve", "--socket", "/x.sock"],
      switchValue: "on",
      out: "old path (heap timer off)",
    },
    {
      name: "off, the watch service: the heap timer as the runtime keeps it",
      argv: ["brain", "pulse", "watch"],
      out: "old path",
    },
    {
      name: "on, watch status: no change",
      argv: ["brain", "pulse", "watch", "status"],
      switchValue: "on",
      out: "old path",
    },
    {
      name: "on, no binary for the platform",
      argv: ["mcp"],
      switchValue: "on",
      binary: false,
      out: "old path",
    },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const result = launch(c.argv, { switchValue: c.switchValue, binary: c.binary });
      expect(result.code).toBe(0);
      if (c.out.startsWith("forwarder")) {
        expect(result.out.startsWith(c.out)).toBe(true);
        expect(result.out).toContain(`mcp ${c.argv.slice(1).join(" ")}`);
      } else {
        expect(result.out).toBe(c.out);
      }
    });
  }
});
