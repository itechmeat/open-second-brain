/**
 * The queue additions of the closed questions (change
 * `dream-closed-questions`, task 1.1): a batch producer, an operation
 * applied by planning, a take filter, a release with its reason, a
 * failed attempt written by an executor, and the applied mark planning
 * writes.
 */
import { testPlace } from "../../../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import {
  openDream,
  type BoardDreamReads,
  type DreamWorkContext,
} from "../../../../src/core/dream/index.ts";
import {
  claimDreamOwner,
  claimSettled,
  readDreamOwner,
} from "../../../../src/core/dream/owner/owner.ts";
import {
  answerWork,
  applyAccepted,
  dreamQueueOn,
  failWork,
  markAppliedByPlanning,
  produceWork,
  produceWorkBatch,
  readDreamWork,
  answerWorkBatch,
  takeWorkBatch,
  releaseWork,
  takeWork,
  type DreamQueue,
  type ProduceSpec,
} from "../../../../src/core/dream/queue/queue.ts";
import {
  dreamWorkOperation,
  registerDreamWorkOperation,
  type DreamWorkOperation,
} from "../../../../src/core/dream/queue/operations.ts";
import * as streamRead from "../../../../src/core/store/read/stream-read.ts";
import * as appender from "../../../../src/core/store/appender.ts";
import * as processLock from "../../../../src/core/store/process-lock.ts";
import { MissingOperationError } from "../../../../src/core/paths/index.ts";
import { join } from "node:path";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import {
  FIXTURE_CLOSED,
  foldsDuring,
  registerFixtureOperations,
  type FixtureOperations,
} from "../../../helpers/dream-queue-fixtures.ts";
import { makeMachines, type Machines } from "../../view/fixtures/machines.ts";

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
let clock = NOW;
const now = () => clock;
const human = { writer: "o2b", authority: "human" as const, now: () => (clock += 1) };

let m: Machines;
let ops: FixtureOperations;
let a: StoreHandle;
let q: DreamQueue;

function spec(subject: string, extra: Partial<ProduceSpec> = {}): ProduceSpec {
  return {
    operation: FIXTURE_CLOSED,
    subject,
    occurrence: "2026-11-20/1",
    input: subject,
    prompt_version: "1",
    schema_version: "1",
    answer_schema: { enum: ["yes", "no"] },
    after: [],
    resources: [],
    evidence: [],
    payload: { question: `about ${subject}?` },
    sources: ["shared"],
    ...extra,
  };
}

const PLANNED = "fixture-planned";

function registerPlanned(): () => void {
  return registerDreamWorkOperation({
    name: PLANNED,
    closedPredecessor: "release",
    appliedBy: "planning",
    validate: () => null,
    currentInput: (item) => ({ input_hash: item.body.input_hash }),
    apply: () => {
      throw new Error("planning applies this operation");
    },
  });
}

function stateOf(id: string) {
  return readDreamWork(a, { now: clock }).items.get(id)!;
}

beforeEach(() => {
  clock = NOW;
  m = makeMachines(["dev-a"], "o2b-dream-queue-add-");
  ops = registerFixtureOperations();
  a = m.open("dev-a");
  claimDreamOwner(a, "claude", human);
  claimSettled(a, readDreamOwner(a, now));
  q = dreamQueueOn(a, { place: testPlace(), vault: null, writer: "o2b", now });
});

afterEach(() => {
  ops.unregister();
  m.cleanup();
});

