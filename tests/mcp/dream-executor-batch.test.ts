/**
 * The batch protocol of a dream session (`dream_agent_batch` above 1): a
 * take hands out up to the run's batch, an answer carries a list, and
 * each item is taken, rechecked, leased, validated and recorded exactly as
 * one item of the one-item protocol, which a batch of 1 keeps word for
 * word. And the size of a take's answer, whatever the batch: a take ends
 * where the answer is full and leases nothing beyond it, an item larger
 * than an answer is handed out in parts and answered once, and one that
 * came back before waits until nothing else is ready.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { DREAM_RUN_ENV, DREAM_TOKEN_ENV } from "../../src/core/paths/index.ts";
import { produceWork, readDreamWork, type ProduceSpec } from "../../src/core/dream/queue/queue.ts";
import { readDreamOwner } from "../../src/core/dream/owner/owner.ts";
import { createDreamRun, readDreamRunCalls } from "../../src/core/dream/queue/run-record.ts";
import { dreamSessionTask } from "../../src/core/dream/queue/dream-session.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import {
  answerBytes,
  openDreamExecutor,
  TAKE_ANSWER_MAX_BYTES,
  TAKE_PARTS_MAX,
  TakePartsExceededError,
  takeParts,
  type DreamExecutorServer,
} from "../../src/mcp/dream-executor.ts";
import {
  FIXTURE_CLOSED,
  registerFixtureOperations,
  type FixtureOperations,
} from "../helpers/dream-queue-fixtures.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { testDreamExecutor, testDreamOperations } from "../helpers/dream-operations.ts";
import { BOARD_TOPICS } from "../helpers/board-topics.ts";

let f: ClosedFixture;
let ops: FixtureOperations;
const PINNED = ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
let pinnedBefore: Record<string, string | undefined> = {};

beforeEach(() => {
  f = closedFixture();
  ops = registerFixtureOperations("release");
  pinnedBefore = Object.fromEntries(PINNED.map((k) => [k, process.env[k]]));
  process.env["O2B_DEVICE_ID"] = "dev-a";
  process.env["XDG_STATE_HOME"] = join(f.m.parent, "state", "dev-a");
  process.env["LOCALAPPDATA"] = join(f.m.parent, "state", "dev-a");
});

afterEach(() => {
  for (const k of PINNED) {
    if (pinnedBefore[k] === undefined) delete process.env[k];
    else process.env[k] = pinnedBefore[k];
  }
  ops.unregister();
  f.cleanup();
});

function spec(subject: string): ProduceSpec {
  return {
    operation: FIXTURE_CLOSED,
    subject,
    occurrence: `2026-12-01/${subject}`,
    input: subject,
    prompt_version: "1",
    schema_version: "1",
    answer_schema: { enum: ["yes", "no"] },
    after: [],
    resources: [],
    evidence: [`ev-${subject}`],
    payload: { question: `about ${subject}?` },
    sources: ["shared"],
  };
}

function open(batch: number | undefined, itemBudget = 50) {
  const owner = readDreamOwner(f.a).owner!;
  const run = createDreamRun(f.a.deviceStateDir, {
    ownerRevision: owner.revision,
    budgetMs: 600_000,
    operations: [FIXTURE_CLOSED],
    privateAllowed: true,
    itemBudget,
    ...(batch !== undefined ? { batch } : {}),
    agent: "fake-agent",
    now: f.still(),
  });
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
  return { server: opened.server, run: run.record.run };
}

function rpc(server: DreamExecutorServer, method: string, params?: unknown): any {
  return server.handle({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) });
}

function call(server: DreamExecutorServer, name: string, args: Record<string, unknown> = {}): any {
  const out = rpc(server, "tools/call", { name, arguments: args }).result;
  return { ...JSON.parse(out.content[0].text), isError: out.isError === true };
}

function leases(): number {
  return readStreamRecords(f.a.root, "shared", { stream: "dream-work" }).records.filter(
    (r) => r.kind === "dream-work-lease",
  ).length;
}

describe("batch 1 is the one-item protocol", () => {
  test("the tools, the task and a take are those of a run with no batch", () => {
    produceWork(f.queue, spec("s1"));
    const old = open(undefined);
    const one = open(1);
    expect(rpc(one.server, "tools/list").result).toEqual(rpc(old.server, "tools/list").result);
    expect(rpc(one.server, "initialize", {}).result.instructions).toBe(dreamSessionTask(one.run));
    const taken = call(one.server, "dream_work_take");
    expect(taken.item.payload).toEqual({ question: "about s1?" });
    expect(taken).not.toHaveProperty("items");
  });
});

describe("a batch of 3", () => {
  test("the task and the tools say so", () => {
    const { server, run } = open(3);
    expect(rpc(server, "initialize", {}).result.instructions).toBe(dreamSessionTask(run, 3));
    expect(dreamSessionTask(run, 3)).not.toBe(dreamSessionTask(run));
    const tools = rpc(server, "tools/list").result.tools;
    expect(tools.map((t: { name: string }) => t.name)).toEqual([
      "dream_work_take",
      "dream_work_answer",
      "dream_work_finish",
    ]);
    expect(tools[0].inputSchema.properties.max.maximum).toBe(3);
    expect(tools[1].inputSchema.required).toEqual(["answers", "model"]);
  });

  test("a take hands out up to 3 items, each with its own lease and call line", () => {
    for (const s of ["s1", "s2", "s3", "s4"]) produceWork(f.queue, spec(s));
    const { server, run } = open(3);
    const first = call(server, "dream_work_take");
    expect(first.items.map((i: any) => i.payload.question)).toEqual([
      "about s1?",
      "about s2?",
      "about s3?",
    ]);
    expect(leases()).toBe(3);
    const second = call(server, "dream_work_take", { max: 2 });
    expect(second.items.map((i: any) => i.payload.question)).toEqual(["about s4?"]);
    expect(call(server, "dream_work_take")).toMatchObject({ items: [], reason: "empty" });
    const takes = readDreamRunCalls(f.a.deviceStateDir, run).filter(
      (c) => c.tool === "dream_work_take",
    );
    expect(takes.map((c) => c.outcome)).toEqual(["item", "item", "item", "item", "empty"]);
  });

  test("the item budget caps a batch", () => {
    for (const s of ["s1", "s2", "s3"]) produceWork(f.queue, spec(s));
    const { server } = open(3, 2);
    expect(call(server, "dream_work_take").items).toHaveLength(2);
    expect(call(server, "dream_work_take")).toMatchObject({ items: [], reason: "item-budget" });
  });

  test("an answer list: each entry is checked and recorded on its own", () => {
    for (const s of ["s1", "s2", "s3"]) produceWork(f.queue, spec(s));
    const { server } = open(3);
    const items = call(server, "dream_work_take").items;
    const answered = call(server, "dream_work_answer", {
      model: "m-1",
      answers: [
        { id: items[0].id, generation: items[0].generation, value: "yes" },
        { id: items[1].id, generation: items[1].generation, value: "maybe" },
        { id: items[2].id, generation: 99, value: "no" },
      ],
    });
    expect(answered.isError).toBe(false);
    expect(answered.results.map((r: any) => [r.id, r.status])).toEqual([
      [items[0].id, "accepted"],
      [items[1].id, "failed"],
      [items[2].id, "refused"],
    ]);
    const records = readStreamRecords(f.a.root, "shared", { stream: "dream-work" }).records;
    const answers = records.filter((r) => r.kind === "dream-work-answer");
    expect(answers.map((r) => [r.body["item"], r.body["model"], r.body["agent"]])).toEqual([
      [items[0].id, "m-1", "fake-agent"],
    ]);
    // The entry with the right generation is still answerable once.
    const again = call(server, "dream_work_answer", {
      model: "m-1",
      answers: [{ id: items[2].id, generation: items[2].generation, value: "no" }],
    });
    expect(again.results[0].status).toBe("accepted");
  });

  test("a list longer than the batch is refused and changes nothing", () => {
    for (const s of ["s1", "s2", "s3", "s4"]) produceWork(f.queue, spec(s));
    const { server } = open(3);
    const items = [
      ...call(server, "dream_work_take").items,
      ...call(server, "dream_work_take").items,
    ];
    expect(items).toHaveLength(4);
    const answered = call(server, "dream_work_answer", {
      model: "m-1",
      answers: items.map((i: any) => ({ id: i.id, generation: i.generation, value: "yes" })),
    });
    expect(answered.isError).toBe(true);
    const records = readStreamRecords(f.a.root, "shared", { stream: "dream-work" }).records;
    expect(records.filter((r) => r.kind === "dream-work-answer")).toEqual([]);
  });

  test("a list with no entry or no model is refused and changes nothing", () => {
    const { server } = open(3);
    expect(call(server, "dream_work_answer", { model: "m", answers: [] }).isError).toBe(true);
    expect(
      call(server, "dream_work_answer", { answers: [{ id: "x", generation: 1 }] }).isError,
    ).toBe(true);
  });
});

/** Queue the closed question `subject` holding `text`. */
function produce(subject: string, text: string): void {
  produceWork(f.queue, {
    ...spec(subject),
    payload: { name: subject, turns: [{ index: 7, role: "user", text }] },
  });
}

