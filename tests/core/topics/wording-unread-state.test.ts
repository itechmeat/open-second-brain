/**
 * The wording of a new topic over a state that cannot be read in full
 * (spec `topic-read-gaps` "A wording over an unreadable state is
 * unavailable"): the item waits for a whole read, and an answer written for
 * an older input is never accepted.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { answerWork, takeWork } from "../../../src/core/dream/queue/queue.ts";
import { dreamWorkOperation } from "../../../src/core/dream/queue/operations.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { FakeDecisionProvider } from "../../helpers/fake-decision-provider.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { TEST_WORK } from "../../helpers/dream-queue-fixtures.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { ask, plan, word } from "./fixtures/closed-run.ts";

const WORDING = "topic-wording";

let f: ClosedFixture;
beforeEach(() => {
  f = closedFixture();
});
afterEach(() => f.cleanup());

/** Five notes of one subject, approved as a new topic and waiting for its wording. */
async function approvedGroup(): Promise<void> {
  f.seedTopic("Shard compaction");
  for (let i = 0; i < 5; i += 1) {
    f.nextDay();
    f.held(`Alley garden beds watering notes from meeting ${i}`, { session: `s${i % 3}` });
  }
  f.tune("topic_new", { veto_below: 0.3 });
  await ask(
    f,
    "topic_new:enforce",
    new FakeDecisionProvider({
      answer: (id: string) => (id.startsWith("new_") ? 0.9 : undefined),
      probability: 0.9,
      model: "enforce-model-3",
    }),
  );
  plan(f);
}

/** Breaks a line inside the topics shard; returns the repair. */
function damage(): () => void {
  const dir = join(f.m.root("dev-a"), "shared", "topics", "dev-a");
  const shard = join(dir, readdirSync(dir)[0]!);
  const whole = readFileSync(shard, "utf8");
  const lines = whole.split("\n");
  writeFileSync(shard, ["{broken", ...lines].join("\n"));
  return () => writeFileSync(shard, whole);
}

const take = () => takeWork(f.queue, { run: "w", filter: (i) => i.body.operation === WORDING });
const live = () => f.items(WORDING).filter((i) => i.state !== "closed");
const topics = () =>
  readPartition(join(f.m.root("dev-a"), "shared"))
    .flatMap((s) => s.records)
    .filter((r) => r.kind === "topic-create");

test("the current input is unavailable, not unchanged", async () => {
  await approvedGroup();
  const [item] = live();
  damage();
  expect(
    dreamWorkOperation(WORDING)!.currentInput(item!, {
      store: f.a,
      vault: null,
      place: testPlace(f.configPath),
      work: TEST_WORK,
      now: f.still(),
    }),
  ).toEqual({ unavailable: true, input_hash: item!.body.input_hash });
});

test("a take leaves the item as it is until the state can be read", async () => {
  await approvedGroup();
  const [before] = live();
  const repair = damage();
  expect(take().item).toBeNull();
  expect(live()).toEqual([before!]);
  repair();
  expect(take().item?.id).toBe(before!.id);
});

test("an answer for a stale input is not accepted, and the topic is worded from the current one", async () => {
  await approvedGroup();
  const [first] = live();
  const leased = take().item!;
  // The input changes while the item is out: another note joins the group.
  const late = f.held("Alley garden beds watering notes from meeting six", { session: "s1" });
  const repair = damage();
  const stale = () =>
    answerWork(f.queue, {
      item: leased.id,
      generation: leased.generation,
      lease_token: leased.lease_token,
      value: { title: "Stale beds", goal: "Written for the older input." },
      agent: "claude",
      model: "agent-model-1",
    });
  expect(stale()).toEqual({ status: "unavailable", reason: "current input is unavailable" });
  expect(f.items(WORDING).map((i) => [i.id, i.state])).toEqual([[first!.id, "leased"]]);

  repair();
  expect(stale().status).toBe("superseded");
  const [second] = live();
  expect(second!.id).not.toBe(first!.id);
  expect(second!.body.evidence).toContain(late);
  expect(word(f, { title: "Alley garden beds", goal: "Keep the beds watered." })).toBe(1);
  plan(f);
  expect(topics().map((r) => r.body["title"])).toEqual(["Shard compaction", "Alley garden beds"]);
});