describe("produceWorkBatch", () => {
  test("writes every new item under one lock and confirms them on a complete reread", () => {
    const first = produceWork(q, spec("s1"));
    const locks = spyOn(processLock, "acquireProcessLock");
    const reads = spyOn(streamRead, "readStreamRecords");
    try {
      const batch = produceWorkBatch(q, [spec("s1"), spec("s2"), spec("s3")]);
      const queueLocks = locks.mock.calls.filter((call) =>
        String(call[0]).endsWith(join("dream-queue", "queue")),
      );
      expect(queueLocks).toHaveLength(1);
      // The entry and its confirmation each read the held partitions and owner settings.
      const queueReads = reads.mock.calls.filter((call) => call[2]?.stream === "dream-work");
      expect(queueReads.length).toBe(a.partitions.size * 2);
      const ownerReads = reads.mock.calls.filter((call) => call[2]?.stream === "settings");
      expect(ownerReads).toHaveLength(2);
      expect(batch.items.map((i) => i.created)).toEqual([false, true, true]);
      expect(batch.items[0]!.id).toBe(first.id);
    } finally {
      locks.mockRestore();
      reads.mockRestore();
    }
  });

  test("writes the new items of a batch with one batch append, not one append per item", () => {
    produceWork(q, spec("s1"));
    const singles = spyOn(appender, "appendRecord");
    const batches = spyOn(appender, "appendRecords");
    try {
      const batch = produceWorkBatch(q, [spec("s1"), spec("s2"), spec("s3"), spec("s2")]);
      expect(batch.items.map((i) => i.created)).toEqual([false, true, true, false]);
      expect(singles).not.toHaveBeenCalled();
      expect(batches).toHaveBeenCalledTimes(1);
      expect(batches.mock.calls[0]![1].map((input) => input.body["subject"])).toEqual(["s2", "s3"]);
    } finally {
      singles.mockRestore();
      batches.mockRestore();
    }
  });

  test("a take reads the queue twice: its snapshot, and once after its lease", () => {
    produceWork(q, spec("t1"));
    const reads = spyOn(streamRead, "readStreamRecords");
    try {
      expect(takeWork(q, { run: "r1" }).item).not.toBeNull();
      const queueReads = reads.mock.calls.filter((call) => call[2]?.stream === "dream-work");
      expect(queueReads.length).toBe(a.partitions.size * 2);
    } finally {
      reads.mockRestore();
    }
  });

  test("takeWorkBatch takes what takes one by one take, under one lock", () => {
    for (const x of ["b1", "b2", "b3", "b4"]) produceWork(q, spec(x));
    const locks = spyOn(processLock, "acquireProcessLock");
    let batch: ReturnType<typeof takeWorkBatch>;
    try {
      batch = takeWorkBatch(q, { run: "r1", max: 3 });
      const queueLocks = locks.mock.calls.filter((call) =>
        String(call[0]).endsWith(join("dream-queue", "queue")),
      );
      expect(queueLocks).toHaveLength(1);
    } finally {
      locks.mockRestore();
    }
    expect(batch.reason).toBeNull();
    expect(batch.items.map((i) => i.subject)).toEqual(["b1", "b2", "b3"]);
    for (const item of batch.items) {
      expect(readDreamWork(a, { now: clock }).items.get(item.id)).toMatchObject({
        state: "leased",
        lease_token: item.lease_token,
        generation: 1,
      });
    }
    expect(takeWorkBatch(q, { run: "r2", max: 3 }).items.map((i) => i.subject)).toEqual(["b4"]);
    expect(takeWorkBatch(q, { run: "r3", max: 3 })).toEqual({ items: [], reason: "empty" });
  });

  test("answerWorkBatch answers each as answerWork would, in order, under one lock", () => {
    for (const x of ["c1", "c2"]) produceWork(q, spec(x));
    const [one, two] = takeWorkBatch(q, { run: "r1", max: 2 }).items;
    const base = { agent: "a", model: "m" };
    // A lease token of the wrong one, assembled from parts: no line of this
    // file carries a literal shaped like a credential for a secret scanner
    // to read (`tests/helpers/fake-credentials.ts`).
    const wrongToken = ["not", "-the", "-token"].join("");
    const results = answerWorkBatch(q, [
      { ...base, item: one!.id, generation: 1, lease_token: one!.lease_token, value: "yes" },
      { ...base, item: one!.id, generation: 1, lease_token: one!.lease_token, value: "yes" },
      { ...base, item: two!.id, generation: 1, lease_token: wrongToken, value: "yes" },
      { ...base, item: "no-such-item", generation: 1, lease_token: "x", value: "yes" },
    ]);
    expect(results.map((r) => r.status)).toEqual(["accepted", "accepted", "refused", "refused"]);
    expect(readDreamWork(a, { now: clock }).items.get(one!.id)!.state).toBe("accepted");
    expect(readDreamWork(a, { now: clock }).items.get(two!.id)!.state).toBe("leased");
  });

  test("equals produceWork item by item", () => {
    const specs = [spec("x1"), spec("x2", { sources: ["private"] })];
    const batch = produceWorkBatch(q, specs);
    m.cleanup();
    m = makeMachines(["dev-a"], "o2b-dream-queue-add-");
    a = m.open("dev-a");
    clock = NOW;
    claimDreamOwner(a, "claude", human);
    claimSettled(a, readDreamOwner(a, now));
    q = dreamQueueOn(a, { place: testPlace(), vault: null, writer: "o2b", now });
    const single = specs.map((s) => produceWork(q, s));
    expect(batch.items).toEqual(single);
  });
});

