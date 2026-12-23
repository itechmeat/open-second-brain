/**
 * While a store migration holds its gate on a vault that keeps its pages, a
 * topic change is refused and nothing is written. On a machine served from
 * the store the gate is a leftover: the change goes to the store and to no
 * file of the vault. What a dream pass does meanwhile is the dream's own
 * promise.
 */
import { afterEach, expect, test } from "bun:test";

import {
  holdMigrationGate,
  MigrationInProgressError,
  releaseMigrationGate,
} from "../../../src/core/migration-gate.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { readTopics } from "../../../src/core/topics/read.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { fileContents } from "./fixtures/store-files.ts";

const RUN = "migrate-topics-gate";
let env: StoreEnv | undefined;
afterEach(() => {
  if (env !== undefined) releaseMigrationGate(env.vault, RUN);
  env?.cleanup();
  env = undefined;
});

function create(configPath: string): string {
  return String(
    runTopicAction(
      { action: "create", title: "Gated topic", scope: "project:o2b" },
      { configPath, agent: "probe", humanRequest: true },
    )["topic"],
  );
}

test("under a held migration gate a topic change of a vault that keeps its pages is refused", () => {
  env = makeStoreEnv("o2b-topics-gate-", { dualWrite: false });
  const { vault, configPath, storeRoot } = env;
  const topic = create(configPath);
  holdMigrationGate(vault, RUN);
  const before = [fileContents(vault), fileContents(storeRoot)];
  expect(() => create(configPath)).toThrow(MigrationInProgressError);
  expect(() =>
    runTopicAction({ action: "goal", topic, goal: "Lost" }, { configPath, agent: "probe" }),
  ).toThrow(MigrationInProgressError);
  // Asked before the topics are read: a topic that is not there is no other answer.
  expect(() =>
    runTopicAction({ action: "goal", topic: "absent", goal: "Lost" }, { configPath }),
  ).toThrow(MigrationInProgressError);
  expect([fileContents(vault), fileContents(storeRoot)]).toEqual(before);
  expect(readTopics(configPath).fold.topics.get(topic)?.goal).toBeNull();
});

test("a gate left on a machine served from the store lets the change reach the store alone", () => {
  env = makeStoreEnv("o2b-topics-gate-", { legacyTree: false });
  const { vault, configPath, storeRoot } = env;
  switchDevice(storeRoot);
  holdMigrationGate(vault, RUN);
  const vaultBefore = fileContents(vault);
  const topic = create(configPath);
  runTopicAction({ action: "goal", topic, goal: "Kept" }, { configPath, agent: "probe" });
  expect(readTopics(configPath).fold.topics.get(topic)?.goal).toBe("Kept");
  expect(fileContents(vault)).toEqual(vaultBefore);
});
