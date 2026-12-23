/**
 * T4: topic changes, reads, notes that join a topic, closed questions and
 * planning, interleaved on two vaults with separate stores in one process.
 * Each vault ends as the same steps on that vault alone leave it, and no
 * file of one holds a word of the other.
 */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";

import { DREAM_WORK_STREAM } from "../../src/core/dream/queue/constants.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { runTopicAction } from "../../src/core/topics/actions.ts";
import { attachNoteToTopic, planNoteTopic } from "../../src/core/topics/note-topic.ts";
import { readTopicReview, renderTopicReview } from "../../src/core/topics/review.ts";
import { topicReview } from "../helpers/topic-review.ts";
import { runTopicShowWithPage } from "../../src/core/view/topic-show.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { ask, plan, word } from "../core/topics/fixtures/closed-run.ts";
import { fileContents } from "../core/topics/fixtures/store-files.ts";
import { FakeDecisionProvider } from "../helpers/fake-decision-provider.ts";

setDefaultTimeout(60_000);

const open: ClosedFixture[] = [];
const deviceBefore = process.env["O2B_DEVICE_ID"];
afterEach(() => {
  if (deviceBefore === undefined) delete process.env["O2B_DEVICE_ID"];
  else process.env["O2B_DEVICE_ID"] = deviceBefore;
  for (const f of open.splice(0).reverse()) f.cleanup();
});

function brain(): ClosedFixture {
  const f = closedFixture();
  switchDevice(f.m.root("dev-a"));
  open.push(f);
  return f;
}

/** What the process names while it works on `f`: its store, its vault, its config. */
function enter(f: ClosedFixture): void {
  process.env[STORE_ROOT_ENV] = f.m.root("dev-a");
  process.env["VAULT_DIR"] = f.vault;
  process.env["O2B_DEVICE_ID"] = "dev-a";
}

const provider = () =>
  new FakeDecisionProvider({
    answer: (id) => (id.startsWith("new_") ? 0.9 : id.startsWith("route_") ? "T0" : undefined),
    probability: 0.9,
    model: "enforce-model-3",
  });

/** The steps of one vault, each a call of its own; `mark` stands in every text it writes. */
function steps(f: ClosedFixture, mark: string): ReadonlyArray<() => unknown> {
  const by = { configPath: f.configPath, agent: `agent-${mark}` };
  let made = "";
  return [
    () => {
      made = String(
        runTopicAction({ action: "create", title: `Harbour ${mark}`, scope: "project:o2b" }, by)[
          "topic"
        ],
      );
    },
    () =>
      runTopicAction(
        { action: "record", topic: made, kind: "decision", fields: { text: `Chose ${mark}` } },
        by,
      ),
    () => {
      const note = f.note(`Noted ${mark}`);
      const target = planNoteTopic(`Harbour ${mark}`, "o2b", f.configPath, f.vault);
      expect(attachNoteToTopic(target, note, by).attached).toBe(true);
    },
    () => runTopicAction({ action: "status", topic: made, status: "waiting" }, by),
    () => {
      for (let i = 0; i < 5; i += 1) {
        f.nextDay();
        f.held(`Garden beds of ${mark} watering plan, meeting ${i}`, { session: `s${i % 3}` });
      }
      f.tune("topic_new", { veto_below: 0.3 });
    },
    () => ask(f, "topic_new:enforce", provider()),
    () => expect(plan(f).status).toBe("planned"),
    () => word(f, { title: `Garden ${mark}`, goal: `Water the beds of ${mark}` }),
    () => expect(plan(f).status).toBe("planned"),
  ];
}

/** What a reader is told of the vault, free of the ids each run draws anew. */
function told(f: ClosedFixture): unknown {
  enter(f);
  const topics = runTopicAction({ action: "list" }, { configPath: f.configPath })[
    "topics"
  ] as Array<Record<string, unknown>>;
  return {
    topics: topics
      .map((topic) => {
        const shown = runTopicShowWithPage(
          { action: "show", topic: String(topic["id"]) },
          { configPath: f.configPath },
        )["topic"] as Record<string, unknown>;
        return {
          title: shown["title"],
          goal: shown["goal"],
          status: shown["status"],
          held: shown["held_records"],
          items: (shown["items"] as Array<Record<string, unknown>>).map((i) => [
            i["kind"],
            i["text"],
            i["agent"],
          ]),
        };
      })
      .toSorted((a, b) => String(a.title).localeCompare(String(b.title))),
    work: f
      .items()
      .map((item) => [item.body.operation, item.state])
      .toSorted(),
    review: renderTopicReview(readTopicReview(f.still(), f.configPath, topicReview)),
  };
}

/** What the steps leave when nothing else runs, as the test of a vault alone holds. */
function left(mark: string): unknown {
  const each = (count: number, operation: string, state: string) =>
    Array.from({ length: count }, () => [operation, state]);
  return {
    topics: [
      {
        title: `Garden ${mark}`,
        goal: `Water the beds of ${mark}`,
        status: "active",
        held: 5,
        items: [],
      },
      {
        title: `Harbour ${mark}`,
        goal: null,
        status: "waiting",
        held: 1,
        items: [["decision", `Chose ${mark}`, `agent-${mark}`]],
      },
    ],
    work: [
      ...each(1, "event-kind", "waiting"),
      ...each(6, "human-readable", "waiting"),
      ...each(1, "topic-new", "finished"),
      ...each(1, "topic-wording", "finished"),
    ],
    review: "",
  };
}

// Two tests share the one expectation, so no vault repeats the steps of
// another only to be compared with it: every step syncs to the disk.
test("the steps on a vault alone leave what each of the two is held to", async () => {
  const f = brain();
  for (const step of steps(f, "zqalone")) {
    enter(f);
    // eslint-disable-next-line no-await-in-loop
    await step();
  }
  expect(told(f)).toEqual(left("zqalone"));
});

test("two vaults used in turn end as each would alone, and share no word", async () => {
  const a = brain();
  const b = brain();
  const [first, second] = [steps(a, "zqalpha"), steps(b, "zqbravo")];
  for (let i = 0; i < first.length; i += 1) {
    // One step of A, one of B, and a read of A before B's work is its last.
    for (const [f, step] of [
      [a, first[i]!],
      [b, second[i]!],
      [a, () => told(a)],
    ] as const) {
      enter(f);
      // eslint-disable-next-line no-await-in-loop
      await step();
    }
  }
  expect(told(a)).toEqual(left("zqalpha"));
  expect(told(b)).toEqual(left("zqbravo"));
  for (const [f, foreign] of [
    [a, "zqbravo"],
    [b, "zqalpha"],
  ] as const) {
    const files = fileContents(f.m.root("dev-a"));
    expect(Object.keys(files).some((path) => path.includes(DREAM_WORK_STREAM))).toBe(true);
    expect(Object.keys(files).filter((path) => files[path]!.includes(foreign))).toEqual([]);
  }
});