describe("an operation applied by planning", () => {
  test("applyAccepted skips it and leaves it accepted", () => {
    const remove = registerPlanned();
    try {
      const { id } = produceWork(q, spec("p1", { operation: PLANNED }));
      const taken = takeWork(q, { run: "r1" }).item!;
      expect(taken.id).toBe(id);
      answerWork(q, {
        item: id,
        generation: taken.generation,
        lease_token: taken.lease_token,
        value: "yes",
        agent: "a",
        model: "m",
      });
      const result = applyAccepted(q);
      expect(result).toEqual({ applied: [], failed: [] });
      expect(stateOf(id).state).toBe("accepted");
    } finally {
      remove();
    }
  });
});

describe("markAppliedByPlanning", () => {
  test("finishes an accepted item with the effects planning wrote", () => {
    const { id } = produceWork(q, spec("s1"));
    const taken = takeWork(q, { run: "r1" }).item!;
    answerWork(q, {
      item: id,
      generation: taken.generation,
      lease_token: taken.lease_token,
      value: "yes",
      agent: "a",
      model: "m",
    });
    const answer = stateOf(id).answer!;
    const result = markAppliedByPlanning(q, [
      {
        item: id,
        generation: answer.generation,
        lease_token: answer.lease_token,
        receipt: answer.receipt,
        effects: ["rec-1"],
      },
    ]);
    expect(result).toEqual({ applied: [id], refused: [] });
    expect(stateOf(id).state).toBe("finished");
    expect(stateOf(id).applied?.effects).toEqual(["rec-1"]);
  });

  test("refuses an item that is not accepted", () => {
    const { id } = produceWork(q, spec("s1"));
    const result = markAppliedByPlanning(q, [
      {
        item: id,
        generation: 1,
        lease_token: "unacc",
        receipt: "unaccepted-receipt",
        effects: ["abstained"],
      },
    ]);
    expect(result.applied).toEqual([]);
    expect(result.refused).toEqual([{ item: id, reason: "the item is waiting, not accepted" }]);
    expect(stateOf(id).state).toBe("waiting");
  });
});

describe("takeWork with a filter", () => {
  test("leases the first ready item the filter admits", () => {
    produceWork(q, spec("s1", { occurrence: "2026-11-20/1" }));
    const second = produceWork(q, spec("s2", { occurrence: "2026-11-20/2" }));
    const taken = takeWork(q, { run: "r1", filter: (item) => item.body.subject === "s2" });
    expect(taken.item?.id).toBe(second.id);
    expect(takeWork(q, { run: "r1", filter: () => false })).toEqual({
      item: null,
      reason: "empty",
    });
  });
});

describe("releaseWork with a reason", () => {
  test("the fold keeps the reason with the input it was given for", () => {
    const { id } = produceWork(q, spec("s1"));
    const taken = takeWork(q, { run: "r1" }).item!;
    expect(
      releaseWork(q, {
        item: id,
        generation: taken.generation,
        lease_token: taken.lease_token,
        reason: "shadow",
      }),
    ).toEqual({
      released: true,
    });
    const item = stateOf(id);
    expect(item.state).toBe("waiting");
    expect(item.attempts).toBe(0);
    expect(item.last_release).toEqual({ reason: "shadow", input_hash: item.body.input_hash });
  });

  test("a release with no reason keeps the old wording", () => {
    const { id } = produceWork(q, spec("s1"));
    const taken = takeWork(q, { run: "r1" }).item!;
    releaseWork(q, {
      item: id,
      generation: taken.generation,
      lease_token: taken.lease_token,
    });
    expect(stateOf(id).last_release?.reason).toBe("released by the worker");
  });
});

describe("failWork", () => {
  test("a failed attempt counts and sets the backoff", () => {
    const { id } = produceWork(q, spec("s1"));
    const taken = takeWork(q, { run: "r1" }).item!;
    expect(
      failWork(q, {
        item: id,
        generation: taken.generation,
        lease_token: "wrong",
        reason: "timeout",
      }),
    ).toEqual({ failed: false, retry_at: null });
    const result = failWork(q, {
      item: id,
      generation: taken.generation,
      lease_token: taken.lease_token,
      reason: "timeout",
    });
    expect(result.failed).toBe(true);
    const item = stateOf(id);
    expect(item.attempts).toBe(1);
    expect(item.last_reason).toBe("timeout");
    expect(item.retry_at).toBe(new Date(clock + 60_000).toISOString());
  });
});

