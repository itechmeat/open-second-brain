/**
 * The host file of the custom maintenance commands: it runs only an id of
 * its resolution, reports how the command ended and keeps every judgement
 * of that end (names, redaction, error classes) with its caller. Runners
 * share one exit listener and nothing else.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { machineCommand } from "../../../src/core/paths/index.ts";
import { createCustomTaskRunner } from "../../../src/core/runtime/custom-task-host.ts";
import type { CustomCommand, CustomTaskRunner } from "../../../src/core/upkeep/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const EXIT_CHILD = join(import.meta.dir, "..", "..", "helpers", "custom-task-exit-child.ts");

/** What the commands run: each mode writes its file by a rename, so a reader never sees half of it. */
const SCRIPT = String.raw`
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const [mode, out, gate] = process.argv.slice(2);
const write = (value) => {
  fs.writeFileSync(out + ".part", JSON.stringify(value));
  fs.renameSync(out + ".part", out);
};
if (mode === "report") {
  write({ cwd: process.cwd(), stdin: fs.readFileSync(0, "utf8"), env: process.env });
} else if (mode === "fail") {
  process.stderr.write("api_key=abcd1234secretvalue\n");
  process.exit(3);
} else if (mode === "wait") {
  write(process.pid);
  setTimeout(() => {}, 30000);
} else if (mode === "tree") {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  write([process.pid, child.pid]);
  setTimeout(() => {}, 30000);
} else if (mode === "gated") {
  write(process.pid);
  const poll = setInterval(() => {
    if (!fs.existsSync(gate)) return;
    clearInterval(poll);
    process.exit(0);
  }, 20);
}
`;

let dir: string;
let script: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "o2b-custom-host-"));
  script = join(dir, "command.cjs");
  writeFileSync(script, SCRIPT);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

function command(mode: string, ...rest: ReadonlyArray<string>): string {
  return [process.execPath, script, mode, ...rest]
    .map((part, i) => (i === 2 ? part : `"${part}"`))
    .join(" ");
}

function runnerOf(line: string, extra: Partial<CustomCommand> = {}): CustomTaskRunner {
  return createCustomTaskRunner({
    specs: [
      { name: "fx", id: "custom:fx", command: machineCommand(line)!, timeoutSeconds: 30, ...extra },
    ],
  });
}

const run = (runner: CustomTaskRunner, signal?: AbortSignal) =>
  runner.run("custom:fx", {
    env: runner.environment(),
    ...(signal !== undefined ? { signal } : {}),
  });