function newRun(batch: number) {
  return createDreamRun(f.a.deviceStateDir, {
    ownerRevision: readDreamOwner(f.a).owner!.revision,
    budgetMs: 600_000,
    operations: [FIXTURE_CLOSED],
    privateAllowed: true,
    itemBudget: 50,
    batch,
    agent: "fake-agent",
    now: f.still(),
  });
}

function serve(run: ReturnType<typeof newRun>): DreamExecutorServer {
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
  return opened.server;
}

/** One tool call through the entry of the stdio server; its text, held to the limit, parsed. */
async function sized(server: DreamExecutorServer, name: string, args: object = {}): Promise<any> {
  const out = (await server.handleAsync({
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
}
const take = (server: DreamExecutorServer) => sized(server, "dream_work_take");
const answer = (server: DreamExecutorServer, items: any[]) =>
  sized(server, "dream_work_answer", {
    model: "m",
    answers: items.map((i) => ({ id: i.id, generation: i.generation, value: "yes" })),
  });
const leased = (): number =>
  [...readDreamWork(f.a, { now: f.still() }).items.values()].filter((i) => i.lease !== null).length;
const states = (state: string): number =>
  [...readDreamWork(f.a, { now: f.still() }).items.values()].filter((i) => i.state === state)
    .length;

describe("a batch ends where its answer is full", () => {
  test("the limit lies under what the known hosts leave in the conversation", () => {
    expect(TAKE_ANSWER_MAX_BYTES).toBeLessThan(40_000);
  });

  for (const [name, text] of [
    ["plain text", "word ".repeat(1_800)],
    ["text full of quotes and line breaks", '"yes"\n'.repeat(1_000)],
    ["text of characters longer than a byte", "été ".repeat(1_500)],
  ] as const) {
    test(`ten items of ${name}: several takes, nothing leased that was not handed out`, async () => {
      for (let i = 0; i < 10; i++) produce(`s${i}`, text);
      const server = serve(newRun(10));
      let handed = 0;
      let takes = 0;
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- one take after the other
        const { items } = await take(server);
        if (items.length === 0) break;
        takes += 1;
        handed += items.length;
        expect(items[0].payload.turns[0].text).toBe(text);
        expect(leased()).toBe(items.length);
        // oxlint-disable-next-line no-await-in-loop -- answered before the next take
        await answer(server, items);
      }
      expect(handed).toBe(10);
      expect(takes).toBeGreaterThan(1);
      expect(takes).toBeLessThan(10);
      expect(states("accepted")).toBe(10);
    });
  }
});

describe("an item larger than one answer", () => {
  const LONG = Array.from({ length: 8_000 }, (_, i) => `mot ${i} "été"`).join("\n");

  for (const batch of [1, 10]) {
    test(`batch ${batch}: it is handed out in parts that hold all of it, and answered once after the last`, async () => {
      produce("a-long", LONG);
      const run = newRun(batch);
      const server = serve(run);
      const one = (got: any) => (batch === 1 ? got.item : got.items[0]);
      const give = async (item: any) =>
        batch === 1
          ? sized(server, "dream_work_answer", {
              id: item.id,
              generation: item.generation,
              value: "yes",
              model: "m",
            })
          : (await answer(server, [item])).results[0];
      const parts = [one(await take(server))];
      expect(JSON.stringify(await give(parts[0]))).toContain("part");
      expect(states("accepted")).toBe(0);
      while (parts.length < parts[0].parts) {
        // oxlint-disable-next-line no-await-in-loop -- one part after the other
        parts.push(one(await take(server)));
      }
      expect(parts.length).toBeGreaterThan(2);
      expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => i + 1));
      const turns = parts.flatMap((p) => p.payload?.turns ?? []);
      expect(turns.map((t: any) => t.text).join("")).toBe(LONG);
      // Every piece names the turn it is of.
      expect(turns.every((t: any) => t.index === 7 && t.role === "user")).toBe(true);
      expect((await give(parts.at(-1))).status).toBe("accepted");
      produce("b-short", "short");
      expect(one(await take(server)).payload.name).toBe("b-short");
      const outcomes = readDreamRunCalls(f.a.deviceStateDir, run.record.run)
        .filter((c) => c.tool === "dream_work_take")
        .map((c) => c.outcome);
      expect(outcomes.filter((o) => o === "part")).toHaveLength(parts.length - 1);
    });
  }

  test("a server started again in the session still refuses an answer before the last part", async () => {
    produce("a-long", LONG);
    const run = newRun(10);
    const first = (await take(serve(run))).items[0];
    const { results } = await answer(serve(run), [first]);
    expect(results[0].status).not.toBe("accepted");
    expect(leased()).toBe(1);
  });

  test("given back by an earlier session, it comes after everything else, and it does come", async () => {
    produce("a-long", LONG);
    const before = serve(newRun(1));
    expect((await take(before)).item.part).toBe(1);
    await sized(before, "dream_work_finish");
    for (let i = 0; i < 3; i++) produce(`b${i}`, "short");
    expect(states("waiting")).toBe(4);
    const server = serve(newRun(10));
    const small = (await take(server)).items;
    expect(small.map((i: any) => i.payload.name).toSorted()).toEqual(["b0", "b1", "b2"]);
    await answer(server, small);
    expect((await take(server)).items[0]).toMatchObject({ part: 1, payload: { name: "a-long" } });
  });

  test("an item no session could read whole is shortened at a marked place, within the most parts", () => {
    const text = `begin ${'é"\n'.repeat(700_000)} end`;
    const parts = takeParts({
      id: "x",
      generation: 1,
      operation: "op",
      question: "q",
      payload: { turns: [{ index: 0, role: "user", text }] },
    });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.length).toBeLessThanOrEqual(TAKE_PARTS_MAX);
    const whole = parts
      .flatMap((p) => (p["payload"] as any)?.turns ?? [])
      .map((t: any) => t.text)
      .join("");
    expect(whole).toStartWith("begin ");
    expect(whole).toEndWith(" end");
    expect(whole).toMatch(/\d+ characters/);
  });

  test("an item that still needs more than the most parts after shortening is refused by name", () => {
    const parts = { list: Array.from({ length: 20_000 }, (_, i) => ({ index: i, why: "tool" })) };
    expect(() =>
      takeParts({ id: "x", generation: 1, operation: "op", question: "q", payload: parts }),
    ).toThrow(TakePartsExceededError);
  });

  test("two oversized items fail with their reason and another ready item is handed out", async () => {
    for (const name of ["too-big-1", "too-big-2"]) {
      produceWork(f.queue, {
        ...spec(name),
        payload: {
          name,
          list: Array.from({ length: 20_000 }, (_, i) => ({ index: i, why: "tool" })),
        },
      });
    }
    produce("z-small-next", "short");
    const run = newRun(1);
    const server = serve(run);
    const handed: string[] = [];
    for (let i = 0; i < 5 && !handed.includes("z-small-next"); i++) {
      // oxlint-disable-next-line no-await-in-loop -- one take after the other
      const got = await take(server);
      if (got.item !== null && got.item !== undefined) {
        handed.push(got.item.payload.name);
      }
    }
    expect(handed).toContain("z-small-next");
    const items = [...readDreamWork(f.a, { now: f.still() }).items.values()];
    for (const name of ["too-big-1", "too-big-2"]) {
      const big = items.find((item) => item.body.subject === name)!;
      expect(big.lease).toBeNull();
      expect(big.attempts).toBe(1);
      expect(big.retry_at).not.toBeNull();
      expect(big.last_reason).toContain(`${TAKE_PARTS_MAX} parts`);
    }
    const refused = readDreamRunCalls(f.a.deviceStateDir, run.record.run).filter(
      (call) => call.tool === "dream_work_take" && call.outcome === "too-many-parts",
    );
    expect(refused.length).toBeGreaterThanOrEqual(2);
  });

  test("a take whose call log cannot be written hands the same part again", async () => {
    produce("a-long", LONG);
    const run = newRun(1);
    const server = serve(run);
    const first = await take(server);
    expect(first.item.part).toBe(1);
    const calls = join(f.a.deviceStateDir, "dream", "runs", `${run.record.run}.calls`);
    rmSync(calls, { force: true });
    mkdirSync(calls);
    const failed = await take(server);
    expect(failed.refused).toBeString();
    rmSync(calls, { recursive: true, force: true });
    const again = await take(server);
    expect(again.item).toMatchObject({ id: first.item.id, part: 2 });
  });

  test("no part is above the limit, whatever the shape of the item, and none cuts a character", () => {
    const astral = String.fromCodePoint(0x1f600);
    const shapes: ReadonlyArray<Record<string, unknown>> = [
      { prompt: "p".repeat(90_000) },
      { list: Array.from({ length: 6_000 }, (_, i) => ({ index: i, why: "tool" })) },
      { text: astral.repeat(20_000) },
      { a: { b: { c: ["x\\".repeat(40_000), "y"] } } },
      Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`k${i}`, "v".repeat(80)])),
    ];
    for (const payload of shapes) {
      const parts = takeParts({ id: "x", generation: 1, operation: "op", question: "q", payload });
      for (const part of parts) {
        expect(answerBytes({ items: [part] })).toBeLessThanOrEqual(TAKE_ANSWER_MAX_BYTES);
        // A half of a character would be written as an escape.
        expect(JSON.stringify(part)).not.toMatch(/\\ud[89a-f]/i);
      }
    }
  });
});

describe("the declared size", () => {
  for (const batch of [1, 10]) {
    test(`batch ${batch}: every tool declares how long a text answer may stay in the conversation`, () => {
      const list = serve(newRun(batch)).handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      const { tools } = (list as any).result;
      expect(tools).toHaveLength(3);
      for (const tool of tools) {
        const declared = tool._meta["anthropic/maxResultSizeChars"];
        expect(declared).toBeGreaterThan(TAKE_ANSWER_MAX_BYTES);
        expect(declared).toBeLessThanOrEqual(500_000);
      }
    });
  }
});
