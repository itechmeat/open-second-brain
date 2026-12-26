/**
 * What a session inherited from its host decides whether it is shared: the
 * first session's host starts the shared process, so a sandbox, a mask or a
 * limit of that host would hold for every later session, and a session in a
 * sandbox would act through a process outside it (`surroundingsProblem` in
 * `src/core/serving/shared/protocol.ts`).
 *
 * The comparison is asked by itself; the sessions are real ones of the native
 * forwarder, each started through a program that changes one inherited fact.
 */

import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { loadSharedProtocol } from "../../../src/core/serving/index.ts";
import {
  BUN,
  canRun,
  canShare,
  forwarderHarness,
  handshake,
  type Session,
  socketOf,
  statusOf,
  whyNotShared,
} from "./fixtures/forwarder-sessions.ts";

const { inheritedFacts, readSurroundings, surroundingsProblem } = await loadSharedProtocol();
const { mkTemp, runDir, startSession, binary } = forwarderHarness();

const FROM_THE_START = "running this session as a process of its own";

const same = (platform: string): Record<string, string> =>
  Object.fromEntries(Object.keys(inheritedFacts(platform)).map((name) => [name, `${name} 1`]));

describe("the comparison of what two processes inherited", () => {
  test.each(["linux", "darwin", "win32"])("equal facts are no problem on %s", (platform) => {
    expect(surroundingsProblem(same(platform), same(platform), platform)).toBeNull();
  });

  const facts = ["linux", "darwin", "win32"].flatMap((platform) =>
    Object.entries(inheritedFacts(platform)).map(
      ([name, words]) => [platform, name, words] as const,
    ),
  );
  test.each(facts)("on %s another value of %s is one, and is named", (platform, name, words) => {
    const other = { ...same(platform), [name]: "another" };
    expect(surroundingsProblem(other, same(platform), platform)).toContain(words);
    expect(surroundingsProblem(same(platform), other, platform)).toContain(words);
  });

  test("what cannot be read is different, also when neither side can read it", () => {
    const { mount: _, ...without } = same("linux");
    for (const unread of [{ ...without, mount: null }, { ...without, mount: "" }, without]) {
      expect(surroundingsProblem(unread, same("linux"), "linux")).toContain("the mount namespace");
      expect(surroundingsProblem(same("linux"), unread, "linux")).toContain("the mount namespace");
      expect(surroundingsProblem(unread, unread, "linux")).toContain("the mount namespace");
    }
  });

  test("a hello without facts, a server without them and a fact of one side alone are refused", () => {
    for (const none of [undefined, null, "text", [], {}]) {
      expect(surroundingsProblem(none, same("linux"), "linux")).toContain("the mount namespace");
    }
    expect(surroundingsProblem(same("linux"), null, "linux")).toContain("the mount namespace");
    const more = { ...same("linux"), extra: "1" };
    expect(surroundingsProblem(more, same("linux"), "linux")).toContain("extra");
    expect(surroundingsProblem(same("linux"), more, "linux")).toContain("extra");
  });

  test("a line that holds no facts is read as none", () => {
    for (const line of ["", "no json", "[]", "null", "1"]) {
      expect(readSurroundings(line)).toBeNull();
    }
    expect(readSurroundings('{"umask":"0022"}')).toEqual({ umask: "0022" });
  });
});

/** The refusals the shared process of `env` lists. */
async function refusals(env: Record<string, string | undefined>): Promise<string[]> {
  const status = await statusOf(socketOf(env));
  const listed = (status?.["refusals"] ?? []) as Array<{ reason: string; message: string }>;
  return listed.map((refusal) => `${refusal.reason}: ${refusal.message}`);
}

/** The sessions of the shared process of `env`, `null` without one. */
async function connections(env: Record<string, string | undefined>): Promise<number | null> {
  const status = await statusOf(socketOf(env));
  return status === null ? null : (status["connections"] as unknown[]).length;
}

async function endsWithOwnServer(session: Session): Promise<void> {
  expect(await session.end()).toBe(0);
  expect(await session.stderr()).toContain(FROM_THE_START);
}

