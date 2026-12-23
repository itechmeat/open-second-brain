/**
 * When a long pass collects garbage between its steps, and where the modes of
 * the answer quote check come from: the settings file of a vault that has not
 * switched to the store, the settings records of one that has. A setting that
 * cannot be read raises and is never answered with the default.
 */

import { afterEach, expect, spyOn, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";

import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import { BrainConfigError } from "../../../src/core/paths/index.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import {
  collectBetweenSteps,
  STEP_COLLECT_MIN_RSS_BYTES,
} from "../../../src/core/runtime/process-alive.ts";
import { resolveAnswerQuoteCheckModes } from "../../../src/core/runtime/quote-check-modes.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

test("garbage is collected from the threshold up and not below it", () => {
  const gc = spyOn(Bun, "gc").mockImplementation(() => 0);
  const rss = spyOn(process.memoryUsage, "rss");
  try {
    rss.mockImplementation(() => STEP_COLLECT_MIN_RSS_BYTES - 1);
    collectBetweenSteps();
    expect(gc).not.toHaveBeenCalled();
    rss.mockImplementation(() => STEP_COLLECT_MIN_RSS_BYTES);
    collectBetweenSteps();
    expect(gc.mock.calls).toEqual([[true]]);
  } finally {
    rss.mockRestore();
    gc.mockRestore();
  }
});

const DEFAULTS = { recall: "shadow", active: "shadow", subagent: "shadow" } as const;

const reads = await openPolicy({ vault: null, configPath: "unused" }).settingReads();

test("a missing read of the settings is refused by name, before any default", () => {
  for (const member of ["readSettingsInStore", "readBrainSettingsFromStore"]) {
    const partial = { ...reads, [member]: undefined };
    expect(() => resolveAnswerQuoteCheckModes("/nowhere", "/nowhere", partial as never)).toThrow(
      new RegExp(`requires the policy operation ${member} from the caller`),
    );
  }
});

test("a vault that has not switched answers from its settings file", () => {
  env = makeStoreEnv("o2b-quote-modes-file-");
  const { vault, configPath } = env;
  const modes = () => resolveAnswerQuoteCheckModes(vault, configPath, reads);
  writeFileSync(brainConfigPath(vault), "schema_version: 1\n");
  expect(modes()).toEqual(DEFAULTS);
  writeFileSync(
    brainConfigPath(vault),
    "schema_version: 1\nquote_check:\n  recall: enforce\n  subagent: off\n",
  );
  expect(modes()).toEqual({ recall: "enforce", active: "shadow", subagent: "off" });
  writeFileSync(brainConfigPath(vault), "schema_version: 1\nquote_check:\n  recall: often\n");
  expect(modes).toThrow(BrainConfigError);
});

test("a switched vault answers from its settings records and not from the file", async () => {
  env = makeStoreEnv("o2b-quote-modes-store-");
  const { vault, configPath, storeRoot } = env;
  switchDevice(storeRoot);
  const modes = () => resolveAnswerQuoteCheckModes(vault, configPath, reads);
  writeFileSync(
    brainConfigPath(vault),
    "schema_version: 1\nquote_check:\n  active: enforce\n  subagent: off\n",
  );
  expect(modes()).toEqual(DEFAULTS);
  const policy = openPolicy({ vault, configPath, warn: () => {} });
  try {
    const { setBrainSetting } = await policy.settings();
    const owner = { authority: "human", agent: "t", forgetDreamOwnerCheck: () => {} } as const;
    setBrainSetting(owner, "quote_check.recall", "enforce");
  } finally {
    policy.close();
  }
  expect(modes()).toEqual({ ...DEFAULTS, recall: "enforce" });
  // Settings that do not validate raise, whichever setting is at fault.
  appendFileSync(configPath, "brain_install_hook_timeout_seconds: 0\n");
  expect(modes).toThrow(BrainConfigError);
});
