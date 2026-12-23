/**
 * What topics take from the dream arrives as values of one composer. Each
 * member is the binding of its owner, a call without one is refused by its
 * name before it answers or writes anything, and the merge hints of the
 * review read the same in a process that registered no topic operation.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { defaultConfigPath } from "../../src/core/config.ts";
import { renderDigest } from "../../src/core/delivery/digest.ts";
import { openDream } from "../../src/core/dream/index.ts";
import { readDreamWorkAt } from "../../src/core/dream/queue/queue.ts";
import { MissingOperationError } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { runTopicAction } from "../../src/core/topics/actions.ts";
import { boardStoreWith } from "../../src/core/maintenance/board-store.ts";
import { openTopics } from "../../src/core/topics/index.ts";
import { readTopicReview } from "../../src/core/topics/review.ts";
import {
  standingMergeHints,
  TOPIC_REVIEW_MEMBERS,
  type TopicReviewOperations,
} from "../../src/core/topics/verdicts.ts";
import { closedFixture, type ClosedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { ask, plan } from "../core/topics/fixtures/closed-run.ts";
import { fileContents } from "../core/topics/fixtures/store-files.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { FakeDecisionProvider } from "../helpers/fake-decision-provider.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { BOARD_FOLD } from "../helpers/board-topics.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const CLI = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");
const topics = await openTopics().review();
const review = await topics.loadTopicReviewOperations();
const { dreamWorkOperation } = await openDream().queue();
const sections = { ...(await openTopics().review()), dreamWorkOperation };
const { storePagesIn } = await openRules().groups("pages");

let f: ClosedFixture;
beforeEach(() => {
  f = closedFixture();
});
afterEach(() => f.cleanup());

test("each member of the review operations is the binding of its owner", () => {
  expect(Object.keys(review).toSorted()).toEqual([...TOPIC_REVIEW_MEMBERS].toSorted());
  expect(review.readDreamWorkAt).toBe(readDreamWorkAt);
});

describe.each([...TOPIC_REVIEW_MEMBERS])("without %s", (member) => {
  const partial = { ...review, [member]: undefined } as unknown as TopicReviewOperations;
  const entries: ReadonlyArray<readonly [string, (configPath: string) => unknown]> = [
    [
      "the review action",
      (configPath) =>
        runTopicAction({ action: "review" }, { configPath, reviewOperations: partial }),
    ],
    ["the read of the digest", (configPath) => readTopicReview(f.still(), configPath, partial)],
    ["the merge hints", () => standingMergeHints(f.a.root, f.a.partitions, partial)],
    [
      "the digest, before it reads the vault",
      (configPath) =>
        renderDigest(
          f.vault,
          {
            policy: testRulePolicy,
            storePagesIn,
            topicReview: { ...sections, ...partial },
            boardStore: boardStoreWith(configPath, BOARD_FOLD),
            configPath,
          },
          defaultConfigPath(),
        ),
    ],
    [
      "the JSON digest, which has no topic section",
      (configPath) =>
        renderDigest(
          f.vault,
          {
            policy: testRulePolicy,
            storePagesIn,
            topicReview: { ...sections, ...partial },
            boardStore: boardStoreWith(configPath, BOARD_FOLD),
            configPath,
            format: "json",
          },
          defaultConfigPath(),
        ),
    ],
  ];

  test.each([...entries])("%s is refused by that name", (_name, call) => {
    const before = fileContents(f.m.parent);
    const refusal = (configPath: string): Error => {
      try {
        call(configPath);
      } catch (err) {
        return err as Error;
      }
      throw new Error("the call was not refused");
    };
    // On a machine whose store is not there the review answers early.
    const storeRoot = process.env["OPEN_SECOND_BRAIN_STORE_ROOT"]!;
    for (const root of [storeRoot, join(f.m.parent, "no-store")]) {
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = root;
      const said = refusal(f.configPath);
      expect(said).toBeInstanceOf(MissingOperationError);
      expect(said.message).toContain(member);
    }
    process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = storeRoot;
    expect(fileContents(f.m.parent)).toEqual(before);
  });
});

test("the merge hints of the review need no registered operation", async () => {
  const a = f.seedTopic("Shard compaction window tuning");
  const b = f.seedTopic("Shard compaction window settings");
  f.tune("topic_same", { same_min: 0.7 });
  await ask(
    f,
    "topic_same:enforce",
    new FakeDecisionProvider({
      answer: (id) => (id.startsWith("pair_") ? "same" : undefined),
      probability: 0.9,
      model: "enforce-model-3",
    }),
  );
  plan(f);
  // The command loads the review operations only; this process has registered all of them.
  const child = Bun.spawnSync([process.execPath, CLI, "topic", "review", "--json"], {
    env: { ...process.env, OPEN_SECOND_BRAIN_CONFIG: f.configPath },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(child.exitCode).toBe(0);
  const answer = JSON.parse(child.stdout.toString()) as { merges: unknown[] };
  const here = runTopicAction(
    { action: "review" },
    { configPath: f.configPath, reviewOperations: review },
  );
  expect(answer.merges).toEqual(here["merges"] as unknown[]);
  expect(answer.merges).toMatchObject([{ topics: [a, b], judged: "same" }]);
});
