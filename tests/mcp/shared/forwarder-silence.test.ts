/**
 * A shared process that is there and says nothing (stopped, or stuck in one
 * piece of work) keeps no session: a new one waits for its welcome within the
 * start budget, an open one asks whether the process is there and goes on with a
 * server of its own when nothing comes back. And a session that lost its
 * process reads the switch again before it joins or starts another one.
 */

import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";

import { loadSharedProtocol } from "../../../src/core/serving/index.ts";
import {
  alive,
  canShare,
  forwarderHarness,
  handshake,
  INIT,
  INITED,
  type Session,
  socketOf,
  statusOf,
  waitFor,
  whyNot,
} from "./fixtures/forwarder-sessions.ts";

const { ASK_BYTE, THERE_LINE } = await loadSharedProtocol();
const { mkTemp, runDir, startSession } = forwarderHarness();

type Env = Record<string, string | undefined>;

const ASK = String.fromCharCode(ASK_BYTE);
const NO_LONGER = "the shared server no longer answers; continuing with a server";

/** Long enough for a server of the session's own to start on a busy machine. */
const OWN_START_MS = 30_000;

test("the forwarder and the process mean the same question and the same reply", () => {
  const core = readFileSync(
    join(import.meta.dir, "../../../native/forward/forward-core.h"),
    "utf8",
  );
  const hex = (text: string): string => `x${text.charCodeAt(0).toString(16).padStart(2, "0")}`;
  expect(core).toContain(`#define ASK_LINE "\\${hex(ASK)}\\n"`);
  expect(core).toContain(`#define THERE_BYTE 0${hex(THERE_LINE)}`);
});

const reply = (id: unknown): string =>
  `${JSON.stringify({ jsonrpc: "2.0", id, result: { fake: 1 } })}\n`;

