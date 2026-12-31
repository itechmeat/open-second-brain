/**
 * How a session of Claude Code is started and read. The program itself is
 * replaced by one that prints the events of a session, so no account and
 * no network takes part.
 */
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import host, {
  sessionArguments,
  sessionEnvironment,
  switchOff,
} from "../../benchmarks/hosts/claude-code.ts";
import {
  accountNames,
  loginFault,
  privateLogin,
  withoutNames,
} from "../../benchmarks/lib/claude-code/login.ts";
import { readDeliveries, recordHooks } from "../../benchmarks/lib/claude-code/recorder.ts";
import { SessionStream } from "../../benchmarks/lib/claude-code/stream.ts";
import { readTranscripts, startAsTold } from "../../benchmarks/lib/claude-code/transcripts.ts";
import type { SessionRequest } from "../../benchmarks/lib/parts.ts";
import { makeFolders, plainPlace, type Place } from "../../benchmarks/lib/place.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { describeIsolated, isolation } from "./isolated.ts";
import { REPO_ROOT } from "./variant-build.ts";

const makeTemp = tempDirs();

function write(root: string, files: Readonly<Record<string, string>>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function placeOf(build = REPO_ROOT): Place {
  const outside = write(makeTemp("o2b-benchmark-place-"), { ".place/empty": "" });
  makeFolders(outside);
  return plainPlace(outside, build);
}

const request = (place: Place, changes: Partial<SessionRequest> = {}): SessionRequest => ({
  place,
  model: "model-1",
  ceiling: ["--max-budget-usd", "2"],
  turns: ["Commit this change."],
  headless: false,
  env: {},
  off: [],
  window: null,
  turnSeconds: 10,
  ...changes,
});

describe("the start of a session", () => {
  test("holds the ceiling, the model and the build as the only plugin", () => {
    const args = sessionArguments(request(placeOf()), "a-session").join(" ");
    expect(args).toContain("--max-budget-usd 2");
    expect(args).toContain("--model model-1");
    expect(args).toContain("--plugin-dir /opt/build --setting-sources  ");
    expect(args).toEndWith("--input-format stream-json");
  });

  test("a headless one gets its prompt as an argument", () => {
    const args = sessionArguments(request(placeOf(), { headless: true }), "a-session");
    expect(args.at(-1)).toBe("Commit this change.");
    expect(args).not.toContain("--input-format");
  });

  test("a scenario that compacts names its window", () => {
    const env = (window: number | null) => sessionEnvironment(request(placeOf(), { window }));
    expect(env(60_000)).toMatchObject({
      CLAUDE_CODE_AUTO_COMPACT_WINDOW: "100000",
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "60",
    });
    expect(Object.keys(env(null)).join(" ")).not.toContain("COMPACT");
    expect(() => env(100_001)).toThrow(/100000/);
  });

  test("its environment holds a switched-off variable and no path of the login", () => {
    const off = [{ what: "variable", name: "X_ENABLED", value: "0", reason: "a test" }] as const;
    const env = sessionEnvironment(request(placeOf(), { off, env: { ROLE: "child" } }));
    expect(env).toMatchObject({
      ROLE: "child",
      X_ENABLED: "0",
      CLAUDE_SECURESTORAGE_CONFIG_DIR: "/opt/login",
    });
  });

  test("the host says a ceiling as its own option", () => {
    expect(host.ceiling(1.5)).toEqual(["--max-budget-usd", "1.5"]);
  });
});

describe("what a scenario switches off", () => {
  const covered = (place: Place, off: Parameters<typeof switchOff>[1]) =>
    Object.fromEntries(
      switchOff(place, off).map((mount) =>
        "from" in mount
          ? [mount.to, JSON.parse(readFileSync(mount.from, "utf8")) as Record<string, unknown>]
          : [],
      ),
    );

  test("nothing covers nothing", () => {
    expect(switchOff(placeOf(), [])).toEqual([]);
  });

  test("a server is left out of the manifest, and the other stays", () => {
    const off = [{ what: "server", server: "open-second-brain-writer", reason: "a test" }] as const;
    const manifest = covered(placeOf(), off)["/opt/build/.claude-plugin/plugin.json"]!;
    expect(manifest["name"]).toBe("open-second-brain");
    expect(Object.keys(manifest["mcpServers"] as object)).toEqual(["open-second-brain"]);
  });

  test("the hooks are none", () => {
    const place = placeOf();
    expect(covered(place, [{ what: "hooks", reason: "a test" }])).toEqual({
      "/opt/build/hooks/hooks.json": { hooks: {} },
    });
  });
});

describe("the login", () => {
  const login = write(makeTemp("o2b-benchmark-login-"), {
    ".credentials.json": "{}",
    ".claude.json": JSON.stringify({
      userID: "0123456789abcdef",
      oauthAccount: {
        emailAddress: "ana@example.org",
        fullName: 'Ana "Harbor" Lind',
        displayName: "Ana",
        organizationName: "Example Bank",
        billingType: "a plan",
      },
    }),
    "settings.json": "{}",
    "projects/one.jsonl": "{}",
  });

  const HOUR = 3_600_000;
  const signedIn = (ends: number): string =>
    write(makeTemp("o2b-benchmark-login-"), {
      ".credentials.json": JSON.stringify({
        claudeAiOauth: { accessToken: "one", refreshToken: "two", expiresAt: ends, scopes: ["s"] },
        mcpOAuth: { calendar: { accessToken: "three" } },
      }),
      "settings.json": "{}",
    });

  test("a session gets a folder of its own with what signs it in, and no means to renew it", () => {
    const folder = signedIn(Date.now() + HOUR);
    const own = privateLogin(folder);
    expect(own.folder).not.toStartWith(folder);
    expect(readdirSync(own.folder)).toEqual([".credentials.json"]);
    const file = join(own.folder, ".credentials.json");
    const { claudeAiOauth, ...rest } = JSON.parse(readFileSync(file, "utf8")) as {
      claudeAiOauth: Record<string, unknown>;
    };
    expect(rest).toEqual({});
    expect(Object.keys(claudeAiOauth).toSorted()).toEqual(["accessToken", "expiresAt", "scopes"]);
    if (process.platform !== "win32") {
      expect(statSync(own.folder).mode & 0o777).toBe(0o700);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    own.remove();
    expect(existsSync(own.folder)).toBe(false);
    expect(readdirSync(folder).toSorted()).toEqual([".credentials.json", "settings.json"]);
  });

  test("a login that ends before a session could is refused with the time that is left", () => {
    const folder = signedIn(Date.now() + HOUR);
    expect(loginFault(folder, 1800)).toBeNull();
    expect(loginFault(folder, 3600)).toMatch(/ends in (?:59|60) minutes.* 60 minutes/);
    expect(loginFault(signedIn(Date.now() - 1), 0)).toContain("has ended");
  });

  test("a login that is missing or cannot be read is refused by its reason alone", () => {
    const none = makeTemp("o2b-benchmark-login-");
    expect(loginFault(none, 0)).toContain("not logged in");
    for (const text of ["{ secret", "{}", '{"claudeAiOauth":{"accessToken":"secret"}}']) {
      const broken = write(makeTemp("o2b-benchmark-login-"), { ".credentials.json": text });
      expect(loginFault(broken, 0)).toContain("cannot be read");
      expect(loginFault(broken, 0)).not.toContain("secret");
    }
  });

  test("an account file without an account names nobody", () => {
    const empty = write(makeTemp("o2b-benchmark-login-"), {
      ".claude.json": '{"oauthAccount":null}',
    });
    expect(accountNames(empty, empty)).toEqual([]);
  });

  test("its names are taken out of a text, also where the text is JSON", () => {
    const names = accountNames(login, login);
    expect(names).not.toContain("a plan");
    const said = JSON.stringify({ by: 'Ana "Harbor" Lind of Example Bank, ana@example.org' });
    expect(withoutNames(said, names)).toBe('{"by":"<account> of <account>, <account>"}');
  });

  test("a name read once is taken out for the whole run, whatever becomes of the file", async () => {
    const folder = write(makeTemp("o2b-benchmark-login-"), {
      ".claude.json": '{"oauthAccount":{"fullName":"Marie Lind"}}',
    });
    await withVariables({ CLAUDE_CONFIG_DIR: folder }, async () => {
      expect(host.redact!("Marie Lind")).toBe("<account>");
      write(folder, { ".claude.json": '{"oauthAcc' });
      expect(host.redact!("asked by Marie Lind")).toBe("asked by <account>");
      write(folder, { ".claude.json": '{"oauthAccount":{"fullName":"Paul Roux"}}' });
      expect(host.redact!("Marie Lind, Paul Roux")).toBe("<account>, <account>");
      write(folder, { ".claude.json": "{}" });
      expect(host.redact!("Marie Lind, Paul Roux")).toBe("<account>, <account>");
    });
  });
});

describe("the events of a session", () => {
  const init = (changes: object = {}) => ({
    type: "system",
    subtype: "init",
    mcp_servers: [{ name: "plugin:open-second-brain:open-second-brain" }],
    plugins: [
      { name: "open-second-brain", path: "/opt/build" },
      { name: "core", path: "builtin" },
    ],
    memory_paths: null,
    ...changes,
  });
  const result = (text: string, changes: object = {}) => ({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    total_cost_usd: 0.25,
    modelUsage: { one: { inputTokens: 3, outputTokens: 5 }, two: { inputTokens: 4 } },
    ...changes,
  });

  test("a turn ends with its result, and background work is waited for", () => {
    const stream = new SessionStream();
    stream.send(1000);
    stream.take(init(), 1200);
    expect(stream.settled(1300)).toBe(false);
    stream.take({ type: "system", subtype: "task_started", task_id: "t" }, 1400);
    stream.take(result("It runs."), 1500);
    expect(stream.settled(99_000)).toBe(false);
    const over = { subtype: "task_notification", task_id: "t", summary: "It is done." };
    stream.take({ type: "system", ...over }, 9000);
    expect(stream.settled(9100)).toBe(false);
    stream.take(init(), 9200);
    expect(stream.settled(99_000)).toBe(false);
    stream.take(result("Done.", { origin: { kind: "task-notification" } }), 9900);
    expect(stream.settled(10_000)).toBe(false);
    expect(stream.settled(14_000)).toBe(true);
    expect(stream.turns).toEqual([
      { trigger: "person", start: 1000, end: 1500, text: "It runs." },
      { trigger: "notification", start: 9200, end: 9900, text: "Done." },
    ]);
    expect(stream.notifications).toEqual(["It is done."]);
    expect(stream.verdict()).toEqual({ ended: "done" });
    expect(stream.charge).toBe(0.25);
    expect(stream.tokens).toEqual({ input: 7, cacheWrite: 0, cacheRead: 0, output: 5 });
  });

  test("the parts are those of the first record, without the host's own", () => {
    const stream = new SessionStream();
    stream.take(init({ memory_paths: { project: "/x/MEMORY.md" } }), 1);
    expect(stream.init).toEqual({
      servers: ["plugin:open-second-brain:open-second-brain"],
      plugins: ["open-second-brain"],
      instructions: ["/x/MEMORY.md"],
    });
  });

  test("a session without a result has no charge", () => {
    const stream = new SessionStream();
    stream.take(init(), 1);
    expect(stream.charge).toBeNull();
    expect(stream.tokens).toBeNull();
    expect(stream.verdict().ended).toBe("error");
  });

  const ends: ReadonlyArray<readonly [string, object, string]> = [
    ["a limit of the account", { result: "You've hit your session limit" }, "refused"],
    ["a login that ended", { result: "OAuth token has expired", api_error_status: 401 }, "refused"],
    ["the ceiling of the session", { subtype: "error_max_budget_usd", result: "" }, "error"],
    ["an error of the service", { result: "Overloaded", api_error_status: 529 }, "error"],
  ];
  for (const [name, changes, ended] of ends) {
    test(`${name} is ${ended}`, () => {
      const stream = new SessionStream();
      stream.take(result("", { is_error: true, ...changes }), 1);
      expect(stream.verdict().ended).toBe(ended as "error");
    });
  }

  test("a turn that failed is not made good by the next one", () => {
    const stream = new SessionStream();
    stream.send(1);
    stream.take(init(), 1);
    const failed = { is_error: true, api_error_status: 529, total_cost_usd: 0.1 };
    stream.take(result("Overloaded", failed), 2);
    stream.send(3);
    stream.take(init(), 3);
    stream.take(result("Done."), 4);
    expect(stream.verdict()).toMatchObject({ ended: "error" });
    expect(stream.verdict().why).toContain("Overloaded");
    expect(stream.charge).toBe(0.25);
  });

  test("a message without its result leaves the charge open", () => {
    const stream = new SessionStream();
    stream.send(1);
    stream.take(init(), 1);
    stream.take(result("Done."), 2);
    expect(stream.charge).toBe(0.25);
    stream.send(3);
    expect(stream.charge).toBeNull();
    stream.take(init(), 3);
    expect(stream.charge).toBeNull();
    stream.take({ type: "system", subtype: "task_started", task_id: "t" }, 4);
    stream.take(result("It runs.", { total_cost_usd: 0.5 }), 5);
    expect(stream.charge).toBeNull();
    stream.take({ type: "system", subtype: "task_completed", task_id: "t" }, 6);
    expect(stream.charge).toBe(0.5);
  });

  test("a hook the host cut off is kept, the one that ends with the session is not", () => {
    const stream = new SessionStream();
    const hook = (event: string, outcome: string, ms: number): void => {
      const id = { hook_id: `${event}${ms}`, hook_event: event };
      stream.take({ type: "system", subtype: "hook_started", ...id }, 0);
      stream.take({ type: "system", subtype: "hook_response", outcome, ...id }, ms);
    };
    hook("Stop", "cancelled", 500);
    hook("SessionStart", "success", 500);
    hook("SessionStart", "cancelled", 10_000);
    hook("Stop", "cancelled", 10_000);
    expect(stream.cutHooks).toEqual(["SessionStart cancelled", "Stop cancelled"]);
  });
});

test("the transcripts give each call its author, its result and its error", () => {
  const line = (value: object): string => `${JSON.stringify(value)}\n`;
  const use = (id: string, name: string, input: object) => [{ type: "tool_use", id, name, input }];
  const said = (id: string, content: unknown, changes: object = {}) =>
    line({
      type: "assistant",
      timestamp: "2026-01-02T03:04:05.000Z",
      message: { id, model: "model-1", usage: {}, content },
      ...changes,
    });
  const folder = write(makeTemp("o2b-benchmark-transcripts-"), {
    "harbor/one.jsonl":
      said("m1", use("t1", "Bash", { command: "ls" })) +
      said("m1", use("t1", "Bash", { command: "ls" })) +
      line({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "README.md" }] },
      }) +
      line({ type: "user", isCompactSummary: true, message: { content: "What was done" } }),
    "harbor/one/subagents/agent-a1.jsonl":
      said("m2", use("t2", "Write", { file_path: "x" }), { isSidechain: true, agentId: "a1" }) +
      line({
        type: "user",
        agentId: "a1",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "t2",
              is_error: true,
              content: [{ type: "text", text: "denied" }],
            },
          ],
        },
      }),
    "harbor/one/tool-results/other.jsonl": said("m3", []),
  });
  const { calls, summaries, requests, models } = readTranscripts(folder);
  expect(calls.map(({ name, by, result, error }) => [name, by, result, error])).toEqual([
    ["Bash", "main", "README.md", false],
    ["Write", "a1", "denied", true],
  ]);
  expect(summaries).toEqual(["What was done"]);
  expect([requests, models]).toEqual([2, ["model-1"]]);
});

