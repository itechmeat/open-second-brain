/**
 * The check of a registered connection against a small server
 * (`fixtures/wire-server.ts`): it starts the program as the registration
 * states it, speaks `initialize` and `tools/list` with it, compares the
 * names, and leaves nothing running however it ends.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CONNECTION_CHECK_ENV, processAlive } from "../../../src/core/runtime/index.ts";
import { openInstall, type WireOutcome } from "../../../src/core/install/index.ts";
import { PROTOCOL_VERSION } from "../../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { fakeCredential } from "../../helpers/fake-credentials.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import type { WireServerScript } from "./fixtures/wire-server.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { probeWire } = await openInstall().connection();

const FIXTURES = join(import.meta.dir, "fixtures");
const SERVER = join(FIXTURES, "wire-server.ts");
const CALLER = join(FIXTURES, "wire-probe-caller.ts");
/** Long enough for a cold start of the small server on a loaded machine. */
const PATIENT_MS = 30_000;
/** What a test of silence waits. */
const SHORT_MS = 1_500;

const TOOLS = ["brain_context", "brain_note", "brain_search"];

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});
function temp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "o2b-wire-")));
  temps.push(dir);
  return dir;
}

interface Asked {
  readonly expected?: ReadonlyArray<string>;
  readonly env?: Record<string, string>;
  readonly callerEnv?: Record<string, string>;
  readonly home?: string;
  readonly timeoutMs?: number;
}

function probe(script: WireServerScript, asked: Asked = {}): Promise<WireOutcome> {
  return probeWire({
    entry: {
      command: process.execPath,
      args: [SERVER, JSON.stringify(script)],
      env: asked.env ?? {},
    },
    expected: asked.expected ?? TOOLS,
    env: { ...process.env, ...asked.callerEnv },
    home: asked.home ?? temp(),
    timeoutMs: asked.timeoutMs ?? PATIENT_MS,
  });
}

/** The reason of an outcome that did not pass. */
function reasonOf(outcome: WireOutcome): string {
  if (outcome.kind === "passed") throw new Error("the check passed");
  return outcome.reason;
}

/** The ones of `pids` that still run after a wait for their end. */
async function stillRunning(pids: ReadonlyArray<number>): Promise<number[]> {
  const until = Date.now() + 5_000;
  for (;;) {
    const left = pids.filter((pid) => processAlive(pid));
    if (left.length === 0 || Date.now() > until) return left;
    await Bun.sleep(20);
  }
}

/** The process ids a server wrote to `file`, once they are there. */
async function pidsIn(file: string): Promise<number[]> {
  while (!existsSync(file) || readFileSync(file, "utf8") === "") await Bun.sleep(20);
  return readFileSync(file, "utf8").split(" ").map(Number);
}

describe("the names a registered server lists", () => {
  const many = Array.from({ length: 13 }, (_, i) => `brain_extra_${i}`);
  test.each<[string, WireServerScript, ReadonlyArray<string>, WireOutcome]>([
    ["every expected tool", { pages: [TOOLS] }, TOOLS, { kind: "passed", tools: 3 }],
    [
      "a tool nobody expected beside them",
      { pages: [[...TOOLS, "brain_new"]] },
      TOOLS,
      { kind: "passed", tools: 4 },
    ],
    [
      "every expected tool over two pages",
      { pages: [TOOLS.slice(0, 1), TOOLS.slice(1)] },
      TOOLS,
      { kind: "passed", tools: 3 },
    ],
    [
      "one tool missing",
      { pages: [TOOLS.slice(0, 2)] },
      TOOLS,
      { kind: "failed", reason: "the server does not list brain_search" },
    ],
    [
      "as many tools, one under another name",
      { pages: [["brain_context", "brain_note", "brain_find"]] },
      TOOLS,
      { kind: "failed", reason: "the server does not list brain_search" },
    ],
    [
      "more missing than are named",
      { pages: [TOOLS] },
      [...TOOLS, ...many],
      {
        kind: "failed",
        reason: `the server does not list ${many.slice(0, 10).join(", ")} and 3 more`,
      },
    ],
  ])("%s", async (_, script, expected, outcome) => {
    expect(await probe(script, { expected })).toEqual(outcome);
  });
});