/** Whether `words` start a program here: a sandbox may be missing, or forbidden to the user. */
const runs = (...words: string[]): boolean =>
  Bun.which(words[0]!) !== null &&
  Bun.spawnSync([...words, "true"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;

const READ_ONLY = ["bwrap", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"];
const NO_NETWORK = ["bwrap", "--dev-bind", "/", "/", "--unshare-net"];
const NO_NEW_RIGHTS = ["setpriv", "--no-new-privs"];

describe.skipIf(!canRun)(`sessions of hosts that hand down different things${whyNotShared}`, () => {
  // A container, for one: its system call filter cannot be read.
  test.skipIf(canShare)(
    "on a machine where none is shared each session has its own server, and no shared process starts",
    async () => {
      const { env } = runDir();
      const first = startSession(env);
      const tools = await handshake(first);
      const second = startSession(env);
      expect(await handshake(second)).toBe(tools);
      expect(await connections(env)).toBeNull();
      await endsWithOwnServer(first);
      await endsWithOwnServer(second);
    },
    { timeout: 60_000 },
  );

  test("the forwarder names the facts the server knows, the same at each start", () => {
    const read = (): string => Bun.spawnSync([binary(), "--surroundings"]).stdout.toString();
    expect(Object.keys(readSurroundings(read()) ?? {}).toSorted()).toEqual(
      Object.keys(inheritedFacts(process.platform)).toSorted(),
    );
    expect(read()).toBe(read());
  });

  test.skipIf(!canShare).each([
    ["the file creation mask", "umask 0000"],
    ["the resource limits", "ulimit -f 4000000"],
  ])(
    "%s of a second host differs: a server of its own, and the first host's session stays shared",
    async (words, change) => {
      const { env } = runDir();
      const first = startSession(env);
      const tools = await handshake(first);
      const second = startSession(env, [], {
        through: ["bash", "-c", `${change}; exec "$0" "$@"`],
      });
      expect(await handshake(second)).toBe(tools);
      expect(await connections(env)).toBe(1);
      const told = await refusals(env);
      expect(told).toHaveLength(1);
      expect(told[0]).toStartWith("environment: ");
      expect(told[0]).toContain(words);
      await endsWithOwnServer(second);

      const third = startSession(env);
      await handshake(third);
      expect(await connections(env)).toBe(2);
      expect(await first.end()).toBe(0);
      expect(await third.end()).toBe(0);
      expect(await third.stderr()).toBe("");
    },
    { timeout: 60_000 },
  );

  for (const [name, box, here] of [
    ["a ban on new privileges", NO_NEW_RIGHTS, runs(...NO_NEW_RIGHTS)],
    ["a read-only file system", READ_ONLY, runs(...READ_ONLY)],
    ["no network", NO_NETWORK, runs(...NO_NETWORK)],
  ] as const) {
    test.skipIf(!canShare || !here)(
      `a first host with ${name} starts no shared process, and the next ordinary session does`,
      async () => {
        const { env } = runDir();
        const cwd = mkTemp("o2b-boxed-");
        const boxed = startSession(env, [], { cwd, through: box });
        const tools = await handshake(boxed);
        expect(await connections(env)).toBeNull();
        const ordinary = startSession(env);
        expect(await handshake(ordinary)).toBe(tools);
        expect(await connections(env)).toBe(1);
        await endsWithOwnServer(boxed);

        // Beside the shared process it stays out of it too.
        const late = startSession(env, [], { cwd, through: box });
        await handshake(late);
        expect(await connections(env)).toBe(1);
        await endsWithOwnServer(late);
        expect(await ordinary.end()).toBe(0);
      },
      { timeout: 60_000 },
    );
  }

  test.skipIf(!canShare || process.platform !== "linux" || !runs("python3", "-c", ""))(
    "a signal that the first host blocked is not blocked in the shared process",
    async () => {
      const { env } = runDir();
      const session = startSession(env, [], {
        through: [
          "python3",
          "-c",
          "import os, signal, sys; signal.pthread_sigmask(signal.SIG_BLOCK, [signal.SIGTERM]); os.execv(sys.argv[1], sys.argv[1:])",
        ],
      });
      await handshake(session);
      const pid = Number((await statusOf(socketOf(env)))?.["pid"]);
      const status = await Bun.file(`/proc/${pid}/status`).text();
      expect(/SigBlk:\s*(\w+)/.exec(status)?.[1]).toBe("0".repeat(16));
      expect(await session.end()).toBe(0);
    },
    { timeout: 60_000 },
  );
});

test("a process that is not told what it inherited says so and serves nobody", async () => {
  const run = mkTemp("s-");
  const main = join(import.meta.dir, "../../../src/cli/main.ts");
  const socket = join(run, "open-second-brain", "s-0.sock");
  const words = ["mcp", "shared", "serve", "--socket", socket, "--surroundings", "none"];
  const proc = Bun.spawn([BUN, "run", main, ...words], {
    env: { ...process.env, OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S: "1" },
    cwd: run,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const log = await new Response(proc.stderr).text();
  expect(log).toContain("what this process inherited is not known");
}, 30_000);
