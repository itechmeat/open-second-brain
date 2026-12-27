/**
 * Unit tests for the shared external-command JSON bridge
 * (continuity-hygiene-freshness suite, Task 1).
 *
 * The bridge is the single sanctioned boundary for consulting an
 * external command with JSON on stdin and reading JSON from stdout.
 * Contract pinned here: skipped on absent command, ran with parsed
 * output on success, error (never throw) on non-zero exit, malformed
 * JSON, signal kill, or timeout - the fail-open semantics
 * `src/core/search/bench/judge.ts` shipped with.
 */

import { describe, expect, test } from "bun:test";

import { machineCommand, type MachineCommand } from "../../src/core/paths/index.ts";
import { runJsonCommandBridge } from "../../src/core/reliability/command-bridge.ts";

/**
 * A shell command that copies stdin to stdout. The bridge runs commands
 * under `cmd.exe` on Windows, which has no `cat`; `more` is its built-in
 * pass-through (it appends a CRLF, which JSON.parse ignores).
 */
const ECHO_STDIN = machineCommand(process.platform === "win32" ? "more" : "cat")!;

describe("runJsonCommandBridge", () => {
  test("skips when the command is undefined or blank", () => {
    expect(runJsonCommandBridge(undefined, { a: 1 })).toEqual({ status: "skipped" });
    expect(runJsonCommandBridge("" as MachineCommand, { a: 1 })).toEqual({ status: "skipped" });
    expect(runJsonCommandBridge("   " as MachineCommand, { a: 1 })).toEqual({ status: "skipped" });
  });

  test("runs the command, passes input JSON on stdin, parses stdout JSON", () => {
    const result = runJsonCommandBridge(ECHO_STDIN, { questions: [1, 2] });
    expect(result.status).toBe("ran");
    if (result.status === "ran") {
      expect(result.output).toEqual({ questions: [1, 2] });
    }
  });

  test("reports error with exit status on non-zero exit", () => {
    const result = runJsonCommandBridge(machineCommand("exit 3"), {});
    expect(result).toEqual({ status: "error", detail: "command exited 3" });
  });

  test("labels error details when a label is supplied", () => {
    const result = runJsonCommandBridge(machineCommand("exit 2"), {}, { label: "judge command" });
    expect(result).toEqual({ status: "error", detail: "judge command exited 2" });
  });

  test("reports error on malformed stdout JSON instead of throwing", () => {
    const result = runJsonCommandBridge(machineCommand("echo not-json"), {});
    expect(result.status).toBe("error");
  });

  test("reports error on timeout instead of hanging or throwing", () => {
    const result = runJsonCommandBridge(machineCommand("sleep 5"), {}, { timeoutMs: 100 });
    expect(result.status).toBe("error");
  });

  test("result objects are frozen", () => {
    const result = runJsonCommandBridge(ECHO_STDIN, {});
    expect(Object.isFrozen(result)).toBe(true);
  });
});