async function readWhenWritten<T>(path: string): Promise<T> {
  const until = Date.now() + 10_000;
  while (!existsSync(path)) {
    if (Date.now() > until) throw new Error(`${path} was not written`);
    await Bun.sleep(20);
  }
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function expectGone(pids: ReadonlyArray<number>): Promise<void> {
  const until = Date.now() + 5_000;
  while (pids.some(alive)) {
    if (Date.now() > until) throw new Error(`still running: ${pids.filter(alive).join(", ")}`);
    await Bun.sleep(50);
  }
}

describe("one command", () => {
  test("it runs in the home folder with the environment it is handed and a closed input", async () => {
    const out = join(dir, "seen");
    const runner = runnerOf(command("report", out));
    const env = { ...runner.environment(), O2B_FIXTURE_HANDED: "yes" };
    delete (env as Record<string, string | undefined>)["O2B_FIXTURE_LEFT_OUT"];
    process.env["O2B_FIXTURE_LEFT_OUT"] = "set after the caller took its copy";
    try {
      expect(await runner.run("custom:fx", { env })).toEqual({
        status: "exited",
        code: 0,
        signal: null,
        stderr: "",
      });
    } finally {
      delete process.env["O2B_FIXTURE_LEFT_OUT"];
    }
    const seen = await readWhenWritten<{
      cwd: string;
      stdin: string;
      env: Record<string, string>;
    }>(out);
    expect(realpathSync(seen.cwd)).toBe(realpathSync(homedir()));
    expect(seen.stdin).toBe("");
    expect(seen.env["O2B_FIXTURE_HANDED"]).toBe("yes");
    expect(seen.env["O2B_FIXTURE_LEFT_OUT"]).toBeUndefined();
  });

  test("the environment is a copy: a change of it is no change of the process", () => {
    const env = runnerOf("unused").environment();
    expect(env["PATH"] ?? env["Path"]).toBeDefined();
    env["O2B_FIXTURE_COPY"] = "1";
    expect(process.env["O2B_FIXTURE_COPY"]).toBeUndefined();
  });

  test("a declared folder replaces the home folder", async () => {
    const cwd = join(dir, "elsewhere");
    mkdirSync(cwd);
    const out = join(dir, "seen");
    await run(runnerOf(command("report", out), { cwd }));
    expect(realpathSync((await readWhenWritten<{ cwd: string }>(out)).cwd)).toBe(realpathSync(cwd));
  });

  test("a failure is reported with its code and the error output as it was written", async () => {
    // The redaction is the caller's, so the text arrives whole.
    expect(await run(runnerOf(command("fail")))).toEqual({
      status: "exited",
      code: 3,
      signal: null,
      stderr: "api_key=abcd1234secretvalue\n",
    });
  });

  test("a folder that is missing, or is a file, is named and nothing starts", async () => {
    const out = join(dir, "seen");
    const missing = join(dir, "missing");
    expect(await run(runnerOf(command("wait", out), { cwd: missing }))).toEqual({
      status: "not-started",
      error: `custom task fx: cwd does not exist: ${missing}`,
    });
    expect(await run(runnerOf(command("wait", out), { cwd: script }))).toEqual({
      status: "not-started",
      error: `custom task fx: cwd is not a directory: ${script}`,
    });
    expect(existsSync(out)).toBe(false);
  });

  test("an id the resolution does not hold is refused and nothing starts", async () => {
    const out = join(dir, "seen");
    const runner = runnerOf(command("report", out));
    await expect(runner.run("custom:other", { env: runner.environment() })).rejects.toThrow(
      "no custom task custom:other is configured",
    );
    await Bun.sleep(200);
    expect(existsSync(out)).toBe(false);
  });

  test("past its limit the command ends with everything it started", async () => {
    const out = join(dir, "pids");
    const ended = await run(runnerOf(command("tree", out), { timeoutSeconds: 4 }));
    expect(ended).toEqual({ status: "timed-out", timeoutMs: 4000 });
    await expectGone(await readWhenWritten<number[]>(out));
  });

  test("a stop of the caller ends the command, and one given before keeps it from starting", async () => {
    const out = join(dir, "pids");
    const stop = new AbortController();
    const running = run(runnerOf(command("tree", out)), stop.signal);
    const pids = await readWhenWritten<number[]>(out);
    stop.abort();
    expect(await running).toEqual({ status: "aborted" });
    await expectGone(pids);

    const never = join(dir, "never");
    expect(await run(runnerOf(command("report", never)), stop.signal)).toEqual({
      status: "aborted",
    });
    expect(existsSync(never)).toBe(false);
  });

  test.skipIf(IS_WINDOWS)(
    "the outcome is the shell's: what it left behind ends at the limit",
    async () => {
      const out = join(dir, "pid");
      const started = Date.now();
      const ended = await run(runnerOf(`${command("wait", out)} & exit 0`, { timeoutSeconds: 4 }));
      expect(ended.status).toBe("exited");
      expect(Date.now() - started).toBeLessThan(1500);
      const pid = await readWhenWritten<number>(out);
      expect(alive(pid)).toBe(true);
      await expectGone([pid]);
    },
  );
});

describe("two runners in one process", () => {
  test("the end of one leaves the command of the other to run to its own end", async () => {
    const gate = join(dir, "gate");
    const [first, second] = [join(dir, "first"), join(dir, "second")];
    const stop = new AbortController();
    const one = run(runnerOf(command("wait", first)), stop.signal);
    const two = run(runnerOf(command("gated", second, gate)));
    const onePid = await readWhenWritten<number>(first);
    const twoPid = await readWhenWritten<number>(second);

    stop.abort();
    expect(await one).toEqual({ status: "aborted" });
    await expectGone([onePid]);
    expect(alive(twoPid)).toBe(true);

    writeFileSync(`${gate}.part`, "");
    renameSync(`${gate}.part`, gate);
    expect(await two).toEqual({ status: "exited", code: 0, signal: null, stderr: "" });
  });

  test("they add one exit listener, and it ends the commands of both", async () => {
    const folder = join(dir, "pids");
    mkdirSync(folder);
    const child = Bun.spawnSync([process.execPath, EXIT_CHILD, script, folder], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect([child.exitCode, child.stderr.toString()]).toEqual([0, ""]);
    const pids = await Promise.all(
      ["first", "second"].map((name) => readWhenWritten<number>(join(folder, name))),
    );
    // Windows has no process group: the listener is the one of POSIX.
    expect(child.stdout.toString()).toBe(IS_WINDOWS ? "0" : "1");
    if (IS_WINDOWS) for (const pid of pids) process.kill(pid);
    await expectGone(pids);
  });
});
