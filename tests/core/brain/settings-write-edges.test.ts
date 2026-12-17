import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Edges of the brain settings writer: an unset of a top-level scalar in
 * `_brain.yaml` removes the key, `list` works on a vault with no settings
 * file yet, a settings write holds the lock the schema mutation takes on
 * the file, and an agent refused over an operator's reset is told so.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import lockfile from "proper-lockfile";

import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import {
  getBrainSetting,
  listBrainSettings,
  setBrainSetting,
  unsetBrainSetting,
} from "../../../src/core/brain/policy/settings-write.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const human = (vault: string | null) => ({
  vault,
  authority: "human" as const,
  agent: "t",
  forgetDreamOwnerCheck: () => {},
  configPath: defaultConfigPath(),
});
const agent = (vault: string | null) => ({
  vault,
  authority: "agent" as const,
  agent: "t",
  forgetDreamOwnerCheck: () => {},
  configPath: defaultConfigPath(),
});

describe("the settings writer on an unswitched machine", () => {
  test("unsetting a top-level scalar removes the key from _brain.yaml", () => {
    env = makeStoreEnv("o2b-settings-unset-scalar-");
    setBrainSetting(human(env.vault), "primary_agent", "claude");
    unsetBrainSetting(human(env.vault), "primary_agent");
    expect(readFileSync(brainConfigPath(env.vault), "utf8")).not.toMatch(/^primary_agent:/m);
    expect(
      getBrainSetting({ configPath: defaultConfigPath(), vault: env.vault }, "primary_agent").set,
    ).toBe(false);
  });

  test("a key its block parser reads under another name is a setting", () => {
    // `active.most_applied_window_days` is read into `active.most_applied`,
    // so it never survives validation under its own name; it is still a
    // key the parser reads, on both kinds of machine.
    env = makeStoreEnv("o2b-settings-renamed-key-");
    const out = setBrainSetting(human(env.vault), "active.most_applied_window_days", 14);
    expect(out).toMatchObject({ value: 14, changed: true });
    expect(readFileSync(brainConfigPath(env.vault), "utf8")).toMatch(
      /^ {2}most_applied_window_days: 14$/m,
    );
  });

  test("list answers on a vault with no settings file yet", () => {
    env = makeStoreEnv("o2b-settings-list-nofile-");
    rmSync(brainConfigPath(env.vault));
    expect(
      listBrainSettings({ configPath: defaultConfigPath(), vault: env.vault }).settings,
    ).toEqual([]);
  });

  test("a write does not run while a schema mutation holds the file lock", () => {
    env = makeStoreEnv("o2b-settings-lock-");
    const path = brainConfigPath(env.vault);
    const release = lockfile.lockSync(path, { stale: 30_000, realpath: false });
    try {
      expect(() => setBrainSetting(human(env!.vault), "dream.candidate_threshold", 7)).toThrow(
        /lock/,
      );
    } finally {
      release();
    }
    setBrainSetting(human(env.vault), "dream.candidate_threshold", 7);
    expect(
      getBrainSetting(
        { configPath: defaultConfigPath(), vault: env.vault },
        "dream.candidate_threshold",
      ).value,
    ).toBe(7);
  });
});

describe("the settings writer once switched", () => {
  test("an agent refused over an operator's reset is told it was reset", () => {
    env = makeStoreEnv("o2b-settings-reset-", { legacyTree: false, configureVault: false });
    setBrainSetting(human(null), "dream.candidate_threshold", 6);
    unsetBrainSetting(human(null), "dream.candidate_threshold");
    expect(() => setBrainSetting(agent(null), "dream.candidate_threshold", 3)).toThrow(
      /reset to its default by the operator/,
    );
  });

  test.each([
    ["dream.auto", true],
    ["dream.candidate_threshold", 6],
  ])("a write of %s without the dream day check refuses before any record", (name, value) => {
    env = makeStoreEnv("o2b-settings-no-dream-check-", {
      legacyTree: false,
      configureVault: false,
    });
    const { forgetDreamOwnerCheck: _omitted, ...withoutCheck } = human(null);
    expect(() =>
      setBrainSetting(withoutCheck as unknown as ReturnType<typeof human>, name, value),
    ).toThrow(TypeError);
    expect(getBrainSetting({ configPath: defaultConfigPath(), vault: null }, name).set).toBe(false);
  });
});