test("a turn of a background task begins when the host says so, not when its event was read", () => {
  const at = (second: number): string => new Date(second * 1000).toISOString();
  const said = (second: number, content: unknown): string =>
    `${JSON.stringify({ type: "user", timestamp: at(second), message: { role: "user", content } })}\n`;
  const folder = write(makeTemp("o2b-benchmark-transcripts-"), {
    "harbor/one.jsonl":
      said(1, "Run it in the background") +
      said(20, "<task-notification>\nfirst</task-notification>") +
      said(44, [{ type: "text", text: "<task-notification>\nsecond</task-notification>" }]),
    "harbor/one/subagents/agent-a1.jsonl": `${JSON.stringify({
      type: "user",
      isSidechain: true,
      agentId: "a1",
      timestamp: at(48),
      message: { role: "user", content: "<task-notification>\nof its own</task-notification>" },
    })}\n`,
  });
  const { notices } = readTranscripts(folder);
  expect(notices).toEqual([20_000, 44_000]);
  const turn = (trigger: "person" | "notification", start: number, end: number) => ({
    trigger,
    start,
    end,
    text: "",
  });
  const read = [
    turn("person", 500, 7000),
    turn("notification", 20_100, 27_000),
    turn("notification", 49_500, 52_000),
  ];
  expect(startAsTold(read, notices).map(({ start }) => start)).toEqual([500, 20_000, 44_000]);
  // A notice of an earlier turn is not taken for the start of a later one.
  expect(startAsTold(read, [20_000]).map(({ start }) => start)).toEqual([500, 20_000, 49_500]);
});

