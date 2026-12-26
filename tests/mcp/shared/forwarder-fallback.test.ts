/**
 * A session outlives a shared process that keeps failing: after its fourth
 * loss, and when a shared process welcomes it and does not answer the
 * replayed handshake, the native forwarder goes on with a server of the
 * session's own, tells it once and never returns to the shared process
 * (`openspec` capability `shared-session-recovery`).
 *
 * Real shared processes where a crash is meant; elsewhere a stand-in on the
 * same socket, which can stay silent or hang up at an exact moment.
 */

import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";

import {
  loadSharedLock,
  pathsBeside,
  SHARED_GC_TIMER_ENV,
  SHARED_STAND_IN_ENV,
} from "../../../src/core/serving/index.ts";
import {
  alive,
  BUN,
  canShare,
  forwarderHarness,
  handshake,
  INIT,
  INITED,
  type Session,
  sharedPidsUnder,
  socketOf,
  statusOf,
  waitFor,
  whyNot,
} from "./fixtures/forwarder-sessions.ts";
import { trapFolder } from "../../helpers/trapped-folder.ts";

const { mkTemp, runDir, startSession } = forwarderHarness();

/** What the forwarder says when a session goes over to a server of its own. */
const OWN_SERVER_NOTE = "continuing with a server of this session's own";

/** What a stand-in says when it refuses a session. */
const REFUSAL = "this stand-in serves another installation";

type Frame = Record<string, unknown>;

/** One connection a stand-in took: its socket and the lines it read. */
interface Taken {
  readonly conn: Socket;
  readonly lines: string[];
}

/**
 * A stand-in for the shared process on `socket`: it welcomes every hello
 * and hands each later line to `onLine`; without one it answers requests.
 * The connection number `refusedFrom` and those after it are refused.
 */
