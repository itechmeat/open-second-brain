/**
 * The settings loaders and the writers built on them take the machine
 * config path from host or entry code. A call that omits it refuses by
 * name with a `TypeError` before any read or write, instead of falling
 * back to the process's own config.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { afterEach, describe, expect, test } from "bun:test";

import { deriveFact } from "../../../src/core/claims/derived-fact.ts";
import { regenerateLessons } from "../../../src/core/rules/lessons.ts";
import { compiledDigestPath } from "../../../src/core/rules/compiled-digest-path.ts";
import { brainConfigExists, loadBrainConfigDetailed } from "../../../src/core/brain/policy/load.ts";
import { readBrainSettingsFromStore } from "../../../src/core/brain/policy/settings-source.ts";
import {
  listBrainSettings,
  setBrainSetting,
} from "../../../src/core/brain/policy/settings-write.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { existsSync } from "node:fs";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { brainTreeDigest, partitionRecords } from "./store-only/fixtures.ts";
import { unconfirmedWindowDays } from "../../helpers/policy-capabilities.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

/** The value an untyped caller leaves out, as the loaders receive it. */
const MISSING = undefined as unknown as string;

describe("a missing config path refuses by name", () => {
  test("the settings loaders throw before reading", () => {
    env = makeStoreEnv("o2b-cfg-refuse-load-");
    expect(() => loadBrainConfigDetailed(env!.vault, MISSING)).toThrow(TypeError);
    expect(() => loadBrainConfigDetailed(env!.vault, MISSING)).toThrow(
      "loadBrainConfigDetailed requires the config path from host or entry code",
    );
    expect(() => brainConfigExists(env!.vault, MISSING)).toThrow(TypeError);
    expect(() => readBrainSettingsFromStore({} as { configPath: string })).toThrow(TypeError);
  });

  test("the settings writer throws before it writes a byte or a record", () => {
    env = makeStoreEnv("o2b-cfg-refuse-write-");
    const tree = brainTreeDigest(env.vault);
    const records = partitionRecords(env.storeRoot, "shared").length;
    expect(() =>
      setBrainSetting(
        {
          configPath: MISSING,
          forgetDreamOwnerCheck: () => {},
          vault: env!.vault,
          authority: "human",
          agent: "tester",
        },
        "dream.candidate_threshold",
        7,
      ),
    ).toThrow(TypeError);
    expect(() => listBrainSettings({ vault: env!.vault, configPath: MISSING })).toThrow(TypeError);
    expect(brainTreeDigest(env.vault)).toBe(tree);
    expect(partitionRecords(env.storeRoot, "shared").length).toBe(records);
  });

  test("a derived fact throws before the preference write runs", () => {
    env = makeStoreEnv("o2b-cfg-refuse-derive-");
    let writes = 0;
    expect(() =>
      deriveFact(
        env!.vault,
        { slug: "s", topic: "t", principle: "p", premises: ["pref-a"], level: "deduced" },
        {
          policy: testRulePolicy,
          unconfirmedWindowDays: unconfirmedWindowDays(env!.vault, MISSING),
          now: new Date("2026-12-01T00:00:00Z"),
          platformDirsEnv: processDirsEnv(),
          host: {
            memoryPageExists: () => true,
            writePreference: () => {
              writes += 1;
              return { path: "" } as never;
            },
          },
        },
        MISSING,
      ),
    ).toThrow(TypeError);
    expect(writes).toBe(0);
  });

  test("the lessons digest is not written", () => {
    env = makeStoreEnv("o2b-cfg-refuse-lessons-");
    const path = compiledDigestPath(env.vault, "lessons");
    const before = existsSync(path);
    expect(() => regenerateLessons(env!.vault, MISSING, { policy: testRulePolicy })).toThrow(
      TypeError,
    );
    expect(existsSync(path)).toBe(before);
  });
});
