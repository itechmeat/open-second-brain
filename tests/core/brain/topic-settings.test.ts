import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The topic settings (`topics.*`): shared, store-native, operator-only
 * settings with the settings fold's rule and default, so the owner can
 * tune what the dream pass turns into a topic and no agent can.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { STORE_NATIVE_SETTINGS } from "../../../src/core/brain/policy/settings-names.ts";
import {
  BrainSettingError,
  getBrainSetting,
  setBrainSetting,
} from "../../../src/core/brain/policy/settings-write.ts";
import {
  OWNER_SETTINGS,
  ownerVerbIn,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTES,
  SETTING_TOPIC_MIN_RECORDS,
  SETTING_TOPIC_MIN_SESSIONS,
  SETTING_TOPIC_QUIET_DAYS,
} from "../../../src/core/store/constants.ts";
import { foldSettings, settingValue } from "../../../src/core/store/fold-settings.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { partitionRecords, switchDevice } from "./store-only/fixtures.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const DEFAULTS: ReadonlyArray<readonly [string, number]> = [
  [SETTING_TOPIC_MIN_RECORDS, 5],
  [SETTING_TOPIC_MIN_SESSIONS, 2],
  [SETTING_TOPIC_QUIET_DAYS, 30],
  [SETTING_TOPIC_MIN_NOTES, 3],
  [SETTING_TOPIC_MIN_NOTE_SESSIONS, 3],
  [SETTING_TOPIC_MIN_NOTE_DAYS, 3],
];

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof BrainSettingError) return err.code;
    throw err;
  }
  return "no error";
}

describe("the topic settings", () => {
  test("each is store-native, operator-only, with its default", () => {
    for (const [key, fallback] of DEFAULTS) {
      expect(STORE_NATIVE_SETTINGS[key]).toMatchObject({ default: fallback, operatorOnly: true });
      expect(settingValue(foldSettings([]), key)).toBe(fallback);
    }
  });

  test("one mechanism: the owner's settings are a stricter tier of the operator-only ones, and no topic setting is in it", () => {
    // Every owner's setting is operator-only too (brain_settings refuses it
    // to an agent, and the program its shell's `o2b brain settings set`);
    // the owner's tier adds the fold's rejection of any other authority. The
    // topic settings tune what the dream pass may turn into a topic:
    // operator-only, without that rejection.
    for (const key of OWNER_SETTINGS) {
      expect({ key, operatorOnly: STORE_NATIVE_SETTINGS[key]?.operatorOnly }).toEqual({
        key,
        operatorOnly: true,
      });
    }
    for (const [key] of DEFAULTS) expect(OWNER_SETTINGS.has(key)).toBe(false);
    // The mark on a setting of the store and the command that asks for the
    // owner come from one list.
    for (const [key, { operatorOnly }] of Object.entries(STORE_NATIVE_SETTINGS)) {
      const verb = ownerVerbIn(["brain", "settings", "set", key]);
      expect(verb !== null, key).toBe(operatorOnly === true);
    }
  });

  test("the operator sets one; an agent may not; a value that is no positive integer is refused", () => {
    env = makeStoreEnv("o2b-topic-settings-");
    switchDevice(env.storeRoot);
    const human = { vault: env.vault, authority: "human" as const, agent: "o" };
    const agent = { vault: env.vault, authority: "agent" as const, agent: "a" };
    for (const [key] of DEFAULTS) {
      expect(
        codeOf(() =>
          setBrainSetting(
            { configPath: defaultConfigPath(), ...agent, forgetDreamOwnerCheck: () => {} },
            key,
            4,
          ),
        ),
      ).toBe("operator_only_setting");
      expect(
        codeOf(() =>
          setBrainSetting(
            { configPath: defaultConfigPath(), ...human, forgetDreamOwnerCheck: () => {} },
            key,
            0,
          ),
        ),
      ).toBe("invalid_setting_value");
      expect(
        setBrainSetting(
          { configPath: defaultConfigPath(), ...human, forgetDreamOwnerCheck: () => {} },
          key,
          4,
        ),
      ).toMatchObject({
        key,
        value: 4,
        changed: true,
      });
      expect(
        getBrainSetting({ configPath: defaultConfigPath(), vault: env.vault }, key),
      ).toMatchObject({ set: true, value: 4 });
    }
    const fold = foldSettings(partitionRecords(env.storeRoot, "shared"));
    for (const [key] of DEFAULTS) expect(settingValue(fold, key)).toBe(4);
  });
});