describe("the start of a registered command", () => {
  test("it runs in the home folder with the variables of the entry over those of the caller", async () => {
    const home = temp();
    const file = join(home, "started.json");
    const outcome = await probe(
      {
        pages: [TOOLS],
        started: { file, names: ["WIRE_BOTH", "WIRE_CALLER", CONNECTION_CHECK_ENV] },
      },
      {
        home,
        callerEnv: { WIRE_BOTH: "caller", WIRE_CALLER: "caller" },
        // An entry cannot take the mark of the check away.
        env: { WIRE_BOTH: "entry", [CONNECTION_CHECK_ENV]: "0" },
      },
    );
    expect(outcome.kind).toBe("passed");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      cwd: home,
      env: { WIRE_BOTH: "entry", WIRE_CALLER: "caller", [CONNECTION_CHECK_ENV]: "1" },
    });
  });

  test("it says what a client says, and answers what the server asks meanwhile", async () => {
    const heardFile = join(temp(), "heard");
    expect((await probe({ pages: [TOOLS], heardFile, asks: "ping" })).kind).toBe("passed");
    const heard = readFileSync(heardFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(heard.filter((m) => m["method"] !== undefined).map((m) => m["method"])).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
    ]);
    expect(heard[0]).toMatchObject({ params: { protocolVersion: PROTOCOL_VERSION } });
    expect(heard.find((m) => m["id"] === "from-the-server")).toMatchObject({ result: {} });
  });

  test("a program that is not there fails and is named", async () => {
    const absent = join(temp(), "no-such-program");
    for (const command of [absent, "o2b-no-such-program"]) {
      const outcome = await probeWire({
        entry: { command, args: [], env: {} },
        expected: TOOLS,
        env: process.env,
        home: temp(),
        timeoutMs: PATIENT_MS,
      });
      expect(outcome).toEqual({ kind: "failed", reason: `the program ${command} was not found` });
    }
  });
});

describe("a program that is no server", () => {
  test.each<[string, WireServerScript, ReadonlyArray<string>]>([
    [
      "an early end",
      { exit: 3, errors: ["starting", "error: no such vault", "at line 7"] },
      ["exit code 3", "error: no such vault"],
    ],
    ["an end without a word", { exit: 0 }, ["exit code 0"]],
    [
      "a line before the first answer",
      { noise: ["Welcome"], pages: [TOOLS] },
      ["not the protocol", "Welcome"],
    ],
    ["JSON of something else", { noise: ['{"level":"info"}'] }, ["not the protocol"]],
    ["a refusal", { refuse: "tools/list" }, ["tools/list", "no entry for"]],
    ["pages without an end", { endless: true }, ["pages"]],
    ["output without an end", { flood: 40 * 1024 * 1024 }, ["MiB"]],
  ])("%s fails with the reason on one line", async (_, script, words) => {
    const outcome = await probe(script);
    expect(outcome.kind).toBe("failed");
    for (const word of words) expect(reasonOf(outcome)).toContain(word);
    expect(reasonOf(outcome)).not.toContain("\n");
  });

  test.each(["initialize", "tools/list"])("no answer to %s in time is silence", async (method) => {
    const outcome = await probe(
      { silentFrom: method, pages: [TOOLS], errors: ["still waiting for a lock"] },
      { timeoutMs: SHORT_MS },
    );
    expect(outcome.kind).toBe("silent");
    // A cold start may outlast the limit: then it is `initialize` that got no answer.
    expect(reasonOf(outcome)).toMatch(/^no answer to (initialize|tools\/list) within /);
  });

  test("no value of the entry reaches the reason, in no form", async () => {
    const login = fakeCredential("Wq7+", "tR2/mX9_", "vB4 kL6&", "zN8pD3sF");
    const forms = ["base64", "basic", "hex", "uri", "json", "upper", "head", "tail"];
    const encoded = forms.map((form) => `{SERVER_LOGIN:${form}}`).join(" ");
    const line = `error: login {SERVER_LOGIN} ${encoded} mode {SERVER_MODE} refused`;
    const shown = [
      login,
      Buffer.from(login).toString("base64"),
      Buffer.from(`user:${login}`).toString("base64").slice(8),
      Buffer.from(login).toString("hex"),
      encodeURIComponent(login),
    ].map((form) => form.toLowerCase());
    for (const script of [
      { exit: 1, errors: [line] },
      { noise: [line] },
      { refuse: "initialize" },
    ] satisfies WireServerScript[]) {
      const outcome = await probe(script, { env: { SERVER_LOGIN: login, SERVER_MODE: "xy" } });
      expect(outcome.kind).toBe("failed");
      const told = reasonOf(outcome).toLowerCase();
      for (const form of shown) {
        for (let at = 0; at + 8 <= form.length; at += 1) {
          expect(told).not.toContain(form.slice(at, at + 8));
        }
      }
      expect(told).not.toMatch(/\bxy\b/);
    }
    // The words around the values stay.
    const told = await probe({ exit: 1, errors: [line] }, { env: { SERVER_LOGIN: login } });
    expect(reasonOf(told)).toMatch(/error: login .* refused/);
  });

  test("a credential of the caller's environment is hidden as well", async () => {
    const value = fakeCredential("plainword", "plainword");
    const outcome = await probe(
      { exit: 1, errors: ["error: key {OTHER_API_KEY} refused"] },
      { callerEnv: { OTHER_API_KEY: value } },
    );
    expect(reasonOf(outcome)).toMatch(/error: key .* refused/);
    expect(reasonOf(outcome)).not.toContain("plainword");
  });
});

