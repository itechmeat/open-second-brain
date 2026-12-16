/**
 * `o2b brain pulse` (design D9; spec `pulse-board` "The owner
 * works the board from a terminal", "The verb's writes are the owner's",
 * "The owner declares a checkpoint for a group", "A displaced item stays
 * addressable", "Items move through four states"): every write carries
 * human authority, refusals exit 1 naming the flag, usage errors exit 2.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { setSystemTime } from "bun:test";

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import { foldPulse } from "../../src/core/pulse/fold.ts";
import {
  pulseWrite,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../src/core/pulse/handler.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { readPulseSnapshot } from "../../src/core/pulse/snapshot.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { listShards } from "../../src/core/store/shard-list.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { partitionDir } from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { wordsOutsideLatin } from "../helpers/unicode-samples.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import {
  appendForeignItem,
  appendHeldItem,
  settleForeignItem,
} from "../core/pulse/fixtures/foreign-item.ts";
import { commandLine, writeMachineConfig } from "../core/pulse/fixtures/trigger.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let parent: string;
let env: Record<string, string>;
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-pulse-cli-"));
  const config = join(parent, "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  env = {
    [STORE_ROOT_ENV]: join(parent, "store"),
    O2B_DEVICE_ID: "dev-a",
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
    OPEN_SECOND_BRAIN_CONFIG: config,
  };
});
afterEach(() => {
  delete process.env[SESSION_ROLE_ENV];
  rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function init(partitions = "shared,private"): Promise<void> {
  const result = await runCli(["store", "init", "--partitions", partitions, "--json"], { env });
  expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
}

const o2b = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
  runCli(["brain", "pulse", ...args], { env: { ...env, ...extra } });

/** Run `fn` with this test's machine environment, as an agent's server would. */
function onMachine<T>(fn: () => T): T {
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function agentWrite(group: string, input: PulseWriteInput): PulseWriteAnswer {
  return onMachine(() =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject(group),
          agent: "agent-1",
          // A session of its own: its work lines are kept per session (design D11).
          session: "cli-agent-session",
          authority: "agent",
        },
        configPath: env["OPEN_SECOND_BRAIN_CONFIG"]!,
      },
      // Every change of an item an agent makes carries its change text (design D15).
      withChangeText(input),
    ),
  );
}