describe("what an operation is handed", () => {
  const PROBE = "fixture-context";
  type Call = "apply" | "currentInput" | "serve";
  let seen: Array<{ readonly call: Call; readonly context: DreamWorkContext }>;
  let refuseIn: Call | null;
  let remove: () => void;

  /** Notes the context of `call`, or refuses there as an operation whose caller left a member out. */
  function note(call: Call, context: DreamWorkContext): void {
    seen.push({ call, context });
    if (refuseIn === call) throw new MissingOperationError(`${PROBE} ${call} needs a member`);
  }

  beforeEach(() => {
    seen = [];
    refuseIn = null;
    remove = registerDreamWorkOperation({
      name: PROBE,
      closedPredecessor: "cancel",
      validate: () => null,
      currentInput: (item, context) => {
        note("currentInput", context);
        return { input_hash: item.body.input_hash };
      },
      serve: async (_item, context) => {
        note("serve", context);
        return { served: true };
      },
      apply: (_item, _answer, context) => {
        note("apply", context);
        return [];
      },
    });
    produceWork(q, spec("s1", { operation: PROBE }));
  });

  afterEach(() => remove());

  function accept(): string {
    const lease = takeWork(q, { run: "r1" }).item!;
    answerWork(q, {
      item: lease.id,
      generation: lease.generation,
      lease_token: lease.lease_token,
      value: "yes",
      agent: "a",
      model: "m",
    });
    return lease.id;
  }

  async function serve(): Promise<void> {
    const { serveTake } = await openDream().executor();
    await serveTake(q, { admits: () => true, want: 1, now: now(), failed: () => undefined });
  }

  const reads: BoardDreamReads = {
    storeId: "store-a",
    admitted: 0,
    withheld: 0,
    sessions: new Map(),
  };

  test("the queue's own hash of an input, at every call", async () => {
    await serve();
    accept();
    applyAccepted(q);
    expect(new Set(seen.map((s) => s.call))).toEqual(new Set(["serve", "currentInput", "apply"]));
    const { dreamWorkInputHash } = await openDream().queue();
    for (const { context } of seen) {
      expect(context.work.dreamWorkInputHash).toBe(dreamWorkInputHash);
    }
  });

  test("the reads of the pass, at its apply and at no other call", async () => {
    await serve();
    const id = accept();
    expect(applyAccepted(q, { boardReads: reads }).applied).toEqual([id]);
    expect(seen.length).toBeGreaterThan(2);
    for (const { call, context } of seen) {
      expect([call, context.boardReads]).toEqual([call, call === "apply" ? reads : undefined]);
    }
  });

  test("no reads where the caller made none, after an apply that had some", () => {
    accept();
    applyAccepted(q, { boardReads: reads });
    produceWork(q, spec("s2", { operation: PROBE }));
    accept();
    applyAccepted(q);
    expect(
      seen.filter((s) => s.call === "apply").map((s) => s.context.boardReads !== undefined),
    ).toEqual([true, false]);
  });

  test("a missing operation of an apply is refused by name and the item stays accepted", () => {
    const id = accept();
    refuseIn = "apply";
    expect(() => applyAccepted(q)).toThrow(MissingOperationError);
    expect(stateOf(id).state).toBe("accepted");
  });

  test("a missing operation of a serve and of a recheck is refused by name and nothing is leased", async () => {
    refuseIn = "serve";
    await expect(serve()).rejects.toBeInstanceOf(MissingOperationError);
    refuseIn = "currentInput";
    expect(() => takeWork(q, { run: "r1" })).toThrow(MissingOperationError);
    expect([...readDreamWork(a, { now: clock }).items.values()].map((i) => i.state)).toEqual([
      "waiting",
    ]);
  });
});

