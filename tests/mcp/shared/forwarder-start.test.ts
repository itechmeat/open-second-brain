/**
 * How the native forwarder starts the shared process, and what it makes of
 * a start that fails: it learns how the process it started ended, starts
 * another one where that can help, and runs a server of the session's own at
 * once where it cannot (`docs/mcp.md` "Shared server").
 *
 * The starts are real; the runtime they go through is a script that counts
 * them and lets the first ones fail in the way a test names.
 */

import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";

import { SHARED_NO_PLACE_EXIT, SHARED_NOT_SERVED_EXIT } from "../../../src/cli/mcp-shared.ts";
import { pathsBeside } from "../../../src/core/serving/index.ts";
import {
  BUN,
  canRun,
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

const { mkTemp, runDir, startSession } = forwarderHarness();

/** The program that changes a limit of a running process, where the system has one. */
const LIMIT = Bun.which("prlimit");

/** A start budget no test means to use up: an answer in half of it did not wait for its end. */
const LONG_BUDGET_MS = 30_000;

/**
 * A runtime whose starts of a shared process fail: the first `times` of them
 * run `how`, a line of shell, and every other start is the real one.
 */
function failingStarts(times: number, how: string): { bun: string; starts: () => number } {
  const dir = mkTemp("o2b-forward-bun-");
  const bun = join(dir, "bun");
  const count = join(dir, "starts");
  writeFileSync(
    bun,
    [
      "#!/bin/sh",
      'case "$*" in',
      '  *" shared serve "*)',
      `    echo start >> '${count}'`,
      `    if [ "$(wc -l < '${count}')" -le ${times} ]; then ${how}; fi ;;`,
      "esac",
      `exec '${BUN}' "$@"`,
      "",
    ].join("\n"),
  );
  chmodSync(bun, 0o755);
  return {
    bun,
    starts: () => (existsSync(count) ? readFileSync(count, "utf8").split("\n").length - 1 : 0),
  };
}

/** The connections of the shared process of `env`, `null` when none answers. */
async function shared(env: Record<string, string | undefined>): Promise<number | null> {
  const status = await statusOf(socketOf(env));
  return status === null ? null : (status["connections"] as unknown[]).length;
}

async function answered(session: Session, ms: number): Promise<void> {
  session.send(INIT);
  expect((await session.answer(1, ms))["result"]).toBeDefined();
}

test("the forwarder reads the exit codes the shared process ends with", () => {
  const source = readFileSync(
    join(import.meta.dir, "../../../native/forward/forward-core.h"),
    "utf8",
  );
  const code = (name: string) => Number(new RegExp(`#define ${name} (\\d+)`).exec(source)?.[1]);
  expect(code("CANNOT_SHARE")).toBe(SHARED_NOT_SERVED_EXIT);
  expect(code("NO_PLACE")).toBe(SHARED_NO_PLACE_EXIT);
});

describe.skipIf(!canShare)(`a start of the shared process that fails${whyNot}`, () => {
  test(
    "it says that this machine cannot share: a server of the session's own at once, and no second start",
    async () => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(9, "exit 2");
      const session = startSession({ ...env, O2B_FORWARD_START_MS: String(LONG_BUDGET_MS) }, [], {
        bun,
      });
      await answered(session, LONG_BUDGET_MS / 2);
      expect(starts()).toBe(1);
      expect(await shared(env)).toBeNull();
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("cannot serve on this machine");
    },
    { timeout: 60_000 },
  );

  test(
    "the same from a host that ignores the end of its children, which the system passes on",
    async () => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(9, "exit 2");
      const session = startSession({ ...env, O2B_FORWARD_START_MS: String(LONG_BUDGET_MS) }, [], {
        bun,
        through: ["bash", "-c", `trap '' CHLD; exec "$0" "$@"`],
      });
      await answered(session, LONG_BUDGET_MS / 3);
      expect(starts()).toBe(1);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("cannot serve on this machine");
    },
    { timeout: 60_000 },
  );

  test.each([
    ["it found its place taken by a process that is gone by now", "exit 0"],
    ["it waited in vain for its place", "exit 3"],
    ["it was killed", "kill -9 $$"],
  ])(
    "%s: another one is started, and the session is shared",
    async (_, how) => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(1, how);
      const session = startSession({ ...env, O2B_FORWARD_START_MS: String(LONG_BUDGET_MS) }, [], {
        bun,
      });
      await answered(session, LONG_BUDGET_MS / 2);
      expect(starts()).toBe(2);
      expect(await shared(env)).toBe(1);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    },
    { timeout: 60_000 },
  );

  test(
    "it is killed twice: a server of the session's own, before the time is up",
    async () => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(9, "kill -9 $$");
      const session = startSession({ ...env, O2B_FORWARD_START_MS: String(LONG_BUDGET_MS) }, [], {
        bun,
      });
      await answered(session, LONG_BUDGET_MS / 2);
      expect(starts()).toBe(2);
      expect(await shared(env)).toBeNull();
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("ended twice before it served");
    },
    { timeout: 60_000 },
  );

  test(
    "it neither ends nor answers: after half of the time one more is started, and the session is shared",
    async () => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(1, "exec sleep 20");
      const session = startSession({ ...env, O2B_FORWARD_START_MS: "12000" }, [], { bun });
      await answered(session, 20_000);
      expect(starts()).toBe(2);
      expect(await shared(env)).toBe(1);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    },
    { timeout: 60_000 },
  );

  test.skipIf(LIMIT === null)(
    "a second start that fails does not give up the first, which answers later",
    async () => {
      const { env } = runDir();
      // The first start begins to serve after half of the time.
      const { bun, starts } = failingStarts(1, "sleep 5.5");
      const session = startSession({ ...env, O2B_FORWARD_START_MS: "10000" }, [], { bun });
      session.send(INIT);
      expect(await waitFor(() => starts() === 1, 5000)).toBe(true);
      // Room for one more descriptor: enough to look at the address, not to start a process.
      const limited = Bun.spawnSync([LIMIT!, "--nofile=6:", "--pid", String(session.pid)]);
      expect(limited.exitCode).toBe(0);
      expect((await session.answer(1, 20_000))["result"]).toBeDefined();
      expect(starts()).toBe(1);
      expect(await shared(env)).toBe(1);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    },
    { timeout: 60_000 },
  );

  test(
    "a log that begins anew keeps what another process adds to it",
    async () => {
      const { env } = runDir();
      const log = pathsBeside(socketOf(env)).log;
      mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
      writeFileSync(log, Buffer.alloc(4 * 1024 * 1024 + 1, "x"));
      const { bun } = failingStarts(
        9,
        `echo first >&2; echo another >> '${log}'; echo second >&2; exit 2`,
      );
      const session = startSession(env, [], { bun });
      await answered(session, 15_000);
      expect(await session.end()).toBe(0);
      expect(readFileSync(log, "utf8")).toBe("first\nanother\nsecond\n");
    },
    { timeout: 60_000 },
  );
});

