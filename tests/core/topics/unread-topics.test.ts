/**
 * Topics that could not be read in full (spec `topic-read-gaps` "An
 * unreadable topics record is reported"): the list and the show say so, a
 * topic that may be in the unread shard is refused as unreadable and not as
 * absent, and the digest, the session start block and the completion of a
 * milestone do the same.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";
import { completeItem } from "../../../src/core/board/route-completion.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { runTopicAction, type TopicActionInput } from "../../../src/core/topics/actions.ts";
import { TOPIC_MILESTONE_KIND } from "../../../src/core/topics/constants.ts";
import { readTopicReview, renderTopicReview } from "../../../src/core/topics/review.ts";
import { TopicWriteError } from "../../../src/core/topics/write.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { runTopicShowWithPage } from "../../../src/core/view/topic-show.ts";
import { closedFixture, type ClosedFixture } from "./fixtures/closed-fixture.ts";

let f: ClosedFixture;
let known: string;
beforeEach(() => {
  f = closedFixture();
  known = f.seedTopic("Shard compaction");
});
afterEach(() => f.cleanup());

const SHARD = "shared/topics/dev-a/";
const absent = newUlid(Date.UTC(2026, 10, 1));

/** Puts a line that is no record at the head of the topics shard. */
function damage(): void {
  const dir = join(f.m.root("dev-a"), "shared", "topics", "dev-a");
  const shard = join(dir, readdirSync(dir)[0]!);
  writeFileSync(shard, `{broken\n${readFileSync(shard, "utf8")}`);
}

const act = (input: TopicActionInput) => runTopicAction(input, { configPath: f.configPath });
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
  expect(renderTopicReview(readTopicReview(f.still(), f.configPath))).toBe("");
});

describe("a topics shard read only in part", () => {
  beforeEach(damage);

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
    ]) {
      const err = thrown(run);
      expect(err).toBeInstanceOf(TopicWriteError);
      expect((err as TopicWriteError).reason).toBe("unreadable");
      expect(err.message).toContain("cannot be read in full");
      expect(err.message).not.toContain("no topic");
    }
  });

  test("the digest says that nothing could be asked", () => {
    const section = renderTopicReview(readTopicReview(f.still(), f.configPath));
    expect(section).toStartWith("## Topics\n");
    expect(section).toContain("could not be read in full");
    expect(section).not.toContain(SHARD);
  });
});

test("a milestone that may be in the unread shard is refused as such", () => {
  const item = f.seedItem(known, TOPIC_MILESTONE_KIND, { text: "Ship it" });
  damage();
  const complete = (id: string) =>
    completeItem(f.vault, `milestone:${known}/${id}`, {
      source: OWN_STORE,
      actor: "human",
      boardHost: BOARD_HOST,
      store: f.a,
    });
  expect(complete("other")).toMatchObject({ refused: "store-incomplete" });
  void item;
});
