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

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import {
  pulseWrite,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../src/core/pulse/handler.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { listShards } from "../../src/core/store/shard-list.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { partitionDir } from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { appendForeignItem } from "../core/pulse/fixtures/foreign-item.ts";
import { commandLine, writeMachineConfig } from "../core/pulse/fixtures/trigger.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let parent: string;
let env: Record<string, string>;
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "osb-pulse-cli-"));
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
        caller: { group, agent: "agent-1", session: null, authority: "agent" },
        configPath: env["OPEN_SECOND_BRAIN_CONFIG"]!,
      },
      input,
    ),
  );
}

function raise(group: string, summary: string, extra: Record<string, unknown> = {}): string {
  const answer = agentWrite(group, {
    changes: [{ action: "raise", kind: "question", summary, waiting: "blocked", ...extra }],
  });
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.number!;
}

function close(group: string, number: string, extra: Record<string, unknown> = {}): void {
  const answer = agentWrite(group, { changes: [{ action: "close", number, ...extra }] });
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
}

const records = () =>
  readStreamRecords(join(parent, "store"), "shared", { stream: PULSE_STREAM }).records;

const yesterday = (): string => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

/** An item of `dev-b` displaced from 1 by `dev-a`'s earlier claim of slot 1. */
function displacedOnDevB(summary: string): void {
  const b = onMachine(() => openStore({ root: join(parent, "store"), device: "dev-b" }));
  appendForeignItem(b, { project: "alpha", summary });
}

const lastState = () => records().findLast((r) => r.kind === "pulse-state")!;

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
    expect(displaced.stdout).toContain("1@dev-b");
    const json = JSON.parse((await o2b(["show", "1@dev-b", "--json"])).stdout);
    expect(json.items[0]).toMatchObject({ number: "1@dev-b", displaced: true, project: "alpha" });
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
    const answer = records().findLast((r) => r.kind === "pulse-answer")!;
    expect(answer.body).toMatchObject({ text: "Postgres", authority: "human" });
    const next = agentWrite("alpha", { lines: { now: "reading replies" } });
    expect(next).toMatchObject({
      status: "ok",
      board: { items: [{ number, state: "answered" }] },
      replies: [{ number, answer: "Postgres" }],
    });
  });

  test("answer takes its text from a file", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const file = join(parent, "answer.txt");
    writeFileSync(file, "SQLite\n");
    expect((await o2b(["answer", number, "--text-file", file])).returncode).toBe(0);
    expect(records().findLast((r) => r.kind === "pulse-answer")!.body["text"]).toBe("SQLite");
  });

  test("done from a folder outside the item's project closes it with human authority", async () => {
    await init();
    const number = raise("alpha", "Which database?");
    const elsewhere = join(parent, "elsewhere");
    mkdirSync(elsewhere);
    const result = await runCli(["brain", "pulse", "done", number], { env, cwd: elsewhere });
    expect(result.returncode).toBe(0);
    expect(lastState().body).toMatchObject({ state: "done", authority: "human" });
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
      state: "withdrawn",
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
    expect(records().findLast((r) => r.kind === "pulse-reopen")!.body).toMatchObject({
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
    expect(records().map((r) => r.kind)).toContain("pulse-archive");
    expect(records().findLast((r) => r.kind === "pulse-checkpoint")!.body).toMatchObject({
      project: "alpha",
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
    expect(lastState().body).toMatchObject({ state: "withdrawn", authority: "human" });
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