describe("applyAccepted reads the input of an item again", () => {
  let count = 0;
  function accepted(subject: string, extra: Partial<ProduceSpec> = {}): string {
    count += 1;
    const occurrence = `2026-11-20/${String(count).padStart(4, "0")}`;
    const { id } = produceWork(q, spec(subject, { occurrence, ...extra }));
    const taken = takeWork(q, { run: "r", filter: (item) => item.id === id }).item!;
    const { generation, lease_token } = taken;
    const answer = { item: id, generation, lease_token, value: "yes", agent: "t", model: "m" };
    expect(answerWork(q, answer).status).toBe("accepted");
    return id;
  }

  test("each item right before its own apply: one that goes while an earlier one is applied is not applied", () => {
    const first = accepted("first");
    const second = accepted("second");
    const seen: string[] = [];
    const apply = fixture().apply;
    fixture().apply = (item, answer, context) => {
      seen.push(item.id);
      ops.inputs.set("second", null);
      return apply(item, answer, context);
    };
    try {
      expect(applyAccepted(q)).toEqual({
        applied: [first],
        failed: [],
        skipped: [{ item: second, status: "cancelled" }],
      });
    } finally {
      fixture().apply = apply;
    }
    expect(seen).toEqual([first]);
  });

  const fixture = () =>
    dreamWorkOperation(FIXTURE_CLOSED)! as { apply: DreamWorkOperation["apply"] };

  test("a changed input is asked again, and the new item waits for a later pass", () => {
    const id = accepted("s1");
    ops.inputs.set("s1", "other words");
    expect(applyAccepted(q)).toEqual({
      applied: [],
      failed: [],
      skipped: [{ item: id, status: "superseded" }],
    });
    expect(ops.calls.apply).toBe(0);
    expect(stateOf(stateOf(id).closed!.successor!).state).toBe("waiting");
    expect(applyAccepted(q)).toEqual({ applied: [], failed: [] });
  });

  test("an input that cannot be read in full leaves the item for a later pass, and is no answer left out", () => {
    const id = accepted("s1");
    ops.unavailable.add("s1");
    expect(applyAccepted(q)).toEqual({ applied: [], failed: [] });
    expect(stateOf(id).state).toBe("accepted");
    ops.unavailable.clear();
    expect(applyAccepted(q)).toEqual({ applied: [id], failed: [] });
  });

  test("a reread that throws is the failure of its item; a missing operation stops the pass", () => {
    const ids = [accepted("s1"), accepted("s2")] as const;
    const operation = dreamWorkOperation(FIXTURE_CLOSED)! as {
      currentInput: DreamWorkOperation["currentInput"];
    };
    const read = operation.currentInput;
    let thrown: Error = new Error("the reread failed");
    operation.currentInput = (item, context) => {
      if (item.body.subject === "s1") throw thrown;
      return read(item, context);
    };
    try {
      expect(applyAccepted(q)).toEqual({
        applied: [ids[1]],
        failed: [{ item: ids[0], reason: "the reread failed" }],
      });
      expect(stateOf(ids[0]).state).toBe("accepted");
      thrown = new MissingOperationError("no reader");
      expect(() => applyAccepted(q)).toThrow(MissingOperationError);
    } finally {
      operation.currentInput = read;
    }
  });

  test("an item that waited for a closed one is judged on the queue as it is then", () => {
    const occurrence = (n: number) => `2026-11-19/${n}`;
    const behind = accepted("behind", { occurrence: occurrence(2), resources: ["page"] });
    // An earlier item that needs the same page: the answer over it goes first.
    const holder = accepted("holder", { occurrence: occurrence(1), resources: ["page"] });
    expect(stateOf(behind).blocked_by).toEqual([holder]);
    ops.inputs.set("holder", null);
    expect(applyAccepted(q)).toEqual({
      applied: [behind],
      failed: [],
      skipped: [{ item: holder, status: "cancelled" }],
    });
  });

  test("the queue is folded again for each item that was closed, and for no other", () => {
    const folds = () => foldsDuring(() => applyAccepted(q));
    accepted("a1");
    const one = folds();
    for (const subject of ["b1", "b2", "b3", "b4"]) accepted(subject);
    expect(folds()).toBe(one);
    for (const subject of ["c1", "c2", "c3"]) accepted(subject);
    for (const subject of ["c1", "c2"]) ops.inputs.set(subject, "other words");
    expect(folds()).toBe(one + 2);
  });

  test("an operation that checks its input itself is applied whatever the input is now", () => {
    const remove = registerDreamWorkOperation({
      name: "fixture-self",
      closedPredecessor: "release",
      checksInputItself: true,
      validate: () => null,
      currentInput: (item) =>
        ops.inputs.get("self") === null ? null : { input_hash: item.body.input_hash },
      apply: () => ["rejected:stale"],
    });
    try {
      const id = accepted("self", { operation: "fixture-self" });
      ops.inputs.set("self", null);
      expect(applyAccepted(q)).toEqual({ applied: [id], failed: [] });
      expect(stateOf(id).applied?.effects).toEqual(["rejected:stale"]);
    } finally {
      remove();
    }
  });
});
