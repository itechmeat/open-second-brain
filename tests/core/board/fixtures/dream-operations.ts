/**
 * Shared fixtures of the board's queue operation tests (task-board WP14
 * 14.1b and 14.1c): a store whose device is the dream owner, a linked
 * folder whose Claude Code sessions are admitted, the board's part of a
 * pass (the accepted answers applied first, then the step), and a fake
 * launched agent that takes and answers through the MCP dream executor in
 * this process. Nothing here keeps state between tests.
 */
import { TEST_DREAM } from "../../../helpers/board-dream.ts";
import { testPlace } from "../../../helpers/dream-place.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runBoardDreamStep } from "../../../../src/core/board/dream-step.ts";
import { readScanLedger, type ScanEntry } from "../../../../src/core/board/scan-ledger.ts";
import { readDreamOwner } from "../../../../src/core/dream/owner/owner.ts";
import type { DreamWorkItem } from "../../../../src/core/dream/queue/fold.ts";
import {
  applyAccepted,
  dreamQueueOn,
  readDreamWork,
  type DreamQueue,
} from "../../../../src/core/dream/queue/queue.ts";
import * as dreamSession from "../../../../src/core/paths/index.ts";
import { createDreamRun } from "../../../../src/core/dream/queue/run-record.ts";
import { writeVaultPointer } from "../../../../src/core/brain/portability/pointer.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { BOARD_HOST } from "../../../../src/core/install/board-host.ts";
import { openDreamExecutor } from "../../../../src/mcp/dream-executor.ts";
import { dreamEnv, ownDream, readsOf, type DreamEnv } from "./dream.ts";
import { writeClaudeTranscript, type FixtureTurn } from "./intake.ts";
import { writeSource } from "./projection.ts";
import { testDreamExecutor, testDreamOperations } from "../../../helpers/dream-operations.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

/** A run of the dream agent, for tests that open its session themselves. */
export { createDreamRun };

export const CANDIDATES = "board-candidates";
export const SAME = "board-same";
export const ROUTE = "board-route";

/** A store env whose device owns the dream, with a folder linked to its vault. */
export interface OpsEnv {
  readonly d: DreamEnv;
  readonly linked: string;
  readonly store: () => StoreHandle;
}

/** See {@link OpsEnv}; `own: false` leaves the brain without a dream owner. */
export function opsEnv(prefix: string, options: { readonly own?: boolean } = {}): OpsEnv {
  const d = dreamEnv(prefix, { switched: true });
  writeSource(d.e.vault);
  if (options.own !== false) ownDream(d.e);
  const linked = join(d.e.parent, "linked");
  mkdirSync(linked, { recursive: true });
  writeVaultPointer(linked, d.e.vault);
  return { d, linked, store: d.store };
}

/** The path of the Claude Code log of `session` under the env's home folder. */
export function logPath(env: OpsEnv, session: string): string {
  return join(env.d.home, ".claude", "projects", "-p", `${session}.jsonl`);
}

/**
 * Write the Claude Code log of `session` holding `turns`, every line
 * recording `cwd` (the linked folder by default); its path. Writing it
 * again with more turns appends lines: the earlier bytes are the same.
 */
export function writeLog(
  env: OpsEnv,
  session: string,
  turns: ReadonlyArray<FixtureTurn>,
  cwd: string = env.linked,
): string {
  const path = writeClaudeTranscript(logPath(env, session), session, turns);
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  writeFileSync(
    path,
    lines.map((line) => JSON.stringify({ ...JSON.parse(line), cwd })).join("\n") + "\n",
  );
  return path;
}

/** `count` plain turns, user and assistant in turn, from `start`. */
export function plainTurns(count: number, start = 0): FixtureTurn[] {
  return Array.from({ length: count }, (_, i) => {
    const n = start + i;
    return n % 2 === 0
      ? { role: "user" as const, text: `Turn ${n} from the user about the garden` }
      : { role: "assistant" as const, text: `Turn ${n} from the assistant about the garden` };
  });
}

/** The queue of the env's store, gated like any caller outside a pass. */
export function queueOf(env: OpsEnv): DreamQueue {
  return dreamQueueOn(env.store(), {
    place: testPlace(),
    vault: env.d.e.vault,
    writer: "o2b",
    preferencePageProse: testDreamOperations.preferencePageProse,
    boardTopics: BOARD_TOPICS,
    boardHost: BOARD_HOST,
  });
}

/**
 * The board's part of one live pass on the owner's device: the accepted
 * answers applied (the top of the pass) with the logs read before it, as
 * `dream()` applies them, then the board step with the same reads.
 */
export async function boardPass(env: OpsEnv) {
  return boardPassWith(env, await readsOf(env.d));
}