function raise(group: string, summary: string, extra: Record<string, unknown> = {}): string {
  const answer = agentWrite(group, {
    changes: [{ action: "raise", kind: "question", summary, waiting: "blocked", ...extra }],
  });
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

function close(group: string, number: string, extra: Record<string, unknown> = {}): void {
  const answer = agentWrite(group, { changes: [{ action: "close", number, ...extra }] });
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
}

const records = () =>
  readStreamRecords(join(parent, "store"), "shared", { stream: PULSE_STREAM }).records;

const yesterday = (): string => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

/**
 * Two 2.2.0 items numbered 1: `dev-a`'s, which holds the number, and an
 * item of `dev-b` displaced from 1 by `dev-a`'s earlier claim of slot 1.
 */
function displacedOnDevB(summary: string, project = "alpha", settled = false): void {
  const root = join(parent, "store");
  const a = onMachine(() => openStore({ root, device: "dev-a" }));
  appendHeldItem(a, { project: "alpha", summary: "Held by dev-a" });
  const b = onMachine(() => openStore({ root, device: "dev-b" }));
  appendForeignItem(b, { project, summary });
  // dev-b, under 2.2.0, numbers its item 2.1: the number 1 names both for seven days.
  if (settled) settleForeignItem(b);
}

/** The newest change of `op` written as the kind beside 2.2.0 (design D12.1). */
const lastTransition = (...ops: string[]) =>
  records().findLast((r) => r.kind === "pulse-transition" && ops.includes(r.body["op"] as string))!;
/** The newest close, done or withdrawn. */
const lastState = () => lastTransition("closed", "withdrawn");

describe("reading", () => {
  test("the bare verb and list print every group; --json is the tool's read of every group", async () => {
    await init();
    raise("alpha", "Which database?");
    raise("beta", "Ship on Friday?");
    for (const args of [[], ["list"]]) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
      const shown = await o2b(args);
      expect(shown.returncode).toBe(0);
      expect(shown.stdout).toContain("alpha");
      expect(shown.stdout).toContain("Which database?");
      expect(shown.stdout).toContain("beta");
      expect(shown.stdout).toContain("Ship on Friday?");
    }
    const json = await o2b(["--json"]);
    expect(json.returncode).toBe(0);
    const doc = JSON.parse(json.stdout);
    expect(doc).toMatchObject({ status: "ok", scope: "all" });
    expect(doc.groups.map((g: { project: string }) => g.project)).toEqual(["alpha", "beta"]);
  });

  test("show prints an archived item and a displaced one", async () => {
    await init();
    const kept = raise("alpha", "Kept until yesterday");
    close("alpha", kept, { keep_until: yesterday() });
    displacedOnDevB("From dev-b");
    const archived = await o2b(["show", kept]);
    expect(archived.returncode).toBe(0);
    expect(archived.stdout).toContain("Kept until yesterday");
    expect(archived.stdout).toContain("archived");
    const displaced = await o2b(["show", "1@dev-b"]);
    expect(displaced.returncode).toBe(0);
    expect(displaced.stdout).toContain("From dev-b");
    // The displaced form is an input spelling only: the item is shown by the number it claimed.
    expect(displaced.stdout).toContain("=1 notice, open");
    expect(displaced.stdout).toContain(
      "number is changing: another item holds the number it claimed",
    );
    expect(displaced.stdout).not.toContain("1@dev-b");
    const json = JSON.parse((await o2b(["show", "1@dev-b", "--json"])).stdout);
    expect(json.items[0]).toMatchObject({ token: "1", displaced: true, project: "alpha" });
  });

  test("show of a number two items name lists each with its current number, never n@device", async () => {
    await init();
    displacedOnDevB("Lost one", "beta", true);
    const shown = await o2b(["show", "1"]);
    expect(shown.returncode).toBe(0);
    // docs/cli-reference.md: each item with its current token, project, summary and raise
    // time and never as `<number>@<device>`.
    expect(shown.stdout).toContain("=1 notice, open (round 1), project alpha");
    expect(shown.stdout).toContain("Held by dev-a");
    expect(shown.stdout).toContain("=2.1 notice, open (round 1), project beta");
    expect(shown.stdout).toContain("Lost one");
    expect(shown.stdout).not.toContain("@");
    const json = JSON.parse((await o2b(["show", "1", "--json"])).stdout);
    expect(json.items.map((i: { token: string }) => i.token)).toEqual(["1", "2.1"]);
    expect(json.items.map((i: { project: string }) => i.project)).toEqual(["alpha", "beta"]);
  });

  test("a listing over a shard that cannot be read whole warns on stderr, naming the shard", async () => {
    await init();
    raise("alpha", "Which database?");
    const [shard] = listShards(partitionDir(env[STORE_ROOT_ENV]!, "shared"), {
      stream: PULSE_STREAM,
    });
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    const shown = await o2b(["list"]);
    expect(shown.returncode).toBe(0);
    expect(shown.stderr).toContain(`warning: ${shard!.rel}`);
    expect(shown.stderr).toContain("o2b brain doctor");
    expect(shown.stdout).not.toContain("o2b brain doctor");
    const json = JSON.parse((await o2b(["list", "--json"])).stdout);
    expect(json).toMatchObject({ status: "ok", incomplete: [shard!.rel] });
  });

  test("a listing over a due archive and a displaced item appends nothing", async () => {
    await init();
    const kept = raise("alpha", "Kept until yesterday");
    close("alpha", kept, { keep_until: yesterday() });
    displacedOnDevB("From dev-b");
    const before = records().length;
    for (const args of [[], ["list"], ["list", "--json"], ["show", kept], ["show", "1@dev-b"]]) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
      expect((await o2b(args)).returncode).toBe(0);
    }
    expect(records()).toHaveLength(before);
  });

  test("show of an unknown number with --json prints the refusal shape and exits 1", async () => {
    await init();
    raise("alpha", "Which database?");
    const result = await o2b(["show", "40", "--json"]);
    expect(result.returncode).toBe(1);
    // The shape the verb's other refusals print (`refuse`).
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "refused",
      reason: "unknown-number",
      message: "no item has the number 40",
      refusals: [
        {
          index: null,
          action: "show",
          number: "40",
          reason: "unknown-number",
          field: "number",
          message: "no item has the number 40",
        },
      ],
    });
  });

  test("--help names the three forms of a reply typed in an agent's session (design D6)", async () => {
    const help = await o2b(["--help"]);
    expect(help.returncode).toBe(0);
    const flat = help.stdout.replace(/\s+/gu, " ");
    expect(flat).toContain("a prompt line =<token> <text> replies to the item");
    expect(flat).toContain("=<token> ? shows it");
    expect(flat).toContain("=<token> ! <text> answers an item of another project from there");
  });

  test("on a machine without a store it exits 1 naming o2b store init", async () => {
    const result = await o2b(["list"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("o2b store init");
  });
});