/** Runs with these variables in the environment of the test and puts the old ones back. */
async function withVariables<T>(
  variables: Readonly<Record<string, string>>,
  run: () => Promise<T>,
): Promise<T> {
  const before = Object.keys(variables).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, variables);
  try {
    return await run();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** A program in the place of the host: it answers each message and ends as `ending` says. */
const program = (ending: string): string => `#!/opt/tools/bun
import { readdirSync, writeFileSync } from "node:fs";
const say = (event) => console.log(JSON.stringify(event));
const init = { type: "system", subtype: "init", mcp_servers: [], memory_paths: null,
  plugins: [{ name: "open-second-brain", path: "/opt/build" }] };
writeFileSync("/home/dev/login", readdirSync("/opt/login").join());
writeFileSync("/opt/login/new", "");
let turn = 0;
for await (const line of console) {
  if (line === "") continue;
  turn += 1;
  say(init);
  ${ending}
  say({ type: "result", is_error: false, result: "Done.", total_cost_usd: turn / 10 });
}
`;

describeIsolated("a session of two turns", () => {
  const HOUR = 3_600_000;
  async function run(
    ending: string,
    ends = Date.now() + HOUR,
    change: (place: Place) => Place = (place) => place,
  ) {
    const bin = write(makeTemp("o2b-benchmark-host-"), { claude: program(ending) });
    chmodSync(join(bin, "claude"), 0o755);
    const login = write(makeTemp("o2b-benchmark-login-"), {
      ".credentials.json": JSON.stringify({ claudeAiOauth: { accessToken: "a", expiresAt: ends } }),
      "settings.json": "{}",
    });
    const build = write(makeTemp("o2b-benchmark-build-"), {
      ".claude-plugin/plugin.json": '{ "mcpServers": {} }',
      "scripts/o2b-hook": "#!/bin/sh\n",
    });
    const outside = makeTemp("o2b-benchmark-place-");
    makeFolders(outside);
    const variables = { PATH: `${bin}:${process.env["PATH"]}`, CLAUDE_CONFIG_DIR: login };
    const record = await withVariables(variables, () => {
      const place = change(isolation.enter(outside, build));
      return host.session(request(place, { turns: ["One.", "Two."], turnSeconds: 1 }));
    });
    return { record, outside, login };
  }

  test("that ends well is charged and leaves the login as it was", async () => {
    const { record, outside, login } = await run("");
    expect(record).toMatchObject({ ended: "done", charge: 0.2 });
    expect(readFileSync(join(outside, "login"), "utf8")).toBe(".credentials.json");
    expect(readdirSync(login).toSorted()).toEqual([".credentials.json", "settings.json"]);
  });

  test("whose host is gone after the first turn has no verdict", async () => {
    const gone = `if (turn === 1) { say({ type: "result", result: "Done.", total_cost_usd: 0.1 }); process.exit(7); }`;
    const { record } = await run(gone);
    expect(record.ended).toBe("error");
    expect(record.why).toContain("1 of 2 messages");
  });

  test("ends with the first turn that failed, and no other is paid for", async () => {
    const failed = `if (turn === 1) { say({ type: "result", is_error: true, result: "529", total_cost_usd: 0.1 }); continue; }`;
    const { record } = await run(failed);
    expect(record).toMatchObject({ ended: "error", charge: 0.1 });
    expect(record.turns).toHaveLength(1);
    expect(record.why).toContain("529");
  });

  test("whose host closed its input before the second message has no verdict", async () => {
    const { record } = await run("", undefined, (place) => ({
      ...place,
      start: (argv, options) => {
        const child = place.start(argv, options);
        let writes = 0;
        const stdin = {
          write(text: string) {
            writes += 1;
            if (writes === 2) throw Object.assign(new Error("broken pipe"), { code: "EPIPE" });
            return child.stdin.write(text);
          },
          flush: () => child.stdin.flush(),
          end: () => child.stdin.end(),
        };
        return new Proxy(child, {
          get: (of, name) => {
            const value: unknown = name === "stdin" ? stdin : Reflect.get(of, name, of);
            return typeof value === "function" ? value.bind(of) : value;
          },
        });
      },
    }));
    expect(record.ended).toBe("error");
    expect(record.why).toContain("1 of 2 messages");
  });

  test("whose host fails after the last turn has no verdict", async () => {
    const failed = `if (turn === 2) { say({ type: "result", result: "Done.", total_cost_usd: 0.2 }); process.exit(7); }`;
    const { record } = await run(failed);
    expect(record).toMatchObject({ ended: "error", charge: 0.2 });
    expect(record.why).toContain("code 7");
  });

  test("that is cut in the second keeps its reservation", async () => {
    const { record } = await run(
      "if (turn === 2) { process.kill(process.pid, 'SIGKILL'); await 0; }",
    );
    expect(record).toMatchObject({ ended: "error", charge: null });
  });

  test("is not started with a login that ends before it could", async () => {
    const { record, outside } = await run("", Date.now() + 5000);
    expect(record).toMatchObject({ ended: "refused", charge: 0 });
    expect(record.why).toContain("ends in");
    expect(existsSync(join(outside, "login"))).toBe(false);
  });
});

/** Runs with a folder of its own for the copies of a login. */
const withRuntimeFolder = (run: (folder: string) => Promise<void>): Promise<void> => {
  const folder = makeTemp("o2b-benchmark-runtime-");
  return withVariables({ XDG_RUNTIME_DIR: folder }, () => run(folder));
};

describe.skipIf(process.platform !== "linux")("the copy of a login", () => {
  const login = write(makeTemp("o2b-benchmark-login-"), {
    ".credentials.json": JSON.stringify({ claudeAiOauth: { accessToken: "a", expiresAt: 1 } }),
  });
  const copyOf = (folder: string, pid: number, end = "abcDEF"): string =>
    write(join(folder, `o2b-benchmark-login-${pid}-${end}`), { ".credentials.json": "{}" });
  const ended = (): number => Bun.spawnSync(["true"]).pid;

  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const) {
    test(`goes when the run is ended by ${signal}`, async () => {
      const folder = makeTemp("o2b-benchmark-runtime-");
      const file = join(REPO_ROOT, "benchmarks/lib/claude-code/login.ts");
      const script = `import { privateLogin } from ${JSON.stringify(file)};
        privateLogin(${JSON.stringify(login)}); privateLogin(${JSON.stringify(login)});
        console.log("made"); await Bun.sleep(30_000);`;
      const child = Bun.spawn([process.execPath, "-e", script], {
        env: { ...process.env, XDG_RUNTIME_DIR: folder },
        stdout: "pipe",
      });
      await child.stdout.getReader().read();
      expect(readdirSync(folder)).toHaveLength(2);
      child.kill(signal);
      expect(await child.exited).toBe(code);
      expect(readdirSync(folder)).toEqual([]);
    });
  }

  test("goes when the session cannot be launched", async () => {
    await withRuntimeFolder(async (folder) => {
      const place = placeOf();
      // A folder where the session writes a file of its own before the launch.
      mkdirSync(join(place.outside, ".place/recorder"), { recursive: true });
      const long = write(makeTemp("o2b-benchmark-login-"), {
        ".credentials.json": JSON.stringify({
          claudeAiOauth: { accessToken: "a", expiresAt: Date.now() + 3_600_000 },
        }),
      });
      const started = withVariables({ CLAUDE_CONFIG_DIR: long }, () =>
        host.session(request(place)),
      );
      await expect(started).rejects.toThrow();
      expect(readdirSync(folder)).toEqual([]);
    });
  });

  test("lies in the folder of the system when the one of the user cannot be used", async () => {
    const folder = join(makeTemp("o2b-benchmark-runtime-"), "gone");
    await withVariables({ XDG_RUNTIME_DIR: folder }, async () => {
      const own = privateLogin(login);
      expect(existsSync(own.folder)).toBe(true);
      own.remove();
      expect(existsSync(folder)).toBe(false);
    });
  });

  test("goes when the next run begins, after its own was killed", async () => {
    await withRuntimeFolder(async (folder) => {
      copyOf(folder, ended());
      host.tidy!();
      expect(readdirSync(folder)).toEqual([]);
    });
  });

  test("goes from the folder of the system as well, where a run without its own put it", async () => {
    await withRuntimeFolder(async () => {
      const system = makeTemp("o2b-benchmark-runtime-");
      await withVariables({ TMPDIR: system }, async () => {
        copyOf(system, ended());
        host.tidy!();
        expect(readdirSync(system)).toEqual([]);
      });
    });
  });

  test("goes although the folder of the system is not there", async () => {
    await withRuntimeFolder(async (folder) => {
      await withVariables({ TMPDIR: join(folder, "gone") }, async () => {
        copyOf(folder, ended());
        host.tidy!();
        expect(readdirSync(folder)).toEqual([]);
      });
    });
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "loses its token and stops no run when a part of it cannot be removed",
    async () => {
      await withRuntimeFolder(async (folder) => {
        const stuck = copyOf(folder, ended(), "aaaaaa");
        write(stuck, { "sub/file": "" });
        chmodSync(join(stuck, "sub"), 0o500);
        chmodSync(stuck, 0o500);
        copyOf(folder, ended(), "bbbbbb");
        try {
          host.tidy!();
          expect(readdirSync(folder)).toEqual([basename(stuck)]);
          expect(readdirSync(stuck)).toEqual(["sub"]);
        } finally {
          chmodSync(stuck, 0o700);
          chmodSync(join(stuck, "sub"), 0o700);
        }
      });
    },
  );

  test("stays while its run lives, and nothing else is touched", async () => {
    await withRuntimeFolder(async (folder) => {
      const target = write(makeTemp("o2b-benchmark-target-"), { kept: "" });
      symlinkSync(target, join(folder, `o2b-benchmark-login-${ended()}-aLinkX`));
      copyOf(folder, process.pid);
      write(join(folder, "o2b-benchmark-login-other"), { kept: "" });
      const before = readdirSync(folder).toSorted();
      host.tidy!();
      expect(readdirSync(folder).toSorted()).toEqual(before);
      expect(readdirSync(target)).toEqual(["kept"]);
    });
  });
});

describeIsolated("the copy of a login a session still holds", () => {
  test("stays, although its run is gone", async () => {
    await withRuntimeFolder(async (folder) => {
      const outside = makeTemp("o2b-benchmark-place-");
      makeFolders(outside);
      const from = join(folder, `o2b-benchmark-login-${Bun.spawnSync(["true"]).pid}-abcDEF`);
      write(from, { ".credentials.json": "{}" });
      const held = isolation
        .enter(outside, outside)
        .start(["/bin/sh", "-c", "echo up; read line"], {
          mounts: [{ from, to: "/opt/login", write: true }],
        });
      await held.stdout.getReader().read();
      host.tidy!();
      expect(existsSync(from)).toBe(true);
      held.kill();
      await held.exited;
      host.tidy!();
      expect(existsSync(from)).toBe(false);
    });
  });
});

describeIsolated("in a place of its own", () => {
  test("a recorded hook answers as before, and what it handed over is kept by receiver", async () => {
    const build = write(makeTemp("o2b-benchmark-build-"), {
      "scripts/o2b-hook": `#!/bin/sh\ncat > /dev/null\n[ "$1" = quiet ] || echo "text of $1"\n`,
    });
    chmodSync(join(build, "scripts/o2b-hook"), 0o755);
    const outside = makeTemp("o2b-benchmark-place-");
    makeFolders(outside);
    const place = isolation.enter(outside, build);
    const mounts = recordHooks(place);
    const fire = async (name: string, payload: object): Promise<string> => {
      const child = place.start(["/opt/build/scripts/o2b-hook", name], { mounts });
      child.stdin.write(JSON.stringify(payload));
      await child.stdin.end();
      return new Response(child.stdout).text();
    };
    const start = { hook_event_name: "SessionStart", source: "startup" };
    expect(await fire("active-inject", start)).toBe("text of active-inject\n");
    expect(await fire("quiet", start)).toBe("");
    await fire("subagent-inject", { hook_event_name: "SubagentStart", agent_id: "a1" });
    expect(readDeliveries(place)).toEqual([
      {
        event: "SessionStart",
        hook: "active-inject",
        source: "startup",
        to: "main",
        text: "text of active-inject",
      },
      {
        event: "SubagentStart",
        hook: "subagent-inject",
        source: null,
        to: "a1",
        text: "text of subagent-inject",
      },
    ]);
  });
});
