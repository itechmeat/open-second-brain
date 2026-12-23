/**
 * Missing host inputs of the board's portable operations fail explicitly
 * and before any read or write (OpenSpec change `cut-remaining-cycles`,
 * design Decision 2 and the host-input requirements of the spec delta).
 *
 * The board receives its session facts and view target resolution from
 * its callers; a caller that omits them gets a named refusal instead of
 * an operation that reads process state or does nothing.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { runBoardAction } from "../../../src/core/board/actions.ts";
import { captureItems } from "../../../src/core/board/capture.ts";
import { readBoardDreamLogs } from "../../../src/core/board/dream-reads.ts";
import { clearSessionPaths } from "../../../src/core/store/session-paths-clear.ts";
import {
  readSessionPaths,
  recordSessionTranscriptPath,
} from "../../../src/core/board/session-paths.ts";
import { readSessionTurns } from "../../../src/core/board/provenance.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const missingName = (err: unknown): string =>
  typeof err === "object" && err !== null && "name" in err ? String(err.name) : "";

function throwsNamed(fn: () => unknown, name: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect(missingName(caught)).toBe(name);
}

describe("board host inputs are required", () => {
  test("runBoardAction without its host record throws by name", () => {
    env = makeStoreEnv("o2b-board-host-action-");
    const e = env;
    throwsNamed(
      () =>
        runBoardAction(e.vault, { action: "show" }, {
          readable: () => true,
          authority: "human",
          agent: "cli",
          channel: "cli",
          now: new Date(),
          project: null,
          captureProject: null,
          configPath: e.configPath,
        } as never),
      "BoardHostMissingError",
    );
  });

  test("captureItems without its host record throws by name", () => {
    env = makeStoreEnv("o2b-board-host-capture-");
    const e = env;
    throwsNamed(
      () =>
        captureItems(e.vault, [{ kind: "next-step", title: "Host input", quote: "Host input" }], {
          channel: "cli",
          agent: "cli",
          readable: () => true,
          now: new Date(),
          directory: null,
          session: "s-1",
          configPath: e.configPath,
        } as never),
      "BoardHostMissingError",
    );
  });

  test("readBoardDreamLogs without its host record rejects by name", async () => {
    env = makeStoreEnv("o2b-board-host-reads-");
    const e = env;
    await expect(
      readBoardDreamLogs(e.vault, { configPath: e.configPath } as never),
    ).rejects.toMatchObject({ name: "BoardHostMissingError" });
  });

  test("readSessionTurns without its session host rejects by name", async () => {
    await expect(
      readSessionTurns("/nonexistent/session.jsonl", undefined as never),
    ).rejects.toMatchObject({
      name: "SessionHostMissingError",
    });
  });

  test("session-paths operations without their view target host throw by name", () => {
    env = makeStoreEnv("o2b-board-host-paths-");
    const e = env;
    const home = {
      storeId: "store-1",
      storeRoot: e.storeRoot,
      vault: e.vault,
      configPath: e.configPath,
    } as never;
    throwsNamed(() => readSessionPaths(home), "ViewTargetHostMissingError");
    throwsNamed(
      () =>
        recordSessionTranscriptPath(home, "s-1", "/tmp/s-1.jsonl", new Date(), {
          held: () => true,
        } as never),
      "ViewTargetHostMissingError",
    );
    throwsNamed(() => clearSessionPaths(home), "ViewTargetHostMissingError");
  });
});