/** Listen on the socket of `env`; `onLine` gets each line after the hello of each connection. */
async function standIn(
  env: Env,
  onLine: (conn: Socket, line: string) => void,
  welcomes = true,
): Promise<{ readonly lines: string[]; close(): Promise<void> }> {
  const socket = socketOf(env);
  mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
  chmodSync(dirname(socket), 0o700);
  const lines: string[] = [];
  const open = new Set<Socket>();
  const server = createServer((conn) => {
    open.add(conn);
    let buffer = "";
    let greeted = false;
    conn.on("error", () => {});
    conn.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const whole = buffer.split("\n");
      buffer = whole.pop() ?? "";
      for (const line of whole) {
        lines.push(line);
        if (greeted) onLine(conn, line);
        else if (welcomes) conn.write('{"o2b_welcome":1}\n');
        greeted = true;
      }
    });
  });
  await new Promise<void>((ready) => server.listen(socket, () => ready()));
  return {
    lines,
    async close() {
      for (const conn of open) conn.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

const call = (id: string): object => ({ jsonrpc: "2.0", id, method: "tools/list" });

async function toolCount(session: Session, id: string): Promise<number> {
  session.send(call(id));
  const result = (await session.answer(id, OWN_START_MS))["result"] as { tools?: unknown[] };
  return (result.tools ?? []).length;
}

async function begin(session: Session): Promise<void> {
  session.send(INIT);
  expect((await session.answer(1, OWN_START_MS))["result"]).toBeDefined();
  session.send(INITED);
}

const errorText = async (session: Session, id: string): Promise<string> => {
  const error = (await session.answer(id, OWN_START_MS))["error"] as Record<string, unknown>;
  expect(error["code"]).toBe(-32603);
  return String(error["message"]);
};

/** The process that serves the sessions of `env`. */
async function sharedPid(env: Env): Promise<number> {
  const pid = Number((await statusOf(socketOf(env)))?.["pid"]);
  expect(pid).toBeGreaterThan(0);
  return pid;
}

describe.skipIf(!canShare)(`a shared process that says nothing${whyNot}`, () => {
  test(
    "to a new session: the wait for the welcome ends with the start budget",
    async () => {
      const { env } = runDir();
      const fake = await standIn(env, () => {}, false);
      try {
        const began = Date.now();
        const session = startSession({ ...env, O2B_FORWARD_START_MS: "1000" });
        await begin(session);
        // The wait of its own that the welcome once had was ten seconds.
        expect(Date.now() - began).toBeLessThan(9500);
        expect(fake.lines).toHaveLength(1);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("did not answer the hello");
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "to a new session whose hello does not fit into the socket: the same",
    async () => {
      const { env } = runDir();
      const first = startSession(env);
      await begin(first);
      const pid = await sharedPid(env);
      const large = Object.fromEntries(
        [1, 2, 3, 4].map((n) => [`LARGE_${n}`, "x".repeat(120_000)]),
      );
      process.kill(pid, "SIGSTOP");
      try {
        const session = startSession({ ...env, ...large, O2B_FORWARD_START_MS: "1000" });
        await begin(session);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("did not answer the hello");
      } finally {
        process.kill(pid, "SIGCONT");
      }
      expect(await first.end()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test(
    "to an open session: one error for the call, a server of its own for the next, nothing sent twice",
    async () => {
      const { env } = runDir();
      const fake = await standIn(env, (conn, line) => {
        if (line.includes('"initialize"')) conn.write(reply(1));
      });
      try {
        const session = startSession({ ...env, O2B_FORWARD_ASK_MS: "200" });
        await begin(session);
        session.send(call("held"));
        expect(await errorText(session, "held")).toContain("may have been carried out");
        expect(await toolCount(session, "next")).toBeGreaterThan(0);
        expect(fake.lines.slice(3)).toEqual([JSON.stringify(call("held")), ASK]);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain(NO_LONGER);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "because it is stopped, to a line larger than the socket takes: the same, and it serves others later",
    async () => {
      const { env } = runDir();
      const session = startSession({ ...env, O2B_FORWARD_ASK_MS: "200" });
      await begin(session);
      const pid = await sharedPid(env);
      process.kill(pid, "SIGSTOP");
      try {
        const params = { x: "x".repeat(3_000_000) };
        session.send({ jsonrpc: "2.0", id: "large", method: "ping", params });
        expect(await errorText(session, "large")).toContain("may have been carried out");
        expect(await toolCount(session, "next")).toBeGreaterThan(0);
      } finally {
        process.kill(pid, "SIGCONT");
      }
      const other = startSession(env);
      await handshake(other);
      expect(await sharedPid(env)).toBe(pid);
      expect(await other.end()).toBe(0);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain(NO_LONGER);
    },
    { timeout: 60_000 },
  );

  test(
    "but is there when asked: a long call is waited for, and the host reads nothing of it",
    async () => {
      const { env } = runDir();
      let asked = 0;
      const fake = await standIn(env, (conn, line) => {
        if (line === ASK) {
          asked += 1;
          conn.write(asked === 12 ? `${THERE_LINE}${reply("long")}` : THERE_LINE);
        } else if (line.includes('"initialize"')) conn.write(reply(1));
      });
      try {
        const session = startSession({ ...env, O2B_FORWARD_ASK_MS: "200" });
        await begin(session);
        // An idle session asks nothing.
        await Bun.sleep(1500);
        expect(asked).toBe(0);
        session.send(call("long"));
        // Twelve questions take longer than the spans after which silence is a loss.
        expect((await session.answer("long", OWN_START_MS))["result"]).toEqual({ fake: 1 });
        expect(session.lines()).toHaveLength(2);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toBe("");
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test(
    "and ends: its silence is not counted against the next one",
    async () => {
      const { env } = runDir();
      const [first, asked] = [new Set<Socket>(), new Map<Socket, number>()];
      const late: { conn: Socket; id: unknown }[] = [];
      const fake = await standIn(env, (conn, line) => {
        if (first.size === 0) first.add(conn);
        if (line === ASK) {
          const times = (asked.get(conn) ?? 0) + 1;
          asked.set(conn, times);
          if (first.has(conn)) return;
          conn.write(THERE_LINE);
          // Busy for three questions, and there all the time.
          if (times === 3) for (const one of late.splice(0)) one.conn.write(reply(one.id));
          return;
        }
        const id = (JSON.parse(line) as { id?: unknown }).id;
        if (line.includes('"initialize"')) conn.write(reply(1));
        else if (id === "held") conn.pause();
        else if (id !== undefined) late.push({ conn, id });
      });
      try {
        const session = startSession({ ...env, O2B_FORWARD_ASK_MS: "400" });
        await begin(session);
        session.send(call("held"));
        // Three of the five spans after which a silent process is given up.
        await Bun.sleep(1400);
        const ids = Array.from({ length: 1000 }, (_, n) => `c${n}`);
        const pad = "x".repeat(1000);
        session.sendRaw(
          ids.map((id) => JSON.stringify({ ...call(id), params: { pad } })).join("\n"),
        );
        await Bun.sleep(200);
        for (const conn of first) conn.destroy();
        expect(await errorText(session, "held")).toContain("may have been carried out");
        const answers = await Promise.all(ids.map((id) => session.answer(id, OWN_START_MS)));
        // What the lost process took nothing of is served by the next one.
        expect(answers.filter((answer) => answer["result"] !== undefined).length).toBeGreaterThan(
          0,
        );
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toBe("");
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "and takes nothing: an answer it had written before is still read",
    async () => {
      const { env } = runDir();
      let held: Socket | null = null;
      const fake = await standIn(env, (conn, line) => {
        if (line.includes('"initialize"')) conn.write(reply(1));
        else if (line.includes('"held"')) {
          held = conn;
          conn.pause();
        }
      });
      try {
        const session = startSession({ ...env, O2B_FORWARD_ASK_MS: "400" });
        await begin(session);
        session.send(call("held"));
        expect(await waitFor(() => held !== null, 5000)).toBe(true);
        session.send({ ...call("large"), params: { x: "x".repeat(3_000_000) } });
        // The session is in its send by now, and reads nothing meanwhile.
        await Bun.sleep(400);
        held!.write(reply("held"));
        expect((await session.answer("held", OWN_START_MS))["result"]).toEqual({ fake: 1 });
        expect(await errorText(session, "large")).toContain("may have been carried out");
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain(NO_LONGER);
      } finally {
        await fake.close();
      }
    },
    { timeout: 60_000 },
  );

  test.skipIf(process.platform !== "linux")(
    "to a last line without an end, after which the input is closed: the session ends",
    async () => {
      const { env } = runDir();
      const fake = await standIn(env, (conn, line) => {
        if (line.includes('"initialize"')) conn.write(reply(1));
        else conn.pause();
      });
      try {
        const session = startSession({ ...env, O2B_FORWARD_ASK_MS: "200" });
        await begin(session);
        const last = { ...call("last"), params: { x: "x".repeat(3_000_000) } };
        expect(await session.end(JSON.stringify(last))).toBe(0);
        expect(await errorText(session, "last")).toContain("may have been carried out");
      } finally {
        await fake.close();
      }
    },
    { timeout: 20_000 },
  );
});

describe.skipIf(!canShare)(
  `the switch, read again by a session that lost its process${whyNot}`,
  () => {
    test.each([
      ["the setting says off by now: a server of its own", undefined, false],
      ["the variable of the session says on: it is shared again", "on", true],
    ])(
      "%s",
      async (_, variable, sharedAgain) => {
        const { env: base } = runDir();
        const config = join(mkTemp("o2b-switch-"), "config.yaml");
        writeFileSync(config, "mcp_shared_server: on\n");
        const env = {
          ...base,
          OPEN_SECOND_BRAIN_CONFIG: config,
          OPEN_SECOND_BRAIN_SHARED_SERVER: variable,
        };
        const session = startSession(env);
        const tools = await handshake(session);
        const pid = await sharedPid(env);
        writeFileSync(config, "mcp_shared_server: off\n");
        process.kill(pid, "SIGKILL");
        expect(await waitFor(() => !alive(pid), 5000)).toBe(true);
        expect(await toolCount(session, "after")).toBe(tools);
        expect((await statusOf(socketOf(env))) !== null).toBe(sharedAgain);
        expect(await session.end()).toBe(0);
        const said = await session.stderr();
        if (sharedAgain) expect(said).toBe("");
        else expect(said).toContain("the shared server is switched off; continuing with a server");
      },
      { timeout: 60_000 },
    );
  },
);
