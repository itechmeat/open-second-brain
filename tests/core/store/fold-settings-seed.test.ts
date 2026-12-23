/**
 * Seeded settings in the shared settings fold (change pulse-repair,
 * design D9; `src/core/store/FORMAT.md`, `pulse.language`, a key now retired): a
 * `setting-set` that carries `seeded: true` is a seed. Among seeds the
 * first in record order holds, whatever the arrival order; a later seed
 * never replaces an earlier seed or an explicit value; an explicit set
 * always wins over a seed, whatever their order; after an explicit unset
 * the first seed later than it in record order holds again.
 */
import { describe, expect, test } from "bun:test";

import { SETTING_SET_KIND, SETTING_UNSET_KIND } from "../../../src/core/store/constants.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import {
  foldSettings,
  settingSeeded,
  settingValue,
} from "../../../src/core/store/fold-settings.ts";
import { rec, seededRandom, shuffled } from "./fixtures/fold-records.ts";

// The one key releases through 2.6.2 seeded (the pulse board's language,
// retired by change pulse-writing-language); the store's seed rule holds
// for any key, so a store such a release wrote folds the same way.
const KEY = "pulse.language";
const T0 = Date.UTC(2026, 10, 2, 9, 0, 0);

/** An agent's seed of `value`, at minute `minute` on `device`. */
const seed = (value: string, minute: number, device = "dev-a"): StoreRecord =>
  rec({
    kind: SETTING_SET_KIND,
    physical: T0 + minute * 60_000,
    device,
    body: { authority: "agent", key: KEY, value, seeded: true },
  });

/** An explicit set, as the settings command writes it. */
const set = (
  value: string,
  minute: number,
  authority: "human" | "agent" = "human",
  device = "dev-a",
): StoreRecord =>
  rec({
    kind: SETTING_SET_KIND,
    physical: T0 + minute * 60_000,
    device,
    body: { authority, key: KEY, value },
  });

/** An explicit unset, as `o2b brain settings unset` writes it. */
const unset = (minute: number, device = "dev-a"): StoreRecord =>
  rec({
    kind: SETTING_UNSET_KIND,
    physical: T0 + minute * 60_000,
    device,
    body: { authority: "human", key: KEY },
  });

/** The value and the seed mark of `records`, folded in every one of a few arrival orders. */
function resolved(records: ReadonlyArray<StoreRecord>): { value: unknown; seeded: boolean } {
  const rng = seededRandom(11);
  const seen = new Set<string>();
  let first: { value: unknown; seeded: boolean } | null = null;
  for (let i = 0; i < 6; i++) {
    const fold = foldSettings(i === 0 ? records : shuffled(rng, records));
    const now = { value: settingValue(fold, KEY), seeded: settingSeeded(fold, KEY) };
    seen.add(JSON.stringify(now));
    first ??= now;
  }
  expect([...seen]).toHaveLength(1);
  return first!;
}

describe("seeds of a setting", () => {
  test("two machines seed at once: the first seed in record order holds, in every arrival order", () => {
    expect(resolved([seed("ja", 1, "dev-a"), seed("en", 2, "dev-b")])).toEqual({
      value: "ja",
      seeded: true,
    });
    expect(resolved([seed("en", 2, "dev-b"), seed("ja", 1, "dev-a"), seed("fr", 3)])).toEqual({
      value: "ja",
      seeded: true,
    });
  });

  test("an explicit set wins over every seed, before or after it, of either authority", () => {
    expect(resolved([seed("ja", 1), set("de", 2)])).toEqual({ value: "de", seeded: false });
    expect(resolved([set("de", 1), seed("ja", 2)])).toEqual({ value: "de", seeded: false });
    expect(resolved([set("de", 1, "agent"), seed("ja", 2)])).toEqual({
      value: "de",
      seeded: false,
    });
  });

  test("after an explicit unset the first later seed holds; an earlier seed does not come back", () => {
    expect(resolved([seed("ja", 1), unset(2)])).toEqual({ value: null, seeded: false });
    expect(resolved([seed("ja", 1), unset(2), seed("en", 3), seed("fr", 4, "dev-b")])).toEqual({
      value: "en",
      seeded: true,
    });
    expect(resolved([set("de", 1), unset(2), seed("en", 3)])).toEqual({
      value: "en",
      seeded: true,
    });
  });

  test("an explicit set after the unset wins over the seeds after it", () => {
    expect(resolved([unset(1), seed("en", 2), set("de", 3), seed("fr", 4)])).toEqual({
      value: "de",
      seeded: false,
    });
  });
});
