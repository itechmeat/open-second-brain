/**
 * Test helper for the board actions (task-board WP5): the context of a
 * caller at local reach, the dates around the real today (the store
 * stamps records with the real clock), and a run that fails the test on a
 * refusal. Nothing here keeps state between tests.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { OWN_STORE } from "../../../helpers/own-store.ts";
import {
  runBoardAction,
  type BoardActionAnswer,
  type BoardActionContext,
  type BoardActionRequest,
} from "../../../../src/core/board/actions.ts";
import { boardPages } from "../../../../src/core/pages/html-state.ts";
import { BOARD_HOST } from "../../../../src/core/install/board-host.ts";
import { clockFilePath } from "../../../../src/core/store/clock-store.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The real date `days` from today (UTC), `YYYY-MM-DD`. */
export function dayFromToday(days: number): string {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}

/** The context of the CLI (human authority) at local reach. */
export function humanContext(over: Partial<BoardActionContext> = {}): BoardActionContext {
  return {
    source: OWN_STORE,
    readable: () => true,
    authority: "human",
    agent: "cli",
    channel: "cli",
    now: new Date(),
    project: null,
    captureProject: null,
    boardHost: BOARD_HOST,
    topics: BOARD_TOPICS,
    pages: boardPages(),
    ...over,
  };
}

/** The context of the tool (agent authority) at local reach. */
export function agentContext(
  agent = "agent-a",
  over: Partial<BoardActionContext> = {},
): BoardActionContext {
  return humanContext({ authority: "agent", agent, channel: "mcp", ...over });
}

/** Run `request`; the answer. */
export function run(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext = humanContext(),
): BoardActionAnswer {
  return runBoardAction(vault, request, context);
}

/** Run `request` and fail the test on a refusal; the answer. */
export function ok(
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext = humanContext(),
): BoardActionAnswer {
  const answer = runBoardAction(vault, request, context);
  if (answer.refusal !== null) throw new Error(`refused: ${JSON.stringify(answer.refusal)}`);
  return answer;
}

/**
 * Move this device's clock of the store at `root` forward to `ms`, so the
 * next records are stamped then: the only way a test gets records younger
 * than others by days (the clock never goes back).
 */
export function clockForward(root: string, ms: number): void {
  const store = openStore({ root, device: "dev-a" });
  const path = clockFilePath(store.deviceStateDir, "dev-a");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ hlc: `${ms}.0` }));
}

export const DAY = DAY_MS;
