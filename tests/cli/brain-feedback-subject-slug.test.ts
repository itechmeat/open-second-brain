/**
 * `o2b brain feedback --about` records the subject on the rule the write
 * made: the slug its topic gives, as `brain_feedback` names it, not the
 * topic as typed.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";

import { readRuleSubjects } from "../../src/core/brain/rule-subject-store.ts";
import { STORE_CATCH_UP_INTERVAL_ENV } from "../../src/core/search/brain-store/constants.ts";
import { runCli } from "../helpers/run-cli.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-cli-subject-slug-", { legacyTree: false, dualWrite: false });
});
afterEach(() => env.cleanup());

test("the subject lands on the rule the topic names", async () => {
  const res = await runCli(
    [
      "brain",
      "feedback",
      "--topic",
      "Commit Voice",
      "--signal",
      "positive",
      "--principle",
      "Write commit subjects in plain words.",
      "--force-confirmed",
      "--about",
      "environment",
      "--json",
    ],
    {
      cwd: env.parent,
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath, [STORE_CATCH_UP_INTERVAL_ENV]: "0" },
    },
  );
  expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
  const read = readRuleSubjects(env.configPath)!;
  const rules = [...read.prefs.keys()];
  expect(rules).toHaveLength(1);
  expect([...read.subjects.keys()]).toEqual(rules);
});