/** Listen on the socket of `env`, answer the hellos by `says` in turn, the last one for good. */
async function answers(
  env: Record<string, string | undefined>,
  says: readonly object[],
): Promise<{ hellos: () => number; close: () => Promise<void> }> {
  const socket = socketOf(env);
  mkdirSync(dirname(socket), { recursive: true, mode: 0o700 });
  chmodSync(dirname(socket), 0o700);
  let hellos = 0;
  const open = new Set<{ destroy(): void }>();
  const server = createServer((conn) => {
    open.add(conn);
    let buffer = "";
    let welcomed = false;
    conn.on("error", () => {});
    conn.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const whole = buffer.split("\n");
      buffer = whole.pop() ?? "";
      for (const line of whole) {
        if (!welcomed) {
          const say = says[Math.min(hellos, says.length - 1)]!;
          hellos += 1;
          welcomed = "o2b_welcome" in say;
          if (welcomed) conn.write(`${JSON.stringify(say)}\n`);
          else conn.end(`${JSON.stringify(say)}\n`);
          continue;
        }
        const frame = JSON.parse(line) as { id?: unknown; method?: unknown };
        if (frame.method === "lose") conn.destroy();
        else if (frame.id !== undefined) {
          conn.write(`${JSON.stringify({ jsonrpc: "2.0", id: frame.id, result: { fake: 1 } })}\n`);
        }
      }
    });
  });
  await new Promise<void>((ready) => server.listen(socket, () => ready()));
  return {
    hellos: () => hellos,
    async close() {
      for (const conn of open) conn.destroy();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

const WELCOME = { o2b_welcome: 1 };

describe.skipIf(!canShare)(`a process that is there${whyNot}`, () => {
  test("it refuses because it is ending: the session asks again, and is shared", async () => {
    const { env } = runDir();
    const draining = { o2b_refused: "draining", message: "the shared server is draining" };
    const fake = await answers(env, [draining, draining, WELCOME]);
    try {
      const session = startSession(env);
      session.send(INIT);
      expect((await session.answer(1))["result"]).toEqual({ fake: 1 });
      expect(fake.hellos()).toBe(3);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    } finally {
      await fake.close();
    }
  });

  test("losses far apart do not add up: a connection that lasted begins the count again", async () => {
    const { env } = runDir();
    const fake = await answers(env, [WELCOME]);
    try {
      const session = startSession({ ...env, O2B_FORWARD_STEADY_MS: "100" });
      session.send(INIT);
      await session.answer(1);
      session.send(INITED);
      for (let loss = 1; loss <= 6; loss += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one loss after the other
        await Bun.sleep(150);
        session.send({ jsonrpc: "2.0", method: "lose" });
        // oxlint-disable-next-line no-await-in-loop
        expect(await waitFor(() => fake.hellos() === loss + 1, 10_000)).toBe(true);
      }
      session.send({ jsonrpc: "2.0", id: "after", method: "tools/list" });
      expect((await session.answer("after"))["result"]).toEqual({ fake: 1 });
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    } finally {
      await fake.close();
    }
  });
});

describe.skipIf(!canRun)("the machine setting mcp_shared_server", () => {
  const withSetting = (
    env: Record<string, string | undefined>,
    text: string | Buffer,
    word: string | undefined,
  ): Record<string, string | undefined> => {
    const config = join(mkTemp("o2b-forward-config-"), "config.yaml");
    writeFileSync(config, text);
    return {
      ...env,
      OPEN_SECOND_BRAIN_CONFIG: config,
      OPEN_SECOND_BRAIN_SHARED_SERVER: word,
    };
  };

  test(
    "off: a session that no variable switches on runs a server of its own, and nothing is started",
    async () => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(0, "true");
      const texts = ["mcp_shared_server: off\n", 'vault: "x"\r\n  mcp_shared_server : "NO"  \r\n'];
      for (const text of texts) {
        const session = startSession(withSetting(env, text, undefined), [], { bun });
        // oxlint-disable-next-line no-await-in-loop -- one session after the other
        expect(await handshake(session)).toBeGreaterThan(0);
        // oxlint-disable-next-line no-await-in-loop
        expect(await session.end()).toBe(0);
        // oxlint-disable-next-line no-await-in-loop
        expect(await session.stderr()).not.toContain("o2b mcp:");
      }
      expect(starts()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test(
    "in a file of two-byte characters: it cannot be read, so nothing is started",
    async () => {
      const { env } = runDir();
      const { bun, starts } = failingStarts(0, "true");
      const text = Buffer.from("\ufeffmcp_shared_server: off\n", "utf16le");
      const session = startSession(withSetting(env, text, undefined), [], { bun });
      // The server of its own refuses such a config.
      expect(await session.end()).toBe(1);
      expect(await session.stderr()).toContain("UTF-8");
      expect(starts()).toBe(0);
    },
    { timeout: 60_000 },
  );

  test.skipIf(!canShare).each([
    ["the variable says on", "mcp_shared_server: off\n", "on"],
    ["the last line of two counts", "mcp_shared_server: off\nmcp_shared_server: on\n", undefined],
    ["another word is no word", "mcp_shared_server: offline\n", undefined],
  ])(
    "%s: the session is shared",
    async (_, text, word) => {
      const { env } = runDir();
      const set = withSetting(env, text, word);
      const session = startSession(set);
      await answered(session, 15_000);
      expect(await shared(set)).toBe(1);
      expect(await session.end()).toBe(0);
    },
    { timeout: 60_000 },
  );
});
