/**
 * What the tests of the forwarder for Windows (`native/forward/o2b-forward-win.c`)
 * share: the program, built once per file, a code root of its own for each
 * test, whose command line is a stand-in (`./forwarder-windows-stand-in.ts`),
 * and sessions started through the program.
 */

import { afterEach, beforeAll, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";

import { fnv1a64Hex } from "../../../../src/core/serving/index.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";
import { machineJob } from "./forwarder-windows-outside.ts";

export type Frame = Record<string, unknown>;

const REPO = join(import.meta.dir, "..", "..", "..", "..");
const SOURCE = join(REPO, "native", "forward", "o2b-forward-win.c");
/** The installed version of every code root made here. */
export const VERSION = "9.9.9-test";

/**
 * A program built elsewhere, for a system without a compiler (the test then
 * says nothing about the build).
 */
const BUILT_EXE = process.env["O2B_TEST_FORWARDER_EXE"];

/** The compiler and its first words: the MinGW compiler of the build, else zig's. */
function compiler(): readonly string[] | null {
  if (process.platform !== "win32") return null;
  const gcc =
    Bun.which("gcc") ??
    ["C:\\mingw64\\bin\\gcc.exe", "C:\\msys64\\ucrt64\\bin\\gcc.exe"].find((p) => existsSync(p));
  if (gcc !== undefined) return [gcc];
  const zig = Bun.which("zig");
  return zig === null ? null : [zig, "cc", "-target", "x86_64-windows-gnu"];
}

const found = compiler();
/** Whether this machine can build (or was given) and run the program. */
export const canBuild = process.platform === "win32" && (BUILT_EXE !== undefined || found !== null);
/** The job in which the machine keeps what is started here. */
export const job = canBuild ? machineJob() : { inside: false, limits: 0 };
/** Whether a session can share here: no job of the machine keeps what a session starts. */
export const canRun = canBuild && !job.inside;
/** Why it cannot, for the title of what is skipped. */
export const whyNot = skipReason();

function skipReason(): string {
  if (canRun) return "";
  if (process.platform !== "win32") return " (skipped: only Windows runs the program)";
  if (canBuild) return " (skipped: run outside of the job of this machine, see above)";
  return " (skipped: neither gcc nor zig is on this machine)";
}

export async function waitFor(check: () => boolean, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    // oxlint-disable-next-line no-await-in-loop -- polling a process state
    await Bun.sleep(20);
  }
  return check();
}

