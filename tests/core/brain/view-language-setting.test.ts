import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * `view.language` is retired: every fixed word of the human view is
 * English, so no setting selects its language. A value an earlier
 * release stored still folds without a rejection (a key this release does
 * not know) and changes nothing; the settings command and tool answer the
 * name as no setting, and the listing does not show it.
 */
import { afterEach, describe, expect, test } from "bun:test";

import {
  BrainSettingError,
  getBrainSetting,
  listBrainSettings,
  setBrainSetting,
} from "../../../src/core/brain/policy/settings-write.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { foldSettings, settingValue } from "../../../src/core/store/fold-settings.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { partitionRecords } from "./store-only/fixtures.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

function errorOf(fn: () => unknown): BrainSettingError {
  try {
    fn();
  } catch (err) {
    if (err instanceof BrainSettingError) return err;
    throw err;
  }
  throw new Error("expected a BrainSettingError");
}

const human = (vault: string | null) => ({
  vault,
  authority: "human" as const,
  agent: "t",
  forgetDreamOwnerCheck: () => {},
  configPath: defaultConfigPath(),
});

describe("view.language, retired", () => {
  test("a value an earlier release stored folds without a rejection and lists nothing", () => {
    env = makeStoreEnv("o2b-viewlang-old-", { legacyTree: false, configureVault: false });
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "owner",
      body: { key: "view.language", value: "fr-CA", authority: "human" },
    });
    const fold = foldSettings(partitionRecords(env.storeRoot, "shared"));
    expect(fold.rejected).toEqual([]);
    // Read as a plain value of a key this release does not know: nothing reads it.
    expect(settingValue(fold, "view.language")).toBe("fr-CA");
    expect(
      listBrainSettings({ configPath: defaultConfigPath(), vault: null }).settings.map(
        (s) => s.name,
      ),
    ).not.toContain("view.language");
  });

  test("get and set answer it as no setting", () => {
    env = makeStoreEnv("o2b-viewlang-gone-", { legacyTree: false, configureVault: false });
    expect(
      errorOf(() =>
        getBrainSetting({ configPath: defaultConfigPath(), vault: null }, "view.language"),
      ).code,
    ).toBe("unknown_setting");
    expect(errorOf(() => setBrainSetting(human(null), "view.language", "fr")).code).toBe(
      "unknown_setting",
    );
    expect(partitionRecords(env.storeRoot, "shared")).toEqual([]);
  });
});
