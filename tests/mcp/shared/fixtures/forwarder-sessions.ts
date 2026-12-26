/**
 * What the tests of the native forwarder (`native/forward/o2b-forward.c`)
 * share: the binary, built once per file, whether this machine lets sessions
 * share a process at all, sessions started through it, and
 * the shared processes found under the folders the file owns.
 *
 * `forwarderHarness()` is called once at the top of a test file; it registers
 * the clean-up after each of its tests.
 */

import { afterAll, afterEach, expect } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SHARED_CODE_ROOT } from "../../../../src/cli/mcp-shared.ts";
import { loadSharedProtocol, sharedPaths } from "../../../../src/core/serving/index.ts";
import { SERVER_VERSION } from "../../../../src/mcp/protocol.ts";
import { openShared } from "../../../helpers/shared-client.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";

const { readSurroundings, surroundingsProblem } = await loadSharedProtocol();

const compiler = process.platform === "win32" ? null : (Bun.which("cc") ?? Bun.which("gcc"));
/** Whether this machine can build and run the forwarder. */
export const canRun = compiler !== null && process.platform !== "win32";

/** The folder of the binary, or `null` where none can be built. */
const built = canRun ? mkdtempSync(join(tmpdir(), "o2b-forward-bin-")) : null;
const forwarder = built === null ? "" : build(built);
// Here and not in the harness: a file may take a helper of this one and no harness.
afterAll(() => {
  if (built !== null) rmSync(built, { recursive: true, force: true });
});

function build(folder: string): string {
  const out = join(folder, "o2b-forward");
  const made = Bun.spawnSync({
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
  if (made.exitCode !== 0) throw new Error(`cc failed: ${made.stderr.toString()}`);
  return out;
}

/**
 * Why no two sessions of this machine share a process, by the product's own
 * comparison, or `null` where they do. In a container it is usually the system
 * call filter: nobody can read what a filter lets through.
 */
const neverShares = canRun
  ? surroundingsProblem(inherited(), inherited(), process.platform)
  : "the forwarder cannot be built here";

function inherited(): ReturnType<typeof readSurroundings> {
  return readSurroundings(Bun.spawnSync([forwarder, "--surroundings"]).stdout.toString());
}

/** Whether sessions share here, for the tests that need a shared process. */
export const canShare = neverShares === null;
/** Why not, for the title of what is skipped. */
export const whyNot = canShare ? "" : ` (skipped: ${neverShares})`;
/** The same for a block of which only the tests that share are skipped. */
export const whyNotShared =
  canRun && !canShare ? ` (what shares is skipped: ${neverShares})` : whyNot;
export const BUN = process.execPath;

export const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "t", version: "1" },
  },
};
export const INITED = { jsonrpc: "2.0", method: "notifications/initialized" };

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Shared processes whose command line names a socket under `dir` (Linux `/proc`). */
export function sharedPidsUnder(dir: string): number[] {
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

export async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    // oxlint-disable-next-line no-await-in-loop -- polling a process state
    await Bun.sleep(25);
  }
  return check();
}

export interface Session {
  readonly pid: number;
  send(frame: object): void;
  /** Send one line as it is (it may not be JSON). */
  sendRaw(line: string): void;
  /** Every line the session read from the forwarder so far. */
  lines(): string[];
  /** The next answer with `id`. */
  answer(id: number | string, ms?: number): Promise<Record<string, unknown>>;
  /** End the input, after `rest` when given, and wait for the exit code. */
  end(rest?: string): Promise<number>;
  stderr(): Promise<string>;
}

export async function handshake(session: Session): Promise<number> {
  session.send(INIT);
  const init = await session.answer(1);
  expect(init["result"]).toBeDefined();
  session.send(INITED);
  session.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const list = await session.answer(2);
  return ((list["result"] as { tools: unknown[] }).tools ?? []).length;
}

export function socketOf(
  env: Record<string, string | undefined>,
  argv: string[] = [],
  cwd = "/",
): string {
  return sharedPaths({ root: SHARED_CODE_ROOT, version: SERVER_VERSION, argv, cwd, env }).socket;
}

export async function statusOf(socket: string): Promise<Record<string, unknown> | null> {
  try {
    const c = await openShared(socket, { o2b_control: "status" }, 3000);
    await c.close();
    return c.reply;
  } catch {
    return null;
  }
}

/** The build, the sessions and the clean-up of one test file. */
export function forwarderHarness() {
  const mkTemp = tempDirs();

  /** Pids this file started (forwarders) or found under its own socket folders (shared processes). */
  const started = new Set<number>();
  /** The forwarders among them: ended first, so none starts a new process after the drain below. */
  const forwarders = new Set<number>();
  const runDirs: string[] = [];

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
    options: {
      cwd?: string;
      root?: string;
      extraFd?: number;
      bun?: string;
      /** A program that becomes the forwarder, with the forwarder's words after its own. */
      through?: readonly string[];
    } = {},
  ): Session {
    const proc = Bun.spawn({
      cmd: [
        ...(options.through ?? []),
        forwarder,
        options.root ?? SHARED_CODE_ROOT,
        options.bun ?? BUN,
        "mcp",
        ...argv,
      ],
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
      async end(rest = "") {
        if (rest !== "") void proc.stdin.write(rest);
        void proc.stdin.end();
        return await proc.exited;
      },
      stderr: () => stderrText,
    };
  }

  return { mkTemp, runDir, startSession, binary: () => forwarder };
}
