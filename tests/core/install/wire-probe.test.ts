/**
 * The check of a registered connection against a small server
 * (`fixtures/wire-server.ts`): it starts the program as the registration
 * states it, speaks `initialize` and `tools/list` with it, compares the
 * names, and leaves nothing running however it ends.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

/** The outcome for an entry as it is given, with nothing expected of a server behind it. */
const started = (
  entry: Partial<Parameters<typeof probeWire>[0]["entry"]> & { readonly command: string },
): Promise<WireOutcome> =>
  probeWire({
    entry: { args: [], env: {}, ...entry },
    expected: [],
    env: process.env,
    home: temp(),
    timeoutMs: PATIENT_MS,
  });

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

test("names that are a guess leave a missing one undecided", async () => {
  const entry = {
    command: process.execPath,
    args: [SERVER, JSON.stringify({ pages: [["brain_note"]] })],
    env: {},
  };
  const outcome = await probeWire({
    entry,
    expected: TOOLS,
    guessed: true,
    env: process.env,
    home: temp(),
    timeoutMs: PATIENT_MS,
  });
  expect(outcome).toEqual({
    kind: "undecided",
    reason: "the server does not list brain_context, brain_search",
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

  test("a program that is not there fails and is named; a bare name was only not found here", async () => {
    const absent = join(temp(), "no-such-program");
    for (const [command, kind] of [
      [absent, "failed"],
      ["o2b-no-such-program", "not-found"],
    ] as const) {
      const outcome = await started({ command });
      expect(outcome).toEqual({ kind, reason: `the program ${command} was not found` });
    }
  });

  test("it runs in the folder the entry names, and a relative program is looked for there", async () => {
    const folder = join(temp(), "a folder");
    const file = join(folder, "started.json");
    mkdirSync(folder);
    const script: WireServerScript = { pages: [TOOLS], started: { file, names: [] } };
    const entry = { command: process.execPath, args: [SERVER, JSON.stringify(script)] };
    expect((await started({ ...entry, cwd: folder })).kind).toBe("passed");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ cwd: folder });
    writeFileSync(join(folder, "program"), "");
    for (const none of ["gone", "program", join("program", "below")]) {
      const gone = await started({ ...entry, cwd: join(folder, none) });
      expect(gone.kind).toBe("failed");
      expect(reasonOf(gone)).toContain("folder");
    }
    const relative = await started({ command: "./program", cwd: folder });
    // Found there, and it is no program.
    expect(reasonOf(relative)).not.toContain("was not found");
  });

  test("a start this check declines says nothing about the server", async () => {
    const program = join(temp(), "o2b.cmd");
    writeFileSync(program, "");
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    try {
      const outcome = await started({ command: program, args: ["mcp", "--vault", "C:\\a (b)"] });
      expect(outcome.kind).toBe("undecided");
      expect(reasonOf(outcome)).toContain("could not be started");
    } finally {
      Object.defineProperty(process, "platform", platform);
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
    expect(reasonOf(outcome)).toMatch(/^no answer to (initialize|tools\/list) within 1\.5 seconds/);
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

  test("a credential among the arguments is hidden, and no other argument is", async () => {
    const words = ["wordone", "wordtwo", "assigned", "nested"].map((end) =>
      fakeCredential("hunter", end),
    ) as [string, string, string, string];
    const [first, second, third, fourth] = words;
    const line = `error: ${words.join(" and ")} are no words of catalog`;
    const outcome = await started({
      command: process.execPath,
      args: [
        SERVER,
        "--api-key",
        first,
        `--auth-token=${second}`,
        `API_KEY=${third}`,
        `--env=API_KEY=${fourth}`,
        "--profile",
        "catalog",
        JSON.stringify({ exit: 1, errors: [line] }),
      ],
    });
    expect(reasonOf(outcome)).toMatch(/error: \S+ and \S+ and \S+ and \S+ are no words of catalog/);
    for (const word of words) expect(reasonOf(outcome)).not.toContain(word);
  });

  test("the credentials of an address are hidden, whatever its variable is called", async () => {
    const value = fakeCredential("zq81", "kdvw");
    const outcome = await probe(
      { exit: 1, errors: ["error: cannot connect to {DATABASE_URL}"] },
      { callerEnv: { DATABASE_URL: `postgres://app:${value}@db.example/x` } },
    );
    expect(reasonOf(outcome)).toContain("cannot connect to postgres://");
    expect(reasonOf(outcome)).not.toContain(value);
  });

  test("what an install writes into the entry stays, and any other value of it goes", async () => {
    const place = "/home/user/brain/config.yaml";
    const outcome = await probe(
      {
        exit: 1,
        errors: ["error: no brain at /home/user/brain/vault for reviewer {SERVER_LOGIN}"],
      },
      {
        env: {
          OPEN_SECOND_BRAIN_CONFIG: place,
          VAULT_AGENT_NAME: "reviewer",
          // Half of a character, which a file in JSON can hold.
          SERVER_LOGIN: "plainword\ud800",
        },
      },
    );
    expect(reasonOf(outcome)).toContain("error: no brain at /home/user/brain/vault for reviewer");
    expect(reasonOf(outcome)).not.toContain("plainword");
  });

  test("the working folder of the shell is no credential", async () => {
    const outcome = await probe(
      { exit: 1, errors: ["error: no such vault /home/user/vault"] },
      { callerEnv: { PWD: "/home/user/project", OLDPWD: "/home/user/vault" } },
    );
    expect(reasonOf(outcome)).toContain("error: no such vault /home/user/vault");
  });

  test("only the start of a line is read, and colour codes in it do not split a value", async () => {
    const value = fakeCredential("Wq7+tR2", "mX9_vB4");
    const coloured = `\u001b[1m${value.slice(0, 6)}\u001b[31m${value.slice(6)}\u001b[0m`;
    const line = `Welcome ${coloured}${" ".repeat(20_000)}late`;
    const outcome = await probe({ noise: [line] }, { env: { SERVER_LOGIN: value } });
    expect(reasonOf(outcome)).toContain("Welcome");
    for (const word of [value.slice(0, 6), value.slice(6), "31m", "late"]) {
      expect(reasonOf(outcome)).not.toContain(word);
    }
  });

  test("a runtime without Bun.stripANSI repeats the line as well", async () => {
    const runtime = Bun as unknown as { stripANSI?: unknown };
    const own = runtime.stripANSI;
    runtime.stripANSI = undefined;
    try {
      expect(reasonOf(await probe({ noise: ["Welcome"] }))).toContain("Welcome");
    } finally {
      runtime.stripANSI = own;
    }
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