async function standIn(
  socket: string,
  onLine: (taken: Taken, frame: Frame, nth: number) => void = reply,
  refusedFrom = Number.POSITIVE_INFINITY,
): Promise<{ readonly taken: Taken[]; close(): Promise<void> }> {
  mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
  chmodSync(dirname(socket), 0o700);
  const taken: Taken[] = [];
  const server = createServer((conn) => {
    const entry: Taken = { conn, lines: [] };
    const nth = taken.push(entry);
    let buffer = "";
    conn.on("error", () => {});
    conn.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const whole = buffer.split("\n");
      buffer = whole.pop() ?? "";
      for (const line of whole) {
        entry.lines.push(line);
        const frame = JSON.parse(line) as Frame;
        if (frame["o2b_hello"] === 1 && nth >= refusedFrom) {
          conn.end(`${JSON.stringify({ o2b_refused: "launch", message: REFUSAL })}\n`);
        } else if (frame["o2b_hello"] === 1) conn.write('{"o2b_welcome":1}\n');
        else onLine(entry, frame, nth);
      }
    });
  });
  await new Promise<void>((ready) => server.listen(socket, () => ready()));
  return {
    taken,
    async close() {
      for (const entry of taken) entry.conn.destroy();
      if (server.listening) await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/** Answer one request as a server would. */
function reply(taken: Taken, frame: Frame): void {
  if (frame["id"] === undefined) return;
  taken.conn.write(`${JSON.stringify({ jsonrpc: "2.0", id: frame["id"], result: { ok: 1 } })}\n`);
}

const methodsOf = (taken: Taken | undefined): string[] =>
  (taken?.lines ?? []).map((line) => String((JSON.parse(line) as Frame)["method"] ?? "(hello)"));

const call = (id: number | string): Frame => ({ jsonrpc: "2.0", id, method: "tools/list" });

/** The number of tools `tools/list` names; a stand-in's answer has none. */
async function toolCount(session: Session, id: number | string, ms = 30_000): Promise<number> {
  session.send(call(id));
  const answer = await session.answer(id, ms);
  return ((answer["result"] as { tools?: unknown[] } | undefined)?.tools ?? []).length;
}

/** Every line the session read is a protocol frame, and no id was answered twice. */
function expectCleanFrames(session: Session): void {
  const frames = session.lines().map((line) => JSON.parse(line) as Frame);
  expect(frames.filter((frame) => frame["jsonrpc"] !== "2.0")).toEqual([]);
  const ids = frames.map((frame) => frame["id"]).filter((id) => id !== undefined);
  expect(ids).toEqual([...new Set(ids)]);
}

/** How often `text` names the move to a server of the session's own. */
const told = (text: string): number => text.split(OWN_SERVER_NOTE).length - 1;

/** The child processes of `pid`. */
function childrenOf(pid: number): number[] {
  const listed = Bun.spawnSync({ cmd: ["ps", "-A", "-o", "pid=,ppid="], stdout: "pipe" });
  return listed.stdout
    .toString()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([, parent]) => parent === pid)
    .map(([child]) => child as number);
}

/** Kill the shared process that serves on `socket`; its pid. */
async function killShared(socket: string): Promise<number> {
  const pid = Number((await statusOf(socket))?.["pid"]);
  expect(pid).toBeGreaterThan(0);
  process.kill(pid, "SIGKILL");
  expect(await waitFor(() => !alive(pid), 5000)).toBe(true);
  return pid;
}

/** A session that lost its stand-in four times, answered once before each loss. */
async function loseFourTimes(session: Session, taken: readonly Taken[]): Promise<void> {
  session.send(INIT);
  await session.answer(1);
  session.send(INITED);
  for (let loss = 1; loss <= 4; loss += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one loss after the other
    expect(await waitFor(() => taken.length === loss, 10_000)).toBe(true);
    session.send(call(`before-${loss}`));
    // oxlint-disable-next-line no-await-in-loop
    expect((await session.answer(`before-${loss}`))["result"]).toEqual({ ok: 1 });
    taken[loss - 1]!.conn.destroy();
  }
}

describe.skipIf(!canShare)(`a session outlives a failing shared process${whyNot}`, () => {
  test(
    "after three crashes a shared process serves it, after the fourth a server of its own, and other sessions share as before",
    async () => {
      const { run, env } = runDir();
      const socket = socketOf(env);
      const cwd = mkTemp("o2b-forward-trap-");
      const ran = trapFolder(cwd);
      const session = startSession(env, [], { cwd });
      const tools = await handshake(session);
      const seen = new Set<number>();
      for (let loss = 1; loss <= 3; loss += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one crash after the other
        seen.add(await killShared(socket));
        // oxlint-disable-next-line no-await-in-loop
        expect(await toolCount(session, `after-${loss}`)).toBe(tools);
        // oxlint-disable-next-line no-await-in-loop
        expect((await statusOf(socket))?.["connections"]).toHaveLength(1);
        expect(childrenOf(session.pid)).toEqual([]);
      }
      seen.add(await killShared(socket));
      expect(seen.size).toBe(4);
      expect(await toolCount(session, "after-4")).toBe(tools);
      expect(await statusOf(socket)).toBeNull();
      // Neither the shared processes nor the server of its own ran what lies in the folder.
      expect(ran()).toBe(false);

      // The ordinary server of a session: nothing of a shared process in how
      // it was started, and the lock of the shared process is free.
      const own = childrenOf(session.pid);
      expect(own).toHaveLength(1);
      expect(sharedPidsUnder(run)).toEqual([]);
      if (process.platform === "linux") {
        const words = readFileSync(`/proc/${own[0]}/cmdline`, "utf8").split("\0").filter(Boolean);
        expect(words.slice(-1)).toEqual(["mcp"]);
        const names = readFileSync(`/proc/${own[0]}/environ`, "utf8")
          .split("\0")
          .map((entry) => entry.slice(0, entry.indexOf("=")));
        expect(names).not.toContain(SHARED_STAND_IN_ENV);
        expect(names).not.toContain(SHARED_GC_TIMER_ENV);
      }
      const { takeSharedLock } = await loadSharedLock();
      const free = await takeSharedLock(pathsBeside(socket).lock);
      if (free.kind !== "taken") throw new Error(`the lock is ${free.kind}`);
      free.release();

      // Another session starts the shared process, which alone holds the
      // lock and the socket while the first one stays with its own server.
      const other = startSession(env);
      expect(await handshake(other)).toBe(tools);
      const status = await statusOf(socket);
      expect(status?.["connections"]).toHaveLength(1);
      expect(await takeSharedLock(pathsBeside(socket).lock)).toEqual({ kind: "held" });
      if (process.platform === "linux") {
        expect(sharedPidsUnder(run)).toEqual([Number(status?.["pid"])]);
      }
      expect(await toolCount(session, "beside")).toBe(tools);
      expect(childrenOf(session.pid)).toEqual(own);
      expect((await statusOf(socket))?.["served_total"]).toBe(1);

      expectCleanFrames(session);
      expect(await session.end()).toBe(0);
      expect(await waitFor(() => !alive(own[0]!), 5000)).toBe(true);
      expect(told(await session.stderr())).toBe(1);
      expect(await other.end()).toBe(0);
      expect(told(await other.stderr())).toBe(0);
    },
    { timeout: 120_000 },
  );

  test(
    "a call in flight at the fourth loss gets one error, which claims nothing about its effect, and is not sent again",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env), (taken, frame) => {
        if (!String(frame["id"]).startsWith("held")) reply(taken, frame);
      });
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        for (let loss = 1; loss <= 4; loss += 1) {
          // oxlint-disable-next-line no-await-in-loop -- one loss after the other
          expect(await waitFor(() => fake.taken.length === loss, 10_000)).toBe(true);
          const taken = fake.taken[loss - 1]!;
          session.send(call(`held-${loss}`));
          // oxlint-disable-next-line no-await-in-loop
          expect(await waitFor(() => taken.lines.at(-1)?.includes("held") === true, 10_000)).toBe(
            true,
          );
          taken.conn.destroy();
          // oxlint-disable-next-line no-await-in-loop
          const error = (await session.answer(`held-${loss}`))["error"] as Frame;
          expect(error["code"]).toBe(-32603);
          expect(String(error["message"])).toContain("send it again");
          expect(String(error["message"])).toContain("may have been carried out");
          expect(String(error["message"])).not.toContain("not completed");
        }
        expect(await toolCount(session, "after")).toBeGreaterThan(0);
        const sent = fake.taken.flatMap((taken) => taken.lines).filter((l) => l.includes("held"));
        expect(sent).toHaveLength(4);
        expect(fake.taken).toHaveLength(4);
        expectCleanFrames(session);
        expect(await session.end()).toBe(0);
        expect(told(await session.stderr())).toBe(1);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a shared process that hangs up after every welcome: the session goes on with a server of its own",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env), (taken, frame, nth) => {
        if (nth === 1) reply(taken, frame);
        else taken.conn.destroy();
      });
      try {
        const session = startSession({ ...env, O2B_FORWARD_START_MS: "300" });
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        fake.taken[0]!.conn.destroy();
        expect(await toolCount(session, 3)).toBeGreaterThan(0);
        expectCleanFrames(session);
        expect(await session.end()).toBe(0);
        expect(told(await session.stderr())).toBe(1);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a shared process that refuses the session after a loss: the move to a server of its own names the refusal",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env), reply, 2);
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        fake.taken[0]!.conn.destroy();
        expect(await toolCount(session, 3)).toBeGreaterThan(0);
        expect(await session.end()).toBe(0);
        const said = await session.stderr();
        expect(told(said)).toBe(1);
        expect(said).toContain(REFUSAL);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a call in flight when the host closes its input gets an error that says the session ends",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env), (taken, frame) => {
        if (frame["id"] !== "held") reply(taken, frame);
      });
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        session.send(call("held"));
        const holds = () => fake.taken[0]!.lines.at(-1)?.includes("held") === true;
        expect(await waitFor(holds, 10_000)).toBe(true);
        const ended = session.end();
        // The end of the input reaches the server first; only then is this loss the end.
        expect(await waitFor(() => fake.taken[0]!.conn.readableEnded, 10_000)).toBe(true);
        fake.taken[0]!.conn.destroy();
        const error = (await session.answer("held"))["error"] as Frame;
        expect(String(error["message"])).toContain("the session ends");
        expect(String(error["message"])).not.toContain("the session continues");
        expect(await ended).toBe(0);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  // The forwarder waits ten seconds for the answer to the replayed handshake.
  test(
    "a shared process that welcomes the session and stays silent: a server of its own answers the next call",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env), (taken, frame, nth) => {
        if (nth === 1) reply(taken, frame);
      });
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        fake.taken[0]!.conn.destroy();
        expect(await toolCount(session, 3, 75_000)).toBeGreaterThan(0);
        // The silent process got the handshake and no call, and is let go.
        expect(fake.taken).toHaveLength(2);
        expect(methodsOf(fake.taken[1])).toEqual(["(hello)", "initialize"]);
        expect(await waitFor(() => fake.taken[1]!.conn.readableEnded, 5000)).toBe(true);
        expectCleanFrames(session);
        expect(await session.end()).toBe(0);
        expect(told(await session.stderr())).toBe(1);
      } finally {
        await fake.close();
      }
    },
    { timeout: 100_000 },
  );

  test(
    "a host that closes its input while a silent shared process is waited for ends the session at once",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env), (taken, frame, nth) => {
        if (nth === 1) reply(taken, frame);
      });
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        expect(await waitFor(() => fake.taken[0]!.lines.length === 3, 5000)).toBe(true);
        fake.taken[0]!.conn.destroy();
        expect(await waitFor(() => fake.taken[1]?.lines.length === 2, 10_000)).toBe(true);
        const ended = await Promise.race([session.end(), Bun.sleep(15_000)]);
        expect(ended).toBe(0);
        expect(await session.stderr()).toBe("");
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a host that closes its input right after the fourth loss ends the session cleanly",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env));
      try {
        const session = startSession(env);
        await loseFourTimes(session, fake.taken);
        // The server of its own is there before the input closes, and gone after.
        let own: number[] = [];
        const started = () => (own = childrenOf(session.pid)).length === 1;
        expect(await waitFor(started, 10_000)).toBe(true);
        expect(await session.end()).toBe(0);
        expect(await waitFor(() => !alive(own[0]!), 5000)).toBe(true);
        expectCleanFrames(session);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a frame the server sends before it answers the replayed handshake reaches the session, the answer does not",
    async () => {
      const { env } = runDir();
      const notice = { jsonrpc: "2.0", method: "notifications/message", params: { data: "early" } };
      const fake = await standIn(socketOf(env), (taken, frame, nth) => {
        if (nth === 2 && frame["method"] === "initialize") {
          taken.conn.write(`${JSON.stringify(notice)}\n`);
        }
        reply(taken, frame);
      });
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        fake.taken[0]!.conn.destroy();
        session.send(call(3));
        expect((await session.answer(3))["result"]).toEqual({ ok: 1 });
        expect(session.lines().filter((line) => line.includes("early"))).toHaveLength(1);
        expectCleanFrames(session);
        expect(await session.end()).toBe(0);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "calls the lost server never took go to the next one: each call is answered once, and none that got an error is sent again",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env));
      try {
        const session = startSession(env);
        session.send(INIT);
        await session.answer(1);
        session.send(INITED);
        expect(await waitFor(() => fake.taken[0]!.lines.length === 3, 5000)).toBe(true);
        // A server that stopped reading: its socket fills in the middle of the calls.
        fake.taken[0]!.conn.pause();
        const pad = "x".repeat(300);
        const ids = Array.from({ length: 6000 }, (_, i) => `many-${i}`);
        for (const id of ids) session.send({ ...call(id), params: { pad } });
        await Bun.sleep(500);
        fake.taken[0]!.conn.destroy();
        const answers = await Promise.all(ids.map((id) => session.answer(id, 30_000)));
        const failed = ids.filter((_, i) => answers[i]!["error"] !== undefined);
        expect(failed.length).toBeGreaterThan(0);
        expect(failed.length).toBeLessThan(ids.length);
        const next = new Set(
          fake.taken[1]!.lines.map((line) => (JSON.parse(line) as Frame)["id"] as string),
        );
        expect(failed.filter((id) => next.has(id))).toEqual([]);
        expect(ids.filter((id) => next.has(id)).length).toBe(ids.length - failed.length);
        expectCleanFrames(session);
        expect(await session.end()).toBe(0);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "the end of its own server ends the session: the call in flight gets one error, and the exit code is 1",
    async () => {
      const { env } = runDir();
      const fake = await standIn(socketOf(env));
      try {
        const session = startSession(env);
        await loseFourTimes(session, fake.taken);
        expect(await toolCount(session, "own")).toBeGreaterThan(0);
        const own = childrenOf(session.pid);
        expect(own).toHaveLength(1);
        process.kill(own[0]!, "SIGSTOP");
        session.send(call("held"));
        await Bun.sleep(200);
        process.kill(own[0]!, "SIGKILL");
        const error = (await session.answer("held"))["error"] as Frame;
        expect(error["code"]).toBe(-32603);
        expect(String(error["message"])).not.toContain("continues");
        const text = await session.stderr();
        expect(text).toContain("ending this session");
        expect(told(text)).toBe(1);
        expect(await session.end()).toBe(1);
        // It never went back: the listening stand-in took no fifth connection.
        expect(fake.taken).toHaveLength(4);
        expectCleanFrames(session);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "a server of its own that cannot be started ends the session with a line that names it",
    async () => {
      const { env } = runDir();
      const bun = join(mkTemp("o2b-forward-bun-"), "bun");
      symlinkSync(BUN, bun);
      const fake = await standIn(socketOf(env));
      try {
        const session = startSession(env, [], { bun });
        unlinkSync(bun);
        await loseFourTimes(session, fake.taken);
        const text = await session.stderr();
        expect(text).toContain("cannot run bun");
        expect(text).toContain("the server of this session's own ended; ending this session");
        expect(await session.end()).toBe(1);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );
});