/** {@link boardPass} with the reads the caller made. */
export function boardPassWith(env: OpsEnv, reads: Awaited<ReturnType<typeof readsOf>> | null) {
  try {
    applyAccepted(queueOf(env), reads === null ? {} : { boardReads: reads });
  } catch {
    // As the pass's own apply (`applyAtPassStart`): a queue that cannot be read applies nothing.
  }
  return runBoardDreamStep({
    topics: BOARD_TOPICS,
    dream: TEST_DREAM,
    boardHost: BOARD_HOST,
    place: testPlace(),
    vault: env.d.e.vault,
    store: env.store(),
    nowMs: Date.now(),
    owned: true,
    ...(reads !== null ? { reads } : {}),
  });
}

/**
 * The accepted answers applied as the top of a live pass applies them:
 * with the logs read before it (a `board-candidates` apply takes its
 * turns from them, never from its item).
 */
export async function applyWithReads(env: OpsEnv) {
  const reads = await readsOf(env.d);
  return applyAccepted(queueOf(env), reads === null ? {} : { boardReads: reads });
}

/** The items of `operation` the queue holds, in queue order. */
export function itemsOf(env: OpsEnv, operation: string = CANDIDATES): DreamWorkItem[] {
  const state = readDreamWork(env.store());
  return state.order
    .map((id) => state.items.get(id)!)
    .filter((item) => item.body.operation === operation);
}

/** The ledger entry of `path`. */
export function ledgerOf(env: OpsEnv, path: string): ScanEntry | undefined {
  return readScanLedger(env.store().storeId).entries[path];
}

/** Where a scan of the logs that ended early goes on, by the ledger; `null` after a whole one. */
export function scanPlaceOf(env: OpsEnv) {
  return readScanLedger(env.store().storeId).scanAfter ?? null;
}

/** One quote of an answer. */
export function quote(
  turn: number,
  text: string,
  stance = "request",
  role: "user" | "assistant" = "user",
) {
  return { turn, role, quote: text, stance };
}

/**
 * The fake launched agent: a run of this device's dream owner over
 * `operations`, served by the MCP dream executor in this process through
 * the entry its stdio server uses (`handleAsync`, which serves an item
 * before the take hands it); every item it is handed is answered with
 * `answer(item)` (an answer's `value`), or left unanswered when that is
 * `undefined`. The items handed out and the executor's answer to each.
 * `privateAllowed: false` makes a run that may not see private work.
 */
export async function fakeAgent(
  env: OpsEnv,
  answer: (item: Record<string, unknown>) => unknown,
  operations: ReadonlyArray<string> = [CANDIDATES],
  options: { readonly privateAllowed?: boolean } = {},
): Promise<Array<{ item: Record<string, unknown>; result: Record<string, unknown> | null }>> {
  const store = env.store();
  const owner = readDreamOwner(store).owner!;
  const run = createDreamRun(store.deviceStateDir, {
    ownerRevision: owner.revision,
    budgetMs: 600_000,
    operations,
    privateAllowed: options.privateAllowed ?? true,
    itemBudget: 1000,
    agent: "fake-agent",
  });
  const { record, ...credential } = run;
  const credentialEnv = String(
    Object.entries(dreamSession).find(
      ([name]) => name.startsWith("DREAM_") && name.endsWith("_ENV") && name !== "DREAM_RUN_ENV",
    )?.[1],
  );
  const opened = openDreamExecutor({
    dream: testDreamExecutor,
    preferencePageProse: testDreamOperations.preferencePageProse,
    boardTopics: BOARD_TOPICS,
    env: {
      [dreamSession.DREAM_RUN_ENV]: record.run,
      [credentialEnv]: String(Object.values(credential)[0]),
    },
    configPath: env.d.e.configPath,
    vault: null,
  });
  if (!opened.ok) throw new Error(opened.reason);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const out = (await opened.server.handleAsync({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    })) as { result: { content: Array<{ text: string }> } };
    return JSON.parse(out.result.content[0]!.text) as Record<string, unknown>;
  };
  const out: Array<{ item: Record<string, unknown>; result: Record<string, unknown> | null }> = [];
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- one take after the other, as an agent takes
    const took = await call("dream_work_take");
    const item = took["item"] as Record<string, unknown> | null;
    if (item === null || item === undefined) return out;
    const value = answer(item);
    if (value === undefined) {
      out.push({ item, result: null });
      continue;
    }
    out.push({
      item,
      // oxlint-disable-next-line no-await-in-loop -- each item answered before the next take
      result: await call("dream_work_answer", {
        id: item["id"],
        generation: item["generation"],
        value,
        model: "fake-model",
      }),
    });
  }
}

/** The text of every file under `dir` (empty for a folder that does not exist), latin1. */
export function filesText(dir: string): string {
  if (!existsSync(dir)) return "";
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((rel) => join(dir, rel))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, "latin1"))
    .join("\n");
}
