/**
 * Test helper for capture (task-board WP9; shared by `capture-kinds`,
 * `capture-retries`, `capture-projected` and `capture-order`): the
 * context of a capture at local reach, items by kind, the board read back
 * and the records a call wrote. Nothing here keeps state between tests.
 */
import { OWN_STORE } from "../../../helpers/own-store.ts";
import { readLocal } from "../../../../src/core/board/action-writes.ts";
import {
  captureItems,
  type CaptureAnswer,
  type CaptureContext,
  type CaptureResult,
} from "../../../../src/core/board/capture.ts";
import type { BoardCard } from "../../../../src/core/board/fold-types.ts";
import { configuredBoardStore } from "../../../../src/core/board/read.ts";
import { BOARD_HOST } from "../../../../src/core/install/board-host.ts";
import { boardRecords } from "./projection.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

/** The context of an agent's capture over MCP at local reach, in session `s-1`, no directory. */
export function agentCapture(over: Partial<CaptureContext> = {}): CaptureContext {
  return {
    source: OWN_STORE,
    channel: "mcp",
    agent: "agent-a",
    readable: () => true,
    now: new Date(),
    directory: null,
    // The home folder the store environment of the test sets.
    homeDir: process.env["HOME"] ?? "",
    session: "s-1",
    boardHost: BOARD_HOST,
    ...over,
  };
}

/** The context of a person's capture through the CLI at local reach. */
export function humanCapture(over: Partial<CaptureContext> = {}): CaptureContext {
  return agentCapture({ channel: "cli", agent: "cli", ...over });
}

/** An item of `kind` titled `title`, its quote `quote` (the title when absent). */
export function captured(
  kind: string,
  title: string,
  quote: string = title,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return { kind, title, quote, ...over };
}

/** Capture `items` in the configured store; the answer. */
export function capture(
  vault: string | null,
  items: ReadonlyArray<Record<string, unknown>>,
  context: CaptureContext = agentCapture(),
): CaptureAnswer {
  return captureItems(vault, items, context);
}

/** The only result of a one-item capture, failing the test on a whole refusal. */
export function one(answer: CaptureAnswer): CaptureResult {
  if (answer.refused !== null) throw new Error(`refused: ${JSON.stringify(answer.refused)}`);
  if (answer.results.length !== 1) throw new Error(`results: ${answer.results.length}`);
  return answer.results[0]!;
}

/** This device's board fold on the configured store. */
export function boardFold() {
  const store = configuredBoardStore(OWN_STORE);
  if (store === null) throw new Error("no store");
  return readLocal(store, BOARD_TOPICS.foldTopics).fold;
}

/** Every card of this device's board. */
export function cards(): BoardCard[] {
  return [...boardFold().cards.values()];
}

/** The card whose short identity is `identity`. */
export function cardOf(identity: string | null): BoardCard {
  const found = cards().find((c) => c.identity === identity);
  if (found === undefined) throw new Error(`no card ${String(identity)}`);
  return found;
}

/** The `board` records of the private partition of the store at `root`, with their shard's device. */
export function privateBoard(root: string) {
  return boardRecords(root, "private");
}
