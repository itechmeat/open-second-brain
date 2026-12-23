import { testPlace } from "../../../helpers/dream-place.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * The two optional traits of a dream work operation (change task-board,
 * lead ruling on the report of WP14's second part, part B, the six
 * conditions agreed with the owner of the dream queue):
 *
 *  - `serve`: what an agent is handed for an item is built right before
 *    the take hands it (`src/mcp/dream-executor.ts`) and before the agent
 *    executor's offer starts a session; a `null` costs the item no attempt,
 *    holds no lease and never stalls the take; a throw is a `null` with one
 *    diagnostic line; a pointer that can never be served again is closed
 *    as stale through the queue's recheck.
 *  - `deviceBound`: on any other device than the one that produced it, an
 *    item is never leased or served, its listing hides its subject and any
 *    answer's text, and the ready and waiting counts leave it out and show
 *    it apart.
 *
 * Operations without the traits keep every behaviour: the topic
 * operations' pin is `executor-pin.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { runAgentExecutor } from "../../../helpers/dream-assembly.ts";
import { DREAM_RUN_ENV, DREAM_TOKEN_ENV } from "../../../../src/core/paths/index.ts";
import type { DreamWorkItem } from "../../../../src/core/dream/queue/fold.ts";
import {
  registerDreamWorkOperation,
  type DreamWorkOperation,
} from "../../../../src/core/dream/queue/operations.ts";
import {
  answerWork,
  dreamQueueForPass,
  dreamQueueOn,
  produceWork,
  queueStatusAt,
  readDreamWork,
  takeWork,
  type ProduceSpec,
} from "../../../../src/core/dream/queue/queue.ts";
import { createDreamRun, readDreamRunCalls } from "../../../../src/core/dream/queue/run-record.ts";
import { waitingByOperation } from "../../../../src/core/dream/queue/status-view.ts";
import { readDreamOwner, takeDreamOwner } from "../../../../src/core/dream/owner/owner.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { openDreamExecutor, type DreamExecutorServer } from "../../../../src/mcp/dream-executor.ts";
import { closedFixture, type ClosedFixture } from "../../topics/fixtures/closed-fixture.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import {
  testDreamExecutor,
  testDreamOperations,
  testDreamStatus,
} from "../../../helpers/dream-operations.ts";
import { BOARD_TOPICS } from "../../../helpers/board-topics.ts";

const SERVED = "fixture-served";
const BOUND = "fixture-bound";
/** Subjects whose serve answers nothing, or throws, and those whose input is gone. */
const silent = new Set<string>();
const throwing = new Set<string>();
const gone = new Set<string>();
const serveCalls: string[] = [];

let f: ClosedFixture;
const removals: Array<() => void> = [];
const PINNED = ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
let pinnedBefore: Record<string, string | undefined> = {};

function fixtureOperation(name: string, traits: Partial<DreamWorkOperation>): DreamWorkOperation {
  return {
    name,
    closedPredecessor: "release",
    text: true,
    validate: () => null,
    currentInput: (item) =>
      gone.has(item.body.subject) ? null : { input_hash: item.body.input_hash },
    apply: () => [],
    ...traits,
  };
}

beforeEach(() => {
  f = closedFixture();
  pinnedBefore = Object.fromEntries(PINNED.map((k) => [k, process.env[k]]));
  process.env["O2B_DEVICE_ID"] = "dev-a";
  process.env["XDG_STATE_HOME"] = join(f.m.parent, "state", "dev-a");
  process.env["LOCALAPPDATA"] = join(f.m.parent, "state", "dev-a");
  silent.clear();
  throwing.clear();
  gone.clear();
  serveCalls.length = 0;
  removals.push(
    registerDreamWorkOperation(
      fixtureOperation(SERVED, {
        serve: async (item) => {
          serveCalls.push(item.body.subject);
          if (throwing.has(item.body.subject)) {
            throw new Error(`could not read /home/someone/${item.body.subject}.jsonl`);
          }
          return silent.has(item.body.subject) ? null : { served: item.body.subject };
        },
      }),
    ),
    registerDreamWorkOperation(fixtureOperation(BOUND, { deviceBound: true })),
  );
});