describe("writing with the owner's authority", () => {
  test("answer makes the item answered, and the next tool write of its project lists it", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const answered = await o2b(["answer", number, "Postgres"]);
    expect(answered.returncode).toBe(0);
    const answer = lastTransition("answered");
    expect(answer.body).toMatchObject({ answer: "Postgres", authority: "human" });
    const next = agentWrite("alpha", { lines: { now: "reading replies" } });
    expect(next).toMatchObject({
      status: "ok",
      board: { items: [{ token: number, state: "answered" }] },
      replies: [{ token: number, answer: "Postgres" }],
    });
  });

  test("answer takes its text from a file", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const file = join(parent, "answer.txt");
    writeFileSync(file, "SQLite\n");
    expect((await o2b(["answer", number, "--text-file", file])).returncode).toBe(0);
    expect(lastTransition("answered").body["answer"]).toBe("SQLite");
  });

  test("done from a folder outside the item's project closes it with human authority", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const elsewhere = join(parent, "elsewhere");
    mkdirSync(elsewhere);
    const result = await runCli(["brain", "pulse", "done", number], { env, cwd: elsewhere });
    expect(result.returncode).toBe(0);
    expect(lastState().body).toMatchObject({ op: "closed", authority: "human" });
  });

  test("done 1@dev-b closes the displaced item only", async () => {
    await init();
    const own = raise("alpha", "dev-a's");
    displacedOnDevB("dev-b's");
    expect((await o2b(["done", "1@dev-b"])).returncode).toBe(0);
    expect(lastState().body["item"]).toBe("01KB00000000000000000000T1");
    const state = async (n: string) =>
      JSON.parse((await o2b(["show", n, "--json"])).stdout).items[0].state;
    expect(await state(own)).toBe("open");
    expect(await state("1@dev-b")).toBe("done");
  });

  test("answer on a number two items name exits 1, lists both, and writes nothing", async () => {
    await init();
    displacedOnDevB("dev-b's", "beta", true);
    const before = records().length;
    const result = await o2b(["answer", "1", "yes"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain(
      "pulse answer refused: invalid (<token>): 1 names more than one item: ",
    );
    // Each item with its current token, project, summary and raise time; no `n@device` form.
    expect(result.stderr).toContain("1 (project alpha, raised ");
    expect(result.stderr).toContain("): Held by dev-a; 2.1 (project beta, raised ");
    expect(result.stderr).toContain("): dev-b's. Ask the owner which one is meant");
    expect(result.stderr).not.toContain("@");
    expect(result.stdout).toBe("");
    expect(records()).toHaveLength(before);
    const json = await o2b(["answer", "1", "yes", "--json"]);
    expect(json.returncode).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 0, action: "answer", number: "1", reason: "invalid", field: "number" }],
    });
    expect(records()).toHaveLength(before);
  });

  test("withdraw takes --keep-until, --checkpoint and --note, with human authority", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const result = await o2b([
      "withdraw",
      number,
      "--keep-until",
      "2099-01-01",
      "--checkpoint",
      "release 3",
      "--note",
      "not needed",
    ]);
    expect(result.returncode).toBe(0);
    expect(lastState().body).toMatchObject({
      op: "withdrawn",
      keep_until: "2099-01-01",
      checkpoint: "release 3",
      answer: "not needed",
      authority: "human",
    });
  });

  test("a --note of 1501 characters exits 1 naming --note and writes nothing", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const before = records().length;
    const result = await o2b(["done", number, "--note", "x".repeat(1501)]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("invalid");
    expect(result.stderr).toContain("--note");
    expect(records()).toHaveLength(before);
  });

  test("answer on a done item exits 1 with closed and writes nothing", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    close("alpha", number);
    const before = records().length;
    const result = await o2b(["answer", number, "use B"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("closed");
    expect(result.stderr).toContain("reopen it with a reason first");
    expect(records()).toHaveLength(before);
  });

  test("a private region in --note is refused on a store with only shared", async () => {
    await init("shared");
    const number = raise("alpha", "Which database?");
    const before = records().length;
    const result = await o2b(["done", number, "--note", "<private>k</private>"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("invalid");
    expect(result.stderr).toContain("--note");
    expect(records()).toHaveLength(before);
  });

  test("reopen needs --reason, and an open item is not closed", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const bare = await o2b(["reopen", number]);
    expect(bare.returncode).toBe(2);
    expect(bare.stderr).toContain("--reason");
    const open = await o2b(["reopen", number, "--reason", "x"]);
    expect(open.returncode).toBe(1);
    expect(open.stderr).toContain("not-closed");
    close("alpha", number);
    expect((await o2b(["reopen", number, "--reason", "one more case"])).returncode).toBe(0);
    expect(lastTransition("reopened").body).toMatchObject({
      reason: "one more case",
      authority: "human",
    });
  });

  test("checkpoint archives the items kept for it, and names --project for no such group", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    close("alpha", number, { checkpoint: "release 3" });
    const declared = await o2b(["checkpoint", "release 3", "--project", "alpha"]);
    expect(declared.returncode).toBe(0);
    expect(records().map((r) => r.kind)).toContain("pulse-archive-2");
    const project = records().find((r) => r.kind === "pulse-project")!.body["id"];
    expect(records().findLast((r) => r.kind === "pulse-checkpoint-declared")!.body).toMatchObject({
      project_id: project,
      label: "release 3",
      authority: "human",
    });
    const declaredCount = records().length;
    const nosuch = await o2b(["checkpoint", "release 3", "--project", "nosuch"]);
    expect(nosuch.returncode).toBe(1);
    expect(records()).toHaveLength(declaredCount);
    expect(nosuch.stderr).toContain("invalid");
    expect(nosuch.stderr).toContain("--project");
  });

  test("checkpoint --project takes the project's letters as well as its key", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    close("alpha", number, { checkpoint: "release 4" });
    const declared = await o2b(["checkpoint", "release 4", "--project", "al"]);
    expect(declared.returncode).toBe(0);
    expect(records().filter((r) => r.kind === "pulse-checkpoint-declared")).toHaveLength(1);
    expect(records().map((r) => r.kind)).toContain("pulse-archive-2");
  });

  test("a child session's write exits 1 with child-session; without the role it writes", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const before = records().length;
    const child = await o2b(["withdraw", number], { [SESSION_ROLE_ENV]: "child" });
    expect(child.returncode).toBe(1);
    expect(child.stderr).toContain("child-session");
    expect(records()).toHaveLength(before);
    expect((await o2b(["list"], { [SESSION_ROLE_ENV]: "child" })).returncode).toBe(0);
    expect((await o2b(["withdraw", number])).returncode).toBe(0);
    expect(lastState().body).toMatchObject({ op: "withdrawn", authority: "human" });
  });

  test("a rename in a child session exits 1 with child-session and writes nothing (A13)", async () => {
    await init();
    raise("alpha", "Which database?");
    const before = records().length;
    const child = await o2b(["rename", "al", "ax"], { [SESSION_ROLE_ENV]: "child" });
    expect(child.returncode).toBe(1);
    expect(child.stderr).toContain("child-session");
    expect(records()).toHaveLength(before);
    const shown = JSON.parse((await o2b(["show", "al1", "--json"])).stdout);
    expect(shown.items[0]).toMatchObject({ token: "al1" });
  });

  test("usage errors exit 2", async () => {
    await init();
    for (const args of [["show"], ["done"], ["answer", "1"], ["checkpoint", "x"], ["nosuch"]]) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
      expect({ args, code: (await o2b(args)).returncode }).toEqual({ args, code: 2 });
    }
  });

  test("trigger test prints the configured command's exit status and output, writing no record", async () => {
    await init();
    raise("alpha", "Which database?");
    const before = records().length;
    writeFileSync(
      env["OPEN_SECOND_BRAIN_CONFIG"]!,
      "agent_name: owner-agent\npulse_command: echo ok\n",
    );
    const result = await o2b(["trigger", "test"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toContain("exit status 0");
    expect(result.stdout).toContain("ok");
    expect(records()).toHaveLength(before);
  });

  test("a flag the subcommand does not take exits 2 naming the flag and the subcommand", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    close("alpha", raise("alpha", "Closed one"));
    const before = records().length;
    for (const [args, flag, sub] of [
      [["answer", number, "x", "--keep-until", "2099-01-01"], "--keep-until", "answer"],
      [["reopen", number, "--reason", "r", "--note", "n"], "--note", "reopen"],
      [["done", number, "--project", "beta"], "--project", "done"],
      [["list", "--checkpoint", "foo"], "--checkpoint", "list"],
      [["show", number, "--reason", "r"], "--reason", "show"],
      [["checkpoint", "r", "--project", "alpha", "--text-file", "x"], "--text-file", "checkpoint"],
      [["withdraw", number, "--nosuch"], "--nosuch", "withdraw"],
      [["trigger", "test", "--nosuch"], "--nosuch", "trigger test"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
      const result = await o2b(args);
      expect({ args, code: result.returncode }).toEqual({ args, code: 2 });
      expect(result.stderr).toContain(flag);
      expect(result.stderr).toContain(`pulse ${sub}`);
    }
    expect(records()).toHaveLength(before);
  });

  test("a --text-file that cannot be read exits 2 naming the path, with no stack trace", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const missing = join(parent, "missing.txt");
    const folder = join(parent, "a-folder");
    mkdirSync(folder);
    const large = join(parent, "large.txt");
    writeFileSync(large, "x".repeat(64 * 1024));
    const unreadable = join(parent, "unreadable.txt");
    writeFileSync(unreadable, "secret");
    const cases = [missing, folder, large];
    // Root reads through any mode, and Windows has no mode that denies a read.
    if (!CHMOD_CANNOT_DENY) {
      chmodSync(unreadable, 0o000);
      cases.push(unreadable);
    }
    const before = records().length;
    for (const path of cases) {
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process's streams, so they run in turn
      const result = await o2b(["answer", number, "--text-file", path]);
      expect({ path, code: result.returncode }).toEqual({ path, code: 2 });
      expect(result.stderr).toContain(path);
      expect(result.stderr).not.toMatch(/^\s+at /m);
    }
    expect(records()).toHaveLength(before);
  });

  test("a failing trigger test writes its failure line to stderr", async () => {
    await init();
    // A command line of this runtime, not shell text: cmd.exe runs
    // `echo out; exit 3` as one echo that exits 0.
    const out = join(parent, "command-out");
    writeMachineConfig(env["OPEN_SECOND_BRAIN_CONFIG"]!, {
      pulse_command: commandLine(out, 3),
    });
    const result = await o2b(["trigger", "test"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("status 3");
    expect(result.stdout).not.toContain("status 3");
  });

  test.skipIf(process.platform === "win32")(
    "trigger test --json names cut output in a field of its own",
    async () => {
      await init();
      writeFileSync(
        env["OPEN_SECOND_BRAIN_CONFIG"]!,
        "agent_name: owner-agent\npulse_command: head -c 1100000 /dev/zero\n",
      );
      const result = await o2b(["trigger", "test", "--json"]);
      expect(result.returncode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        status: 0,
        timed_out: false,
        error: null,
        truncated: true,
      });
    },
  );

  test("trigger test without a command exits 1 naming pulse_command", async () => {
    await init();
    const result = await o2b(["trigger", "test"]);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("pulse_command");
  });
});

describe("no language on the command line (change pulse-writing-language)", () => {
  test("no answer names a language, an agent's owner_language seeds nothing, and every fixed word is English", async () => {
    await init();
    const empty = JSON.parse((await o2b(["--json"])).stdout);
    expect(empty).toMatchObject({ status: "ok", groups: [] });
    expect(empty).not.toHaveProperty("language");
    expect(empty).not.toHaveProperty("language_note");
    raise("alpha", "First, in English");
    const human = JSON.parse((await o2b(["answer", "al1", "fine", "--json"])).stdout);
    expect(human).toMatchObject({ status: "ok" });
    expect(human).not.toHaveProperty("language");
    expect((await o2b([])).stdout.split("\n")[0]).toBe("Pulse board");
    // An agent's write stating a language tag sets nothing. The record texts are
    // words of letters outside the Latin script, so the check below can tell
    // them from the fixed words around them.
    const [w1, w2, w3, w4, w5] = wordsOutsideLatin(5, 5, "lower");
    const summary = `${w1} ${w2} ${w3}?`;
    const answer = `${w4} ${w5}`;
    const seeded = agentWrite("alpha", {
      owner_language: "fr",
      changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
    });
    expect(seeded).toMatchObject({ status: "ok" });
    expect(seeded).not.toHaveProperty("language");
    const listed = await o2b([]);
    expect(listed.returncode).toBe(0);
    expect(listed.stdout.split("\n")[0]).toBe("Pulse board");
    expect(listed.stdout).toContain(`  =al2 question open blocked: ${summary} [agent-1]`);
    const answered = await o2b(["answer", "al2", answer]);
    expect(answered.stdout).toBe("=al2 answer: recorded\n");
    const shown = await o2b(["show", "al2"]);
    expect(shown.stdout).toContain("=al2 question, answered (round 1), project alpha");
    expect(shown.stdout).toContain(`  summary: ${summary}`);
    expect(shown.stdout).toContain("  waiting: blocked");
    expect(shown.stdout).toMatch(new RegExp(`  answer, round 1, human, \\S+: ${answer}`, "u"));
    // The record texts are the only letters beyond the Latin script printed.
    const printed = [listed.stdout, shown.stdout, answered.stdout]
      .join("\n")
      .replaceAll(summary, "")
      .replaceAll(answer, "");
    expect(printed).not.toMatch(/(?!\p{Script=Latin})\p{L}/u);
    const json = JSON.parse((await o2b(["show", "al2", "--json"])).stdout);
    expect(json).toMatchObject({ status: "ok" });
    expect(JSON.stringify(json)).not.toMatch(/"language"|language_note|Board language/u);
  });
});

describe("the display name of a project (change pulse-project-names, D6)", () => {
  /** The owner names the project of `key` `name`, as `o2b brain pulse name` would. */
  function nameProject(key: string, name: string): void {
    appendRecord(openStore({ root: join(parent, "store"), device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "setting-entry",
      agent: "owner",
      body: {
        key: "pulse.project_names",
        entry: `${key} ${name}`,
        present: true,
        authority: "human",
      },
    });
  }

  test("the listing prints the name on the group line and the item label, in the same order", async () => {
    await init();
    raise("my-app", "Which database?");
    const token = raise("site", "Ship the page?");
    const before = (await o2b([])).stdout;
    nameProject("my-app", "My App");
    const listed = await o2b([]);
    expect(listed.returncode).toBe(0);
    expect(listed.stdout).toBe(before.replace("\nmy-app\n", "\nMy App\n"));
    const shown = await o2b(["show", token]);
    expect(shown.stdout).toContain("project site");
    nameProject("site", "Aardvark");
    const named = (await o2b([])).stdout.split("\n");
    expect(named.indexOf("My App")).toBeLessThan(named.indexOf("Aardvark"));
    expect((await o2b(["show", token])).stdout).toContain("project Aardvark");
  });

  test("--json keeps every field and adds project_name beside every project", async () => {
    await init();
    const mine = raise("my-app", "Which database?");
    raise("site", "Ship the page?");
    const answered = await o2b(["answer", mine, "Postgres"]);
    expect(answered.returncode).toBe(0);
    const before = JSON.parse((await o2b(["--json"])).stdout) as Record<string, unknown>;
    nameProject("my-app", "My App");
    const after = JSON.parse((await o2b(["--json"])).stdout) as {
      groups: Array<Record<string, unknown>>;
      replies: Array<Record<string, unknown>>;
    };
    expect(after.groups.map((g) => [g["project"], g["project_name"]])).toEqual([
      ["my-app", "My App"],
      ["site", null],
    ]);
    expect(after.replies.map((r) => [r["project"], r["project_name"]])).toEqual([
      ["my-app", "My App"],
    ]);
    const strip = (doc: Record<string, unknown>) =>
      JSON.parse(JSON.stringify(doc, (key, value) => (key === "project_name" ? undefined : value)));
    expect(strip(after)).toEqual(strip(before));
    expect(before["groups"]).toEqual(
      (before["groups"] as Array<Record<string, unknown>>).map((g) => ({
        ...g,
        project_name: null,
      })),
    );
  });
});

/*
 * The listing and the notice (change pulse-notices, D6; the compact board
 * of the read): the listing follows the order of B2, a notice shows no
 * deadline and no stale mark, `show` prints the deadline a 2.3.1 record
 * stored, and the owner's `done` and `withdraw` end a notice.
 */
describe("the listing and the notices (change pulse-notices, D6)", () => {
  test("the listing lists the asks before the notices, newest first, with no deadline and no stale mark", async () => {
    await init();
    raise("alpha", "Which database?");
    agentWrite("alpha", {
      changes: [
        { action: "raise", kind: "notice", summary: "The oldest notice" },
        { action: "raise", kind: "notice", summary: "The newest notice" },
      ],
    });
    // The notice an agent raises silently for four days: no stale mark on it.
    const shown = await o2b([]);
    expect(shown.returncode).toBe(0);
    const lines = shown.stdout.split("\n");
    const lineOf = (text: string): number => lines.findIndex((l) => l.includes(text));
    expect(lineOf("The newest notice")).toBeLessThan(lineOf("The oldest notice"));
    expect(lineOf("Which database?")).toBeLessThan(lineOf("The newest notice"));
    for (const line of lines.filter((l) => l.includes("notice"))) {
      expect(line).not.toContain("stale");
      expect(line).not.toMatch(/\(\d{4}-\d{2}-\d{2}\)/u); // no deadline of its own
    }
    const json = JSON.parse((await o2b(["--json"])).stdout);
    const alpha = json.groups.find((g: { project: string }) => g.project === "alpha");
    expect(alpha.items.map((i: { token: string; kind: string }) => [i.token, i.kind])).toEqual([
      ["al1", "question"],
      ["al3", "notice"],
      ["al2", "notice"],
    ]);
    for (const item of alpha.items.filter((i: { kind: string }) => i.kind === "notice")) {
      expect(item.deadline).toBeNull();
      expect(item.stale).toBe(false);
    }
  });

  test("a notice an agent left silent for four days is not stale in the listing; a question is", async () => {
    await init();
    raise("alpha", "Which database?");
    agentWrite("alpha", { changes: [{ action: "raise", kind: "notice", summary: "A result" }] });
    // Refresh with the clock four days on (in-process, so setSystemTime holds).
    const fourDaysOn = Date.now() + 4 * 24 * 60 * 60 * 1000;
    const handle = onMachine(() => openStore({ root: env[STORE_ROOT_ENV]!, device: "dev-a" }));
    // The fold is a pure function of the records and the clock: fold the
    // stream in memory at the four-days clock.
    const items = onMachine(() => {
      const records = readStreamRecords(join(parent, "store"), "shared", { stream: PULSE_STREAM });
      return [...foldPulse(records.records, { now: fourDaysOn }).items.values()].map((i) => ({
        kind: i.fields.kind,
        stale: i.stale,
      }));
    });
    const byKind = Object.fromEntries(items.map((i) => [i.kind, i.stale]));
    expect(byKind["question"]).toBe(true);
    expect(byKind["notice"]).toBe(false);
  });

  test("show prints the deadline a 2.3.1 record stored for a notice", async () => {
    await init();
    const root = join(parent, "store");
    const a = onMachine(() => openStore({ root, device: "dev-a" }));
    onMachine(() => {
      appendForeignItem(a, {
        project: "alpha",
        summary: "Recorded with a deadline",
        deadline: "2026-12-20",
      });
    });
    const shown = await o2b(["show", "1"]);
    expect(shown.returncode).toBe(0);
    expect(shown.stdout).toContain("2026-12-20");
    // The listing and the compact read show none.
    const json = JSON.parse((await o2b(["--json"])).stdout);
    const notice = json.groups
      .find((g: { project: string }) => g.project === "alpha")
      .items.find((i: { kind: string }) => i.kind === "notice");
    expect(notice.deadline).toBeNull();
  });

  test("done and withdraw end a notice with human authority", async () => {
    await init();
    const seen = raise("alpha", "A result to read");
    // The token the notice raise returned names the question; raise a notice properly.
    const answer = agentWrite("alpha", {
      changes: [{ action: "raise", kind: "notice", summary: "A result to end" }],
    });
    if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
    const notice = answer.results[0]!.token!;
    const done = await o2b(["done", notice]);
    expect(done.returncode).toBe(0);
    expect(lastTransition("closed").body).toMatchObject({ authority: "human" });
    const withdrawn = await o2b(["withdraw", notice]);
    expect(withdrawn.returncode).toBe(0);
    expect(lastTransition("withdrawn").body).toMatchObject({ authority: "human" });
    expect(seen).toBeTruthy();
  });
});
