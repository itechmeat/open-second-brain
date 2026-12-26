/**
 * A queue of closed questions and the sessions of the dream executor that
 * take from it, in this process: the clock is the fixture's and moves only
 * when a test moves it, and every tool call goes through the entry of the
 * stdio server, its answer held to the size limit of a take.
 */
import { expect } from "bun:test";
import { join } from "node:path";

import { DREAM_RUN_ENV, DREAM_TOKEN_ENV } from "../../src/core/paths/index.ts";
import { openDream } from "../../src/core/dream/index.ts";
import { openDreamExecutor, TAKE_ANSWER_MAX_BYTES } from "../../src/mcp/dream-executor.ts";
import { createDreamRun } from "../core/board/fixtures/dream-operations.ts";
import { closedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { BOARD_TOPICS } from "../helpers/board-topics.ts";
import { testDreamExecutor, testDreamOperations } from "../helpers/dream-operations.ts";
import { FIXTURE_CLOSED, registerFixtureOperations } from "../helpers/dream-queue-fixtures.ts";

const { produceWork, readDreamOwner, readDreamWork } = await openDream().queue();

const PINNED = ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;

/** An item as a take hands it out, whole or one part of it. */
export interface HandedItem {
  readonly id: string;
  readonly generation: number;
  readonly part?: number;
  readonly parts?: number;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface TestSession {
  /** What one take hands out; empty when nothing is left. */
  take(): Promise<HandedItem[]>;
  /** Answer `items`; the status of each. */
  answer(items: ReadonlyArray<HandedItem>): Promise<string[]>;
  finish(): Promise<void>;
  /** The same run on a server started again: what the first one kept in memory is gone. */
  restarted(): TestSession;
}

export function dreamSessions() {
  const before = PINNED.map((key) => [key, process.env[key]] as const);
  const f = closedFixture();
  const operations = registerFixtureOperations("release");
  process.env["O2B_DEVICE_ID"] = "dev-a";
  process.env["XDG_STATE_HOME"] = join(f.m.parent, "state", "dev-a");
  process.env["LOCALAPPDATA"] = join(f.m.parent, "state", "dev-a");

  /** Queue the question `name` with `payload`; its id. */
  const produce = (name: string, payload: Readonly<Record<string, unknown>>): string =>
    produceWork(f.queue, {
      operation: FIXTURE_CLOSED,
      subject: name,
      occurrence: `2026-12-01/${name}`,
      input: name,
      prompt_version: "1",
      schema_version: "1",
      answer_schema: { enum: ["yes", "no"] },
      after: [],
      resources: [],
      evidence: [`ev-${name}`],
      payload: { name, ...payload },
      sources: ["shared"],
    }).id!;

  const session = (options: {
    readonly batch: number;
    readonly items: number;
    readonly budgetMs?: number;
  }): TestSession => {
    const run = createDreamRun(f.a.deviceStateDir, {
      ownerRevision: readDreamOwner(f.a).owner!.revision,
      budgetMs: options.budgetMs ?? 600_000,
      operations: [FIXTURE_CLOSED],
      privateAllowed: true,
      itemBudget: options.items,
      batch: options.batch,
      agent: "fake-agent",
      now: f.still(),
    });
    return serve(run, options.batch);
  };

  const serve = (run: ReturnType<typeof createDreamRun>, batch: number): TestSession => {
    const opened = openDreamExecutor({
      preferencePageProse: testDreamOperations.preferencePageProse,
      boardTopics: BOARD_TOPICS,
      dream: testDreamExecutor,
      env: { [DREAM_RUN_ENV]: run.record.run, [DREAM_TOKEN_ENV]: run.token },
      configPath: f.configPath,
      vault: null,
      now: f.still,
    });
    if (!opened.ok) throw new Error(opened.reason);
    const call = async (name: string, args: object = {}): Promise<any> => {
      const out = (await opened.server.handleAsync({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      })) as { result: { content: Array<{ text: string }> } };
      const text = out.result.content[0]!.text;
      expect(Buffer.byteLength(JSON.stringify(text), "utf8")).toBeLessThanOrEqual(
        TAKE_ANSWER_MAX_BYTES,
      );
      return JSON.parse(text);
    };
    return {
      take: async () => {
        const got = await call("dream_work_take");
        return batch === 1 ? (got.item === null ? [] : [got.item]) : got.items;
      },
      answer: async (items) => {
        const one = (i: HandedItem) => ({ id: i.id, generation: i.generation, value: "yes" });
        if (batch === 1) {
          return [(await call("dream_work_answer", { ...one(items[0]!), model: "m" })).status];
        }
        const got = await call("dream_work_answer", { model: "m", answers: items.map(one) });
        return got.results.map((r: { status: string }) => r.status);
      },
      finish: async () => void (await call("dream_work_finish")),
      restarted: () => serve(run, batch),
    };
  };

  return {
    produce,
    session,
    /** Subject to the input it holds now, as `registerFixtureOperations` keeps them. */
    inputs: operations.inputs,
    /** Subjects whose input cannot be read now. */
    unavailable: operations.unavailable,
    /** Move the clock on by `ms`. */
    pass: (ms: number): void => f.setClock(f.still() + ms),
    /** How many items of the queue are in `state`. */
    count: (state: string): number =>
      [...readDreamWork(f.a, { now: f.still() }).items.values()].filter((i) => i.state === state)
        .length,
    cleanup: (): void => {
      for (const [key, value] of before) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      operations.unregister();
      f.cleanup();
    },
  };
}