afterEach(() => {
  for (const remove of removals.splice(0).toReversed()) remove();
  for (const k of PINNED) {
    if (pinnedBefore[k] === undefined) delete process.env[k];
    else process.env[k] = pinnedBefore[k];
  }
  f.cleanup();
});

function spec(operation: string, subject: string): ProduceSpec {
  return {
    operation,
    subject,
    occurrence: `2026-12-01/${subject}`,
    input: subject,
    prompt_version: "1",
    schema_version: "1",
    answer_schema: { type: "text" },
    after: [],
    resources: [],
    evidence: [],
    payload: { stored: subject },
    sources: ["private"],
  };
}

/** An item of `operation` about `subject` produced by this device, the owner. */
function produced(operation: string, subject: string): string {
  return produceWork(f.queue, spec(operation, subject)).id;
}

/**
 * An item another device produced while it held the dream owner role,
 * which then came back to this device (as a sync delivers it).
 */
function producedElsewhere(operation: string, subject: string): string {
  const other = openStore({ root: f.m.root("dev-a"), device: "dev-b" });
  takeDreamOwner(other, "claude", { writer: "o2b", authority: "human", force: true });
  const id = produceWork(
    dreamQueueOn(other, { place: testPlace(), vault: null, writer: "o2b" }),
    spec(operation, subject),
  ).id;
  takeDreamOwner(f.a, "claude", { writer: "o2b", authority: "human", force: true });
  return id;
}

function server(
  operations: ReadonlyArray<string>,
  batch?: number,
): DreamExecutorServer & {
  run: string;
} {
  const owner = readDreamOwner(f.a).owner!;
  const run = createDreamRun(f.a.deviceStateDir, {
    ownerRevision: owner.revision,
    budgetMs: 600_000,
    operations,
    privateAllowed: true,
    itemBudget: 50,
    ...(batch !== undefined ? { batch } : {}),
    agent: "fake-agent",
    now: f.still(),
  });
  const opened = openDreamExecutor({
    dream: testDreamExecutor,
    preferencePageProse: testDreamOperations.preferencePageProse,
    boardTopics: BOARD_TOPICS,
    env: { [DREAM_RUN_ENV]: run.record.run, [DREAM_TOKEN_ENV]: run.token },
    configPath: f.configPath,
    vault: null,
    now: f.still,
  });
  if (!opened.ok) throw new Error(opened.reason);
  return Object.assign(opened.server, { run: run.record.run });
}

const TAKE = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "dream_work_take", arguments: {} },
};