/** End `pid` by force; it may have ended by itself meanwhile. */
function endByForce(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** One command the forwarder ran, as the stand-in wrote it down. */
export interface Command {
  readonly words: readonly string[];
  readonly serves: boolean;
  readonly pid: number;
  readonly cwd: string;
  readonly names: readonly string[];
  readonly timer: string | null;
}

/** An exit code, an end by force, or serving after so many milliseconds. */
export type PlannedStart = number | "killed" | { readonly after: number };

/** A code root of one test, with the environment that keys its shared process. */
export interface Place {
  readonly root: string;
  readonly env: Record<string, string | undefined>;
  /** The run folder and the address file of a session without a `--config`. */
  readonly run: string;
  readonly address: string;
  /** What the first starts of a shared process do instead of serving. */
  plan(steps: readonly PlannedStart[]): void;
  commands(): Command[];
  /** The starts of a shared process among them. */
  starts(): Command[];
  hellos(): Frame[];
  ends(): Frame[];
}

export interface Session {
  readonly pid: number;
  send(frame: Frame): void;
  sendRaw(text: string): void;
  /** The next answer with `id`. */
  answer(id: number | string, ms?: number): Promise<Frame>;
  frames(): Frame[];
  /** End the input and wait for the exit code. */
  end(): Promise<number>;
  readonly exited: Promise<number>;
  stderr(): Promise<string>;
  kill(): void;
}

export const call = (id: number | string, params: Frame = {}): Frame => ({
  jsonrpc: "2.0",
  id,
  method: "tools/list",
  params,
});

/** Who answered: the process id, and whether it is a shared process. */
export async function served(
  session: Session,
  id: number | string,
  ms?: number,
): Promise<{ pid: number; serves: boolean; words: string[] }> {
  session.send(call(id));
  const answer = await session.answer(id, ms);
  return answer["result"] as { pid: number; serves: boolean; words: string[] };
}

/** End the server of the session by force, and wait until the forwarder has told of the loss. */
export async function lose(session: Session, id: string): Promise<void> {
  session.send({ jsonrpc: "2.0", id, method: "hold" });
  session.send({ jsonrpc: "2.0", method: "crash" });
  if ((await session.answer(id))["error"] === undefined) throw new Error("the call was answered");
}

export async function initialize(session: Session): Promise<Frame> {
  session.send({ jsonrpc: "2.0", id: "init", method: "initialize", params: {} });
  const answer = await session.answer("init");
  session.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return answer;
}

/** Write an address file as a serving process does, for `pipe` and `word`. */
export function publish(place: Place, pipe: string, word: string): void {
  mkdirSync(place.run, { recursive: true });
  writeFileSync(place.address, `${pipe}\n${word}\n`);
}

export const pipeName = (): string => `\\\\.\\pipe\\o2b-${randomBytes(16).toString("hex")}`;

/**
 * A stand-in for the shared process in this process: `onLine` gets the
 * connection's number and each of its lines, the hello included.
 */
export async function pipeServer(
  place: Place,
  onLine: (conn: Socket, line: string, nth: number) => void,
): Promise<{ readonly pipe: string; readonly word: string; close(): Promise<void> }> {
  const pipe = pipeName();
  const word = randomBytes(16).toString("hex");
  const conns: Socket[] = [];
  const server = createServer({ allowHalfOpen: true }, (conn) => {
    const nth = conns.push(conn);
    let buffer = "";
    conn.on("error", () => {});
    conn.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const whole = buffer.split("\n");
      buffer = whole.pop() ?? "";
      for (const line of whole) onLine(conn, line, nth);
    });
  });
  await new Promise<void>((ready) => server.listen(pipe, () => ready()));
  publish(place, pipe, word);
  return {
    pipe,
    word,
    async close() {
      for (const conn of conns) conn.destroy();
      if (server.listening) await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/** Let another program have `file` alone for `ms` milliseconds; the answer comes once it has. */
export async function heldByAnother(file: string, ms: number): Promise<void> {
  const holder = join(import.meta.dir, "forwarder-windows-held-file.ts");
  const other = Bun.spawn([process.execPath, holder, file, String(ms)], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const { value } = await other.stdout.getReader().read();
  expect(new TextDecoder().decode(value)).toBe("held");
}

/** `text` as the system reads it: UTF-16 with its end. */
const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");

/**
 * A pipe with one place, made with the calls of the system, since the runtime
 * offers none: taken by a connection of this process, or, with an access list
 * in `access`, one that keeps this process out. The answer closes it.
 */
export async function onePlacePipe(pipe: string, access: string | null): Promise<() => void> {
  const { dlopen, FFIType, ptr } = await import("bun:ffi");
  const { ptr: pointer, u32, i32, i64_fast: handle } = FFIType;
  const kernel = dlopen("kernel32.dll", {
    CreateNamedPipeW: { args: [pointer, u32, u32, u32, u32, u32, u32, pointer], returns: handle },
    CreateFileW: { args: [pointer, u32, u32, pointer, u32, u32, handle], returns: handle },
    CloseHandle: { args: [handle], returns: i32 },
  }).symbols;
  const security = dlopen("advapi32.dll", {
    ConvertStringSecurityDescriptorToSecurityDescriptorW: {
      args: [pointer, u32, pointer, pointer],
      returns: i32,
    },
  }).symbols;
  // SECURITY_ATTRIBUTES: its length, the descriptor, not inherited.
  const attributes = new BigUint64Array([24n, 0n, 0n]);
  if (access !== null) {
    const made = security.ConvertStringSecurityDescriptorToSecurityDescriptorW(
      ptr(wide(access)),
      1,
      ptr(attributes, 8),
      null,
    );
    expect(made).not.toBe(0);
  }
  const BOTH_WAYS = 3;
  const READ_AND_WRITE = 0xc0000000;
  const OPEN_EXISTING = 3;
  const server = kernel.CreateNamedPipeW(
    ptr(wide(pipe)),
    BOTH_WAYS,
    0,
    1,
    4096,
    4096,
    0,
    ptr(attributes),
  );
  expect(Number(server)).toBeGreaterThan(0);
  const opened = [server];
  if (access === null) {
    const taken = kernel.CreateFileW(ptr(wide(pipe)), READ_AND_WRITE, 0, null, OPEN_EXISTING, 0, 0);
    expect(Number(taken)).toBeGreaterThan(0);
    opened.push(taken);
  }
  return () => {
    for (const one of opened.splice(0)) kernel.CloseHandle(one);
  };
}

/** The build, the places, the sessions and the clean-up of one test file. */
export function windowsForwarder() {
  const mkTemp = tempDirs();
  let program = "";

  beforeAll(() => {
    if (!canBuild) return;
    if (BUILT_EXE !== undefined) {
      program = BUILT_EXE;
      return;
    }
    program = join(mkTemp("o2b-forward-win-"), "o2b-forward.exe");
    const flags = ["-municode", "-static", "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror"];
    const built = Bun.spawnSync({
      cmd: [...(found ?? []), ...flags, SOURCE, "-o", program, "-ladvapi32"],
      stdout: "pipe",
      stderr: "pipe",
    });
    if (built.exitCode !== 0) throw new Error(`the build failed: ${built.stderr.toString()}`);
  }, 120_000);

  const sessions: Session[] = [];
  const places: Place[] = [];

  afterEach(async () => {
    for (const session of sessions.splice(0)) {
      session.kill();
      // oxlint-disable-next-line no-await-in-loop -- the program is removed afterwards
      await waitFor(() => !alive(session.pid), 5000);
    }
    for (const place of places.splice(0)) {
      for (const { pid } of place.commands()) {
        endByForce(pid);
        // oxlint-disable-next-line no-await-in-loop -- its folder is removed afterwards
        await waitFor(() => !alive(pid), 5000);
      }
    }
  });

  function newPlace(parent = mkTemp("o2b-fw-")): Place {
    // The form the forwarder keys the root by; the temporary folder may be a short name.
    const top = realpathSync.native(parent);
    const root = join(top, "code root");
    const local = join(top, "local");
    mkdirSync(join(root, "src", "cli"), { recursive: true });
    mkdirSync(join(root, "scripts"));
    mkdirSync(local);
    writeFileSync(join(root, "package.json"), JSON.stringify({ version: VERSION }));
    writeFileSync(join(root, "scripts", "_empty-settings"), "");
    writeFileSync(join(root, "plan.json"), "[]");
    copyFileSync(
      join(import.meta.dir, "forwarder-windows-stand-in.ts"),
      join(root, "src", "cli", "main.ts"),
    );
    const env: Record<string, string | undefined> = {
      ...process.env,
      LOCALAPPDATA: local,
      USERPROFILE: top,
      OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
      O2B_FORWARD_START_MS: "30000",
    };
    delete env["OPEN_SECOND_BRAIN_CONFIG"];
    delete env["XDG_CONFIG_HOME"];
    delete env["OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE"];
    const run = join(local, "open-second-brain", "run");
    const config = join(local, "open-second-brain", "config.yaml");
    const key = fnv1a64Hex(new TextEncoder().encode([root, VERSION, config, top].join("\0")));
    const read = (file: string): Frame[] => {
      const path = join(root, file);
      if (!existsSync(path)) return [];
      const whole = readFileSync(path, "utf8").split("\n").slice(0, -1);
      return whole.map((line) => JSON.parse(line) as Frame);
    };
    const commands = (): Command[] => read("commands.jsonl") as unknown as Command[];
    const made: Place = {
      root,
      env,
      run,
      address: join(run, `s-${key}.sock`),
      plan: (steps) => writeFileSync(join(root, "plan.json"), JSON.stringify(steps)),
      commands,
      starts: () => commands().filter((command) => command.serves),
      hellos: () => read("hellos.jsonl"),
      ends: () => read("ends.jsonl"),
    };
    places.push(made);
    return made;
  }

  function printed(at: Place, argv: readonly string[] = [], cwd = dirname(at.root)): string {
    const ran = Bun.spawnSync({
      cmd: [program, "--print-socket", at.root, process.execPath, "mcp", ...argv],
      env: at.env,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (ran.exitCode !== 0) throw new Error(ran.stderr.toString());
    return ran.stdout.toString();
  }

  function start(
    at: Pick<Place, "root" | "env">,
    argv: readonly string[] = [],
    options: {
      readonly cwd?: string;
      readonly env?: Record<string, string | undefined>;
      /** The limits of a job the host keeps its programs in. */
      readonly job?: number;
      /** The program itself, for a copy of it that lies elsewhere. */
      readonly program?: string;
      /** The runtime the program starts, for a copy of it that lies elsewhere. */
      readonly bun?: string;
    } = {},
  ): Session {
    const host =
      options.job === undefined
        ? []
        : [process.execPath, join(import.meta.dir, "forwarder-windows-in-job.ts"), options.job];
    const proc = Bun.spawn({
      cmd: [
        ...host.map(String),
        options.program ?? program,
        at.root,
        options.bun ?? process.execPath,
        "mcp",
        ...argv,
      ],
      env: { ...at.env, ...options.env },
      cwd: options.cwd ?? dirname(at.root),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const seen: Frame[] = [];
    const done = (async () => {
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of proc.stdout) {
        buffer += decoder.decode(chunk, { stream: true });
        const whole = buffer.split("\n");
        buffer = whole.pop() ?? "";
        for (const line of whole) seen.push(JSON.parse(line) as Frame);
      }
    })();
    const said = new Response(proc.stderr).text();
    const session: Session = {
      pid: proc.pid,
      send: (frame) => session.sendRaw(`${JSON.stringify(frame)}\n`),
      sendRaw(text) {
        void proc.stdin.write(text);
        void proc.stdin.flush();
      },
      async answer(id, ms = 20_000) {
        const of = (): Frame | undefined => seen.find((frame) => frame["id"] === id);
        if (!(await waitFor(() => of() !== undefined || proc.exitCode !== null, ms))) {
          throw new Error(`no answer to ${id}`);
        }
        await Promise.race([done, waitFor(() => of() !== undefined, 1000)]);
        const answer = of();
        if (answer === undefined)
          throw new Error(`ended without an answer to ${id}: ${await said}`);
        return answer;
      },
      frames: () => [...seen],
      async end() {
        await proc.stdin.end();
        return await session.exited;
      },
      exited: (async () => {
        const code = await proc.exited;
        await done;
        return code;
      })(),
      stderr: () => said,
      kill() {
        if (proc.exitCode === null) proc.kill("SIGKILL");
      },
    };
    sessions.push(session);
    return session;
  }

  return { mkTemp, place: newPlace, printed, start, built: () => program };
}
