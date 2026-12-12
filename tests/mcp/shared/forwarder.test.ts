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

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import { SERVER_VERSION } from "../../../src/mcp/protocol.ts";
import { sharedPaths } from "../../../src/mcp/shared/protocol.ts";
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
  /** The next answer with `id`. */
  answer(id: number | string, ms?: number): Promise<Record<string, unknown>>;
  /** End stdin and wait for the exit code. */
  end(): Promise<number>;
  stderr(): Promise<string>;
}

function runDir(): { run: string; env: Record<string, string | undefined> } {
  const run = join(mkTemp("o2b-forward-run-"), "run");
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
  options: { cwd?: string; root?: string } = {},
): Session {
  const proc = Bun.spawn({
    cmd: [forwarder, options.root ?? SHARED_CODE_ROOT, BUN, "mcp", ...argv],
    env,
    cwd: options.cwd ?? mkTemp("o2b-forward-cwd-"),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  started.add(proc.pid);
  const waiting = new Map<number | string, (frame: Record<string, unknown>) => void>();
  const arrived = new Map<number | string, Record<string, unknown>>();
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
        const frame = JSON.parse(line) as Record<string, unknown>;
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
