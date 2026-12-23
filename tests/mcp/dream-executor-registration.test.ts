/**
 * The server of a dream session registers the work it may hand out. When the
 * registration of the task board brings nothing, the server refuses to start
 * by the name of its function, before it opens a run or answers a line,
 * instead of folding a board item with the traits of no operation.
 */
import { afterAll, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { MissingOperationError } from "../../src/core/paths/index.ts";
import { serveDreamExecutor } from "../../src/mcp/dream-executor.ts";

const folder = mkdtempSync(join(tmpdir(), "o2b-executor-registration-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Serve one line to a session that belongs to no run. */
async function serveOneLine(): Promise<{ outcome: unknown; answered: string; said: string }> {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
  const outcome = await serveDreamExecutor({
    env: {},
    configPath: join(folder, "config.yaml"),
    vault: null,
    stdin,
    stdout,
    stderr,
  }).catch((error: unknown) => error);
  return {
    outcome,
    answered: String(stdout.read() ?? ""),
    said: String(stderr.read() ?? ""),
  };
}

/** A name no module registers: in shared mode the process holds the work of the board already. */
const UNREGISTERED = "board-work-of-this-test";

test("the server refuses by name when the work of the board is not registered", async () => {
  mock.module("../../src/core/maintenance/board-dream-work.ts", () => ({
    BOARD_DREAM_WORK: UNREGISTERED,
  }));
  const without = await serveOneLine();
  expect(without.outcome).toBeInstanceOf(MissingOperationError);
  expect((without.outcome as Error).message).toContain("serveDreamExecutor");
  expect((without.outcome as Error).message).toContain("work operations of the board");
  expect(without.answered).toBe("");
  expect(without.said).toBe("");

  // With the work registered the same call reaches the check of its run.
  const { openDream } = await import("../../src/core/dream/index.ts");
  const { registerDreamWorkOperation } = await openDream().queue();
  registerDreamWorkOperation({
    name: UNREGISTERED,
    ask: { question: "same?", answer: "choice" },
  } as unknown as Parameters<typeof registerDreamWorkOperation>[0]);
  const registered = await serveOneLine();
  expect(registered.outcome).toBe(2);
  expect(registered.answered).toBe("");
  expect(registered.said).toContain("refuses to start");
});