// oxlint-disable-next-line typescript/no-explicit-any -- the tool's JSON answer
const text = (out: unknown): any =>
  JSON.parse((out as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);

/** One take through the async entry the stdio server uses. */
// oxlint-disable-next-line typescript/no-explicit-any -- the tool's JSON answer
async function take(s: DreamExecutorServer, args: Record<string, unknown> = {}): Promise<any> {
  return text(await s.handleAsync({ ...TAKE, params: { ...TAKE.params, arguments: args } }));
}

/**
 * An item as the queue folds it at the fixture's clock, the one its leases
 * were taken on: folded at the wall clock, a lease reads as expired once the
 * fixture's fixed time is fifteen minutes past.
 */
const itemOf = (id: string): DreamWorkItem => readDreamWork(f.a, { now: f.still() }).items.get(id)!;

describe("serve: called right before an item is handed to an agent (conditions 1, 2, 5)", () => {
  test("a null serve costs the item no attempt and holds no lease, and the next ready item is served in the same take, its served payload handed out", async () => {
    const a = produced(SERVED, "a");
    const b = produced(SERVED, "b");
    silent.add("a");
    const s = server([SERVED]);
    const got = await take(s);
    expect(got.item.id).toBe(b);
    expect(got.item.payload).toEqual({ served: "b" });
    expect(serveCalls).toEqual(["a", "b"]);
    expect([itemOf(a).state, itemOf(a).attempts, itemOf(a).lease]).toEqual(["waiting", 0, null]);
    expect(itemOf(b).state).toBe("leased");
    // The next take asks `a` once more, and nothing else is left: no spin.
    serveCalls.length = 0;
    expect((await take(s)).item).toBeNull();
    expect(serveCalls).toEqual(["a"]);
    expect([itemOf(a).state, itemOf(a).attempts, itemOf(a).lease]).toEqual(["waiting", 0, null]);
  });

  test("a batch take: the items whose serve answers nothing are passed over, the others handed with their served payloads", async () => {
    const ids = ["a", "b", "c", "d"].map((subject) => produced(SERVED, subject));
    silent.add("a");
    silent.add("c");
    const got = await take(server([SERVED], 3));
    expect(got.items.map((i: { id: string }) => i.id)).toEqual([ids[1], ids[3]]);
    expect(got.items.map((i: { payload: unknown }) => i.payload)).toEqual([
      { served: "b" },
      { served: "d" },
    ]);
    expect([itemOf(ids[0]!).lease, itemOf(ids[2]!).lease]).toEqual([null, null]);
  });

  test("the synchronous entry never hands an item of an operation that serves: its stored payload is not what an agent may read", () => {
    produced(SERVED, "a");
    const s = server([SERVED]);
    expect(text(s.handle(TAKE)).item).toBeNull();
    expect(serveCalls).toEqual([]);
  });

  test("a serve that throws is a null with one diagnostic line of fixed words in the run's call log, never thrown into the take", async () => {
    produced(SERVED, "a");
    const b = produced(SERVED, "b");
    throwing.add("a");
    const s = server([SERVED]);
    const got = await take(s);
    expect(got.item.id).toBe(b);
    const calls = readDreamRunCalls(f.a.deviceStateDir, s.run);
    const failed = calls.filter((c) => c.outcome === "serve-failed");
    expect(failed.length).toBe(1);
    expect(JSON.stringify(calls)).not.toContain("someone");
  });

  test("a pointer that can never be served again is closed as stale in the take, through the queue's recheck: cancelled with a reason, no attempt, no lease", async () => {
    const a = produced(SERVED, "a");
    const b = produced(SERVED, "b");
    silent.add("a");
    gone.add("a");
    const got = await take(server([SERVED]));
    expect(got.item.id).toBe(b);
    const closed = itemOf(a);
    expect([closed.state, closed.attempts, closed.closed?.note]).toEqual([
      "closed",
      0,
      "subject gone",
    ]);
  });

  test("the agent executor's offer: no session for items none of which can be served; a stale one is closed there", async () => {
    const a = produced(SERVED, "a");
    const b = produced(SERVED, "b");
    silent.add("a");
    silent.add("b");
    gone.add("b");
    const owner = readDreamOwner(f.a).owner!;
    const queue = dreamQueueForPass(f.a, owner, {
      preferencePageProse: testDreamOperations.preferencePageProse,
      boardTopics: BOARD_TOPICS,
      place: testPlace(),
      vault: null,
      writer: "o2b",
    });
    const env = { XDG_STATE_HOME: process.env["XDG_STATE_HOME"]! };
    expect(
      await runAgentExecutor(queue, owner, {
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env,
        operations: [SERVED],
        place: testPlace(defaultConfigPath()),
      }),
    ).toEqual({
      status: "skipped",
      reason: "no-work",
    });
    expect(itemOf(a).state).toBe("waiting");
    expect([itemOf(b).state, itemOf(b).closed?.note]).toEqual(["closed", "subject gone"]);
    // A servable item is work: past the offer, the run stops only for want of a command.
    silent.delete("a");
    expect(
      await runAgentExecutor(queue, owner, {
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env,
        operations: [SERVED],
        place: testPlace(defaultConfigPath()),
      }),
    ).toEqual({
      status: "skipped",
      reason: "no-command",
    });
  });
});

describe("deviceBound: another device's item is left to it (conditions 3 and 4)", () => {
  test("on another device: never leased, its listing names the operation and hides the subject, the counts leave it out and show it apart; the producing device's own item is taken as before", async () => {
    const theirs = producedElsewhere(BOUND, "their subject");
    const s = server([BOUND]);
    expect((await take(s)).item).toBeNull();
    expect(text(s.handle(TAKE)).item).toBeNull();
    expect(itemOf(theirs).lease).toBeNull();
    const status = queueStatusAt(f.m.root("dev-a"), { now: f.still(), device: "dev-a" });
    if (!status.available) throw new Error("unavailable");
    expect(status.counts.waiting).toBe(0);
    expect(status.ready).toBe(0);
    expect(status.elsewhere).toBe(1);
    const listed = status.items.find((i) => i.id === theirs)!;
    expect(listed.operation).toBe(BOUND);
    expect(listed.subject).toBe("");
    expect(listed.elsewhere).toBe(true);
    expect(JSON.stringify(status)).not.toContain("their subject");
    expect(
      waitingByOperation(status, {
        decisions: testDreamStatus.decisions,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        place: testPlace(f.configPath),
        env: {},
      }),
    ).toEqual([]);
    // The agent executor finds no work in it.
    const owner = readDreamOwner(f.a).owner!;
    const queue = dreamQueueForPass(f.a, owner, {
      preferencePageProse: testDreamOperations.preferencePageProse,
      boardTopics: BOARD_TOPICS,
      place: testPlace(),
      vault: null,
      writer: "o2b",
    });
    expect(
      await runAgentExecutor(queue, owner, {
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: { XDG_STATE_HOME: process.env["XDG_STATE_HOME"]! },
        operations: [BOUND],
        place: testPlace(defaultConfigPath()),
      }),
    ).toEqual({ status: "skipped", reason: "no-work" });
    // This device's own item of the operation is taken as before.
    const mine = produced(BOUND, "my subject");
    expect((await take(s)).item.id).toBe(mine);
  });

  test("an answer's text, listed on the producing device, is hidden where the item is another device's", () => {
    const id = produced(BOUND, "my subject");
    const leased = takeWork(f.queue, { run: "r-1", filter: (item) => item.id === id });
    if (leased.item === null) throw new Error(leased.reason);
    const answered = answerWork(f.queue, {
      item: id,
      generation: leased.item.generation,
      lease_token: leased.item.lease_token,
      text: "the answer names a private thing",
      agent: "fake-agent",
      model: "m",
    });
    expect(answered.status).toBe("accepted");
    const here = queueStatusAt(f.m.root("dev-a"), { now: f.still(), device: "dev-a" });
    const there = queueStatusAt(f.m.root("dev-a"), { now: f.still(), device: "dev-b" });
    if (!here.available || !there.available) throw new Error("unavailable");
    expect(here.items.find((i) => i.id === id)?.text).toBe("the answer names a private thing");
    expect([here.counts.accepted, here.elsewhere]).toEqual([1, 0]);
    expect([there.counts.accepted, there.elsewhere]).toEqual([0, 1]);
    expect(JSON.stringify(there)).not.toContain("private thing");
    expect(JSON.stringify(there)).not.toContain("my subject");
  });

  test("an operation without the traits is listed and counted as before, on any device", () => {
    const id = produced(SERVED, "a subject");
    const there = queueStatusAt(f.m.root("dev-a"), { now: f.still(), device: "dev-b" });
    if (!there.available) throw new Error("unavailable");
    expect(there.items.find((i) => i.id === id)?.subject).toBe("a subject");
    expect([there.counts.waiting, there.elsewhere]).toEqual([1, 0]);
  });
});
