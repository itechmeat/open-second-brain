/**
 * While a store migration holds its gate on a vault, a topic change still
 * goes to the store, whose own admission decides, and to no file of the
 * vault. What a dream pass does meanwhile is the dream's own promise.
 */
import { afterEach, expect, test } from "bun:test";

import { holdMigrationGate, releaseMigrationGate } from "../../../src/core/migration-gate.ts";
import { runTopicAction } from "../../../src/core/topics/actions.ts";
import { readTopics } from "../../../src/core/topics/read.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { fileContents } from "./fixtures/store-files.ts";

const RUN = "migrate-topics-gate";
let env: StoreEnv | undefined;
afterEach(() => {
  if (env !== undefined) releaseMigrationGate(env.vault, RUN);
  env?.cleanup();
  env = undefined;
});

test("under a held migration gate a topic change reaches the store alone", () => {
  env = makeStoreEnv("o2b-topics-gate-", { dualWrite: false });
  const { vault, configPath } = env;
  holdMigrationGate(vault, RUN);
  const vaultBefore = fileContents(vault);
  const topic = String(
    runTopicAction(
      { action: "create", title: "Gated topic", scope: "project:o2b" },
      { configPath, agent: "probe", humanRequest: true },
    )["topic"],
  );
  runTopicAction({ action: "goal", topic, goal: "Kept" }, { configPath, agent: "probe" });
  expect(readTopics(configPath).fold.topics.get(topic)?.goal).toBe("Kept");
  expect(fileContents(vault)).toEqual(vaultBefore);
});