describe("what a check leaves running", () => {
  test.each<[string, WireServerScript, WireOutcome["kind"]]>([
    ["a server that answered", { pages: [TOOLS] }, "passed"],
    ["a server that answered and will not end", { pages: [TOOLS], stubborn: true }, "passed"],
    ["a server that says nothing", { silentFrom: "initialize", stubborn: true }, "silent"],
    ["a program that writes something else", { noise: ["Welcome"], stubborn: true }, "failed"],
    // On Windows a tree is found through its root, which is gone here.
    ...(IS_WINDOWS
      ? []
      : ([["a program that ended early", { exit: 1 }, "failed"]] satisfies Array<
          [string, WireServerScript, WireOutcome["kind"]]
        >)),
  ])("%s: neither it nor the program it started", async (_, script, kind) => {
    const lingerPidFile = join(temp(), "pids");
    const outcome = await probe(
      { ...script, lingerPidFile },
      { timeoutMs: kind === "silent" ? SHORT_MS : PATIENT_MS },
    );
    expect(outcome.kind).toBe(kind);
    // A start slower than the limit is ended before it wrote anything.
    if (kind === "silent" && !existsSync(lingerPidFile)) return;
    expect(await stillRunning(await pidsIn(lingerPidFile))).toEqual([]);
  });

  test.each<[string, NodeJS.Signals | null]>([
    ["exits", null],
    ...(IS_WINDOWS
      ? []
      : ([
          ["is interrupted", "SIGINT"],
          ["is terminated", "SIGTERM"],
        ] satisfies Array<[string, NodeJS.Signals]>)),
  ])("a caller that %s in the middle takes the program with it", async (_, signal) => {
    const home = temp();
    const lingerPidFile = join(home, "pids");
    const script: WireServerScript = { silentFrom: "initialize", stubborn: true, lingerPidFile };
    const caller = Bun.spawn(
      [process.execPath, CALLER, JSON.stringify({ args: [SERVER, JSON.stringify(script)], home })],
      { stdin: "pipe", stdout: "ignore", stderr: "inherit" },
    );
    const pids = await pidsIn(lingerPidFile);
    if (signal !== null) caller.kill(signal);
    else await caller.stdin.end();
    await caller.exited;
    // The caller ends as the signal ends it, not with a code of the check.
    expect(caller.signalCode).toBe(signal);
    expect(await stillRunning(pids)).toEqual([]);
  });
});
