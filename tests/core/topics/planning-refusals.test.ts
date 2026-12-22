/**
 * What stops topic planning before its first write: topic records that
 * changed since the pass read them, a topic shard, a log shard or a body
 * it cannot read, and a work queue it cannot read. Each case holds an
 * answer the pass would otherwise apply, and the control applies it. A
 * dry pass writes nothing at the step itself, and each closed question is
 * unavailable, never current, over a state that cannot be read.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import type { DreamRunSummary } from "../../../src/core/dream/dream-types.ts";
import type { DreamWorkItem } from "../../../src/core/dream/queue/fold.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import * as dreamQueue from "../../../src/core/dream/queue/queue.ts";
import { CLOSED_OPERATIONS } from "../../../src/core/topics/decide-operations.ts";
import { readTopics } from "../../../src/core/topics/read.ts";
import { withTopicPass } from "../../../src/core/topics/dream-topic-step.ts";
import { FakeDecisionProvider } from "../../helpers/fake-decision-provider.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { testDreamOperations } from "../../helpers/dream-operations.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { ask, plan } from "./fixtures/closed-run.ts";
import { breakShard, dropBlobs, fileContents } from "./fixtures/store-files.ts";

let f: ClosedFixture;
let root: string;
let record: string;
let garden: string;

/** One accepted route answer waits: a pass that plans puts `record` into `garden`. */
beforeEach(async () => {
  f = closedFixture();
  root = f.m.root("dev-a");
  f.seedTopic("Shard compaction keeps monthly shard files small");
  garden = f.seedTopic("Garden watering schedule for the alley beds");
  record = f.signal("Shard compaction and garden watering schedules were tuned today");
  // Two notes, so a line broken after the first is not the last one, which
  // a reader takes for a line that is still arriving.
  f.note("A meeting note of another day");
  f.note("A second meeting note of that day");
  f.tune("topic_route", { route_min: 0.6 });
  await ask(
    f,
    "topic_route:enforce",
    new FakeDecisionProvider({
      answer: (id) => (id.startsWith("route_") ? "T1" : undefined),
      probability: 0.9,
      model: "enforce-model-3",
    }),
  );
});

afterEach(() => f.cleanup());

const assigned = (): unknown => readTopics(f.configPath).fold.assignments.get(record);

/** A pass over the store as it stands: its report, with no file of the store changed. */
function refused() {
  const before = fileContents(root);
  const report = plan(f);
  expect(fileContents(root)).toEqual(before);
  return report;
}

describe("topic planning refuses what it cannot judge", () => {
  test("the control: over a complete read the waiting answer is applied", () => {
    expect(plan(f).status).toBe("planned");
    expect(assigned()).toBe(garden);
  });

  test("topic records that arrive after the read stop the pass, and the next one plans", () => {
    const read = dreamQueue.readDreamWork;
    let arrived: Record<string, string> = {};
    const second = spyOn(dreamQueue, "readDreamWork").mockImplementationOnce((...args) => {
      f.seedTopic("Written by another pass");
      arrived = fileContents(root);
      return read(...args);
    });
    try {
      expect(plan(f)).toEqual({ status: "raced" });
    } finally {
      second.mockRestore();
    }
    expect(fileContents(root)).toEqual(arrived);
    expect(plan(f).status).toBe("planned");
    expect(assigned()).toBe(garden);
  });

  for (const stream of ["topics", "log"]) {
    test(`a shard of ${stream} that cannot be read in full plans nothing`, () => {
      breakShard(root, stream);
      const report = refused();
      expect(report.status).toBe("incomplete-read");
      if (report.status !== "incomplete-read") return;
      expect(report.shards).toHaveLength(1);
      expect(report.shards[0]!.split(/[\\/]/)).toContain(stream);
    });
  }

  test("a note whose body has not arrived plans nothing", () => {
    f.held(`A long note ${"about the garden ".repeat(2_000)}`);
    dropBlobs(root);
    const report = refused();
    expect(report.status).toBe("incomplete-read");
    if (report.status !== "incomplete-read") return;
    expect(report.shards).toContain("pending shared/log-event:1");
  });

  test("a work queue that cannot be read in full plans nothing", () => {
    breakShard(root, "dream-work");
    const report = refused();
    expect(report.status).toBe("incomplete-read");
    if (report.status !== "incomplete-read") return;
    expect(report.shards.some((s) => s.includes("dream-work"))).toBe(true);
  });
});

test("the topic step of a dry pass writes nothing by itself; a live one writes", () => {
  const options = {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    place: testPlace(f.configPath),
    operations: testDreamOperations,
    now: new Date(f.still()),
  };
  const summary = { changed: false } as unknown as DreamRunSummary;
  const before = fileContents(root);
  expect(withTopicPass(summary, { ...options, dryRun: true })).toBe(summary);
  expect(fileContents(root)).toEqual(before);
  // The pass opens the store as the device this process names.
  const device = process.env["O2B_DEVICE_ID"];
  process.env["O2B_DEVICE_ID"] = "dev-a";
  let live: DreamRunSummary;
  try {
    // The first pass of a device in a process settles its own owner claim.
    withTopicPass(summary, options);
    live = withTopicPass(summary, options);
  } finally {
    if (device === undefined) delete process.env["O2B_DEVICE_ID"];
    else process.env["O2B_DEVICE_ID"] = device;
  }
  expect(live.topics?.report).toMatchObject({ status: "planned" });
  expect(assigned()).toBe(garden);
});

describe("a closed question over a state that cannot be read", () => {
  for (const name of CLOSED_OPERATIONS) {
    test(`${name} is unavailable, with the item's own input`, () => {
      const item = {
        body: { operation: name, subject: "no-such-subject", input_hash: "as-asked" },
      } as unknown as DreamWorkItem;
      const input = () =>
        dreamWorkOperation(name)!.currentInput(item, {
          store: f.a,
          now: f.still(),
        } as Parameters<NonNullable<ReturnType<typeof dreamWorkOperation>>["currentInput"]>[1]);
      expect(input()).toBeNull();
      breakShard(root, "topics");
      expect(input()).toEqual({ unavailable: true, input_hash: "as-asked" });
    });
  }
});
