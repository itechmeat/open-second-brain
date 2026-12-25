/**
 * Topics that could not be read in full (spec `topic-read-gaps` "An
 * unreadable topics record is reported"): the list and the show say so, a
 * topic that may be in the unread shard is refused as unreadable and not as
 * absent, and the digest, the session start block and the completion of a
 * milestone do the same.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { runTopicAction, type TopicActionInput } from "../../../src/core/topics/actions.ts";
import { TOPIC_MILESTONE_KIND } from "../../../src/core/topics/constants.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { readTopicReview, renderTopicReview } from "../../../src/core/topics/review.ts";
import { topicReview } from "../../helpers/topic-review.ts";
import { TopicWriteError } from "../../../src/core/topics/write.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";
import { runTopicShowWithPage } from "../../helpers/view-topics.ts";
import { BOARD_TOPICS } from "../../helpers/board-topics.ts";

const { planNoteTopic } = await openTopics().note();
const { BOARD_HOST } = await openInstall().boardHost();

let f: ClosedFixture;
let known: string;
beforeEach(() => {
  f = closedFixture();
  known = f.seedTopic("Shard compaction");
});
afterEach(() => f.cleanup());

const SHARD = "shared/topics/dev-a/";
const absent = newUlid(Date.UTC(2026, 10, 1));

const act = (input: TopicActionInput) =>
  runTopicAction(input, { configPath: f.configPath, reviewOperations: topicReview });
const show = (topic: string) =>
  runTopicShowWithPage({ action: "show", topic }, { configPath: f.configPath });
const thrown = (run: () => unknown): Error => {
  try {
    run();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected a refusal");
};

test("control: a whole read says nothing of it, and an unknown id is absent", () => {
  expect(act({ action: "list" })).not.toHaveProperty("incomplete");
  expect(show(known)).not.toHaveProperty("incomplete");
  expect(thrown(() => show(absent)).message).toBe(`no topic with id ${absent}`);
  expect(renderTopicReview(readTopicReview(f.still(), f.configPath, topicReview))).toBe("");
});

describe("a topics shard read only in part", () => {
  beforeEach(() => void f.damageTopics());

  test("the list and the show carry what was read and say that it is not all", () => {
    for (const answer of [act({ action: "list" }), show(known)]) {
      expect(answer["incomplete"]).toBe(true);
      expect(String(answer["unreadable"])).toStartWith(SHARD);
    }
    expect(act({ action: "list" })["topics"]).toHaveLength(1);
  });

  test("below local reach no shard is named", () => {
    withPrivateWithheld(true, () => {
      for (const answer of [act({ action: "list" }), show(known)]) {
        expect(answer["incomplete"]).toBe(true);
        expect(answer).not.toHaveProperty("unreadable");
      }
      expect(thrown(() => show(absent)).message).not.toContain(SHARD);
    });
  });

  test("an id that was not found is refused as unreadable, by a read and by a write", () => {
    for (const run of [
      () => show(absent),
      () => act({ action: "rename", topic: absent, title: "New" }),
      () => act({ action: "undo", record: absent }),
      // The topic was read; the item or the merge named may be in the unread shard.
      () =>
        act({
          action: "record",
          topic: known,
          kind: "milestone-done",
          fields: { milestone: "m1", evidence: "it is done" },
        }),
      () => act({ action: "record", topic: known, kind: "milestone", owner: absent }),
      () => act({ action: "split", topic: known, into: known, items: ["m1"] }),
    ]) {
      const err = thrown(run);
      expect(err).toBeInstanceOf(TopicWriteError);
      expect((err as TopicWriteError).reason).toBe("unreadable");
      expect(err.message).toContain("cannot be read in full");
      expect(err.message).not.toContain("no topic");
    }
  });

  test("the digest says that nothing could be asked", () => {
    const section = renderTopicReview(readTopicReview(f.still(), f.configPath, topicReview));
    expect(section).toStartWith("## Topics\n");
    expect(section).toContain("could not be read in full");
    expect(section).not.toContain(SHARD);
  });
});

describe("a store that does not open", () => {
  const folder = () => process.env["OPEN_SECOND_BRAIN_STORE_ROOT"]!;
  beforeEach(() => writeFileSync(join(folder(), "shared", "store.json"), "{ broken"));

  test("the list and the review say that nothing was read, and name the store", () => {
    for (const action of ["list", "review"] as const) {
      expect(act({ action })).toMatchObject({ incomplete: true, unreadable: [folder()] });
    }
    withPrivateWithheld(true, () => {
      const list = act({ action: "list" });
      expect(list["incomplete"]).toBe(true);
      expect(list).not.toHaveProperty("unreadable");
    });
  });

  test("a topic is refused as unreadable, not as absent, by a read and by a write", () => {
    for (const run of [
      () => show(known),
      () => act({ action: "rename", topic: known, title: "New" }),
    ]) {
      const err = thrown(run);
      expect(err).toBeInstanceOf(TopicWriteError);
      expect((err as TopicWriteError).reason).toBe("unreadable");
      expect(err.message).not.toContain("no topic");
    }
  });

  test("a note that names a topic is told so, not that this machine has no store", () => {
    const message = thrown(() => planNoteTopic("Shard compaction", null, f.configPath)).message;
    expect(message).toContain("the topics could not be read whole");
  });

  test("the digest says that nothing could be asked", () => {
    const section = renderTopicReview(readTopicReview(f.still(), f.configPath, topicReview));
    expect(section).toContain("could not be read in full");
  });
});

test("a store that is not there has no topics", () => {
  process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = join(f.vault, "nowhere");
  expect(act({ action: "list" })).toEqual({ action: "list", topics: [] });
  expect(thrown(() => show(known)).message).toBe(`no topic with id ${known}`);
  expect(readTopicReview(f.still(), f.configPath, topicReview)).toBeNull();
  expect(thrown(() => planNoteTopic("Any", null, f.configPath)).message).toContain(
    "this machine has none",
  );
});

test("a milestone that may be in the unread shard is refused as such", () => {
  const item = f.seedItem(known, TOPIC_MILESTONE_KIND, { text: "Ship it" });
  f.damageTopics();
  const complete = (id: string) =>
    completeItem(f.vault, `milestone:${known}/${id}`, {
      topics: BOARD_TOPICS,
      source: OWN_STORE,
      actor: "human",
      boardHost: BOARD_HOST,
      store: f.a,
    });
  expect(complete("other")).toMatchObject({ refused: "store-incomplete" });
  // One that was read is refused too: its privacy cannot be judged.
  expect(complete(item)).toMatchObject({ refused: "store-incomplete" });
});
