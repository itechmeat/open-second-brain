/**
 * The awaited form of the external-command bridge: the results of
 * `runJsonCommandBridge` (`command-bridge.test.ts`), while the process goes
 * on with other work, and an end at the limit that waits for nobody the
 * command left behind.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { machineCommand } from "../../src/core/paths/index.ts";
import {
  awaitCommand,
  runJsonCommandBridge,
  runJsonCommandBridgeAwaited,
  type JsonCommandBridgeOptions,
} from "../../src/core/reliability/command-bridge.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const ECHO_STDIN = process.platform === "win32" ? "more" : "cat";
const LIMIT_MS = 400;
/** Far under the time the commands below would take by themselves. */
const SOON_MS = 5_000;
const OUTPUT_LIMIT_BYTES = 1024 * 1024;

/** A command line that takes five seconds, on every system. */
const FIVE_SECONDS = machineCommand(`"${process.execPath}" -e "setTimeout(() => {}, 5000)"`)!;

/** A command line that prints `bytes` bytes on `stream`. */
function printing(bytes: number, stream: "stdout" | "stderr"): string {
  const code = `process.${stream}.write('1'.repeat(${bytes}))`;
  return `"${process.execPath}" -e "${code}"`;
}

describe("runJsonCommandBridgeAwaited", () => {
  test.each<[string, string | undefined, JsonCommandBridgeOptions]>([
    ["no command", undefined, {}],
    ["a blank command", "   ", {}],
    ["a command that answers", ECHO_STDIN, {}],
    ["an exit code", "exit 3", {}],
    ["an exit code under a label", "exit 2", { label: "judge command" }],
    ["an answer that is no JSON", "echo not-json", {}],
    ["a command that does not exist", "o2b-no-such-command-here", {}],
    ["a command stopped at the limit", FIVE_SECONDS, { timeoutMs: LIMIT_MS }],
    ["output past the limit", printing(OUTPUT_LIMIT_BYTES + 1, "stdout"), {}],
    ["error output past the limit", printing(OUTPUT_LIMIT_BYTES + 1, "stderr"), {}],
    ["output within the limit", printing(300, "stdout"), {}],
  ])("answers what the synchronous form answers: %s", async (_name, line, options) => {
    const command = machineCommand(line);
    const input = { questions: [1, 2] };
    const awaited = await runJsonCommandBridgeAwaited(command, input, options);
    expect(awaited).toEqual(runJsonCommandBridge(command, input, options));
    expect(Object.isFrozen(awaited)).toBe(true);
  });

  test("leaves the process free while the command runs", async () => {
    let turns = 0;
    const beat = setInterval(() => (turns += 1), 10);
    await runJsonCommandBridgeAwaited(FIVE_SECONDS, {}, { timeoutMs: LIMIT_MS });
    clearInterval(beat);
    expect(turns).toBeGreaterThan(5);
  });
});

describe("awaitCommand", () => {
  const run = (code: string, timeoutMs = 20_000) =>
    awaitCommand({
      command: process.execPath,
      args: ["-e", code],
      timeoutMs,
      maxOutputBytes: OUTPUT_LIMIT_BYTES,
    });

  test("gives the exit code and both streams", async () => {
    expect(await run("console.log('out'); console.error('err'); process.exit(7)")).toEqual({
      status: 7,
      timedOut: false,
      stdout: "out\n",
      stderr: "err\n",
    });
  });

  test("a stop at the limit has no exit code and says it was the limit", async () => {
    const asked = performance.now();
    const ended = await run("setTimeout(() => {}, 30_000)", LIMIT_MS);
    expect(ended).toMatchObject({ status: null, timedOut: true });
    expect(performance.now() - asked).toBeLessThan(SOON_MS);
  });

  test("a stop past the output limit is no time limit", async () => {
    const ended = await run(`process.stdout.write("1".repeat(${2 * OUTPUT_LIMIT_BYTES}))`);
    expect(ended).toMatchObject({ status: null, timedOut: false });
  });

  test("a program that cannot be started rejects", async () => {
    const missing = join(mkTemp("o2b-await-command-"), "absent");
    const started = awaitCommand({
      command: missing,
      args: [],
      timeoutMs: LIMIT_MS,
      maxOutputBytes: OUTPUT_LIMIT_BYTES,
    });
    // oxlint-disable-next-line jest/valid-expect -- Bun's rejects answers a promise
    await expect(started).rejects.toThrow();
  });
});

// POSIX only: `&` of `sh` starts the process that is left behind, and the
// process group that is stopped with it has no counterpart on Windows.
describe.skipIf(process.platform === "win32")("a process the command left behind", () => {
  /** A command whose background child holds the output and writes `late` after two seconds. */
  const leaving = (late: string, then: string): string => `(sleep 2; : > '${late}') & ${then}`;

  test("is stopped with the command at the limit, and does not keep the caller", async () => {
    const late = join(mkTemp("o2b-await-command-"), "late");
    const asked = performance.now();
    const result = await runJsonCommandBridgeAwaited(
      machineCommand(leaving(late, "sleep 30")),
      {},
      {
        timeoutMs: LIMIT_MS,
      },
    );
    expect(result).toEqual({ status: "error", detail: "command exited by signal" });
    expect(performance.now() - asked).toBeLessThan(1_900);
    await Bun.sleep(2_200);
    expect(existsSync(late)).toBe(false);
  });

  test("keeps the caller until the limit when the command has answered, and no longer", async () => {
    const late = join(mkTemp("o2b-await-command-"), "late");
    const asked = performance.now();
    const result = await runJsonCommandBridgeAwaited(
      machineCommand(leaving(late, "echo '[1]'")),
      {},
      {
        timeoutMs: LIMIT_MS,
      },
    );
    const took = performance.now() - asked;
    expect(result).toEqual({ status: "ran", output: [1] });
    expect(took).toBeGreaterThan(LIMIT_MS - 50);
    expect(took).toBeLessThan(1_900);
  });

  test("a command that ignores a polite stop is ended too", async () => {
    const pidFile = join(mkTemp("o2b-await-command-"), "pid");
    await runJsonCommandBridgeAwaited(
      machineCommand(`trap '' TERM; echo $$ > '${pidFile}'; while :; do sleep 0.1; done`),
      {},
      { timeoutMs: LIMIT_MS },
    );
    const pid = Number(readFileSync(pidFile, "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
