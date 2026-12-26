/**
 * The settings only the owner writes (spec `owner-verbs` "An agent's
 * record does not count for an owner's setting"; the pulse board's two:
 * spec `pulse-board` "Only the owner writes the two pulse settings"): the
 * settings fold rejects every record of one whose authority is not
 * `human`, whatever its kind and order, and keeps the value in force; the
 * two settings agents could set in released versions keep such a value;
 * the one list of the board's keys agrees with the operator-only marks of
 * the settings table; the fold and the settings table each load alone; and
 * a machine still on 2.3.0
 * (a frozen copy of its settings fold) keeps a whole list of the new key
 * as a plain value and lists an entry record of it rejected.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { join } from "node:path";

import { STORE_NATIVE_SETTINGS } from "../../../src/core/brain/policy/settings-names.ts";
import {
  AGENT_VALUES_KEPT,
  countsOwnersRecordsOnly,
  OPERATOR_ONLY_SETTINGS,
  PULSE_OWNER_SETTINGS,
  SETTING_ENTRY_KIND,
} from "../../../src/core/store/constants.ts";
import { foldSettings, settingValue } from "../../../src/core/store/fold-settings.ts";
import {
  foldSettings as foldSettings230,
  settingValue as settingValue230,
} from "./fixtures/settings-230/fold-settings.ts";
import { authored, rec, seededRandom, shuffled } from "./fixtures/fold-records.ts";

const T = Date.UTC(2026, 11, 1, 12, 0, 0);
const NAMES = "pulse.project_names";
const ORDER = "pulse.project_order";

const set = (key: string, value: unknown, physical: number, authority: "human" | "agent") =>
  rec({ physical, kind: "setting-set", body: authored(authority, { key, value }) });
const seed = (key: string, value: unknown, physical: number) =>
  rec({ physical, kind: "setting-set", body: authored("agent", { key, value, seeded: true }) });
const unset = (key: string, physical: number, authority: "human" | "agent") =>
  rec({ physical, kind: "setting-unset", body: authored(authority, { key }) });
const entry = (
  key: string,
  text: string,
  present: boolean,
  physical: number,
  authority: "human" | "agent",
) =>
  rec({
    physical,
    kind: SETTING_ENTRY_KIND,
    body: authored(authority, { key, entry: text, present }),
  });

describe("a record of the two pulse settings of another authority than the owner's", () => {
  const cases: ReadonlyArray<{
    readonly key: string;
    readonly owner: unknown;
    readonly records: ReadonlyArray<ReturnType<typeof rec>>;
  }> = [
    {
      key: NAMES,
      owner: ["my-app My App"],
      records: [
        set(NAMES, ["my-app Shop"], T + 1, "agent"),
        seed(NAMES, ["my-app Shop"], T + 2),
        unset(NAMES, T + 3, "agent"),
        entry(NAMES, "my-app Shop", true, T + 4, "agent"),
        entry(NAMES, "my-app", false, T + 5, "agent"),
      ],
    },
    {
      key: ORDER,
      owner: ["01JAAAAAAAAAAAAAAAAAAAAAAA"],
      records: [
        set(ORDER, ["outside"], T + 1, "agent"),
        seed(ORDER, ["outside"], T + 2),
        unset(ORDER, T + 3, "agent"),
        entry(ORDER, "outside", true, T + 4, "agent"),
      ],
    },
  ];
  for (const { key, owner, records } of cases) {
    test(`${key}: a set, a seed, an unset and an entry are each listed rejected`, () => {
      const fold = foldSettings([set(key, owner, T, "human"), ...records]);
      expect(fold.rejected.map((r) => r.id).toSorted()).toEqual(
        records.map((r) => r.id).toSorted(),
      );
      expect(settingValue(fold, key)).toEqual(owner);
    });
  }

  test("the owner's own records of both keys apply", () => {
    const fold = foldSettings([
      set(NAMES, ["my-app My App"], T, "human"),
      entry(NAMES, "site Site", true, T + 1, "human"),
      set(ORDER, ["outside"], T + 2, "human"),
    ]);
    expect(fold.rejected).toEqual([]);
    expect(settingValue(fold, NAMES)).toEqual(["my-app My App", "site Site"]);
    expect(settingValue(fold, ORDER)).toEqual(["outside"]);
  });
});

describe("one list of the owner's pulse settings", () => {
  test("PULSE_OWNER_SETTINGS is the operator-only pulse keys of the settings table", () => {
    const operatorOnlyPulse = Object.entries(STORE_NATIVE_SETTINGS)
      .filter(([key, setting]) => key.startsWith("pulse.") && setting.operatorOnly === true)
      .map(([key]) => key)
      .toSorted();
    expect([...PULSE_OWNER_SETTINGS].toSorted()).toEqual(operatorOnlyPulse);
    expect([...PULSE_OWNER_SETTINGS].toSorted()).toEqual([NAMES, ORDER]);
  });

  for (const file of ["store/fold-settings.ts", "brain/policy/settings-names.ts"]) {
    test(`a fresh process that imports ${file} alone loads it`, () => {
      const path = join(import.meta.dir, "..", "..", "..", "src", "core", file);
      const child = Bun.spawnSync(
        [process.execPath, "-e", `await import(${JSON.stringify(path)}); console.log("loaded");`],
        { env: { ...process.env }, stdout: "pipe", stderr: "pipe" },
      );
      expect({ code: child.exitCode, stderr: child.stderr.toString() }).toEqual({
        code: 0,
        stderr: "",
      });
      expect(child.stdout.toString()).toContain("loaded");
    });
  }
});

/** Every setting only the operator sets, as the store names it: with and without the prefix of the brain configuration. */
const OPERATOR_KEYS: ReadonlyArray<string> = [
  ...OPERATOR_ONLY_SETTINGS,
  ...[...OPERATOR_ONLY_SETTINGS].map((name) => `brain.${name}`),
  "brain.integrity.a_field_of_a_later_release",
  // A whole block sets each field it names.
  ...new Set([...OPERATOR_ONLY_SETTINGS].map((name) => `brain.${name.split(".", 1)[0]!}`)),
];

describe("a setting only the operator sets counts the owner's records alone", () => {
  test("two settings keep an agent's record, and no other", () => {
    expect([...AGENT_VALUES_KEPT].toSorted()).toEqual([
      "dream.apply_drafts",
      "guardrails.ambient_writeback",
    ]);
    for (const name of AGENT_VALUES_KEPT) expect(OPERATOR_ONLY_SETTINGS.has(name)).toBe(true);
    expect(OPERATOR_KEYS.filter((key) => !countsOwnersRecordsOnly(key)).toSorted()).toEqual(
      [...AGENT_VALUES_KEPT].flatMap((name) => [`brain.${name}`, name]).toSorted(),
    );
    for (const key of [
      "brain.discipline_report",
      "dream.auto",
      "brain.guardrails.derived_fact_synthesis",
      "board.capture",
    ]) {
      expect(countsOwnersRecordsOnly(key)).toBe(false);
    }
  });

  test("an agent's record alone leaves the default of vault.ignore_paths in force", () => {
    const key = "brain.vault.ignore_paths";
    const alone = foldSettings([set(key, [], T, "agent")]);
    expect(alone.settings.has(key)).toBe(false);
    expect(alone.rejected).toHaveLength(1);
    const both = foldSettings([set(key, ["Private"], T, "human"), set(key, [], T + 1, "agent")]);
    expect(settingValue(both, key)).toEqual(["Private"]);
  });

  test("a value an agent set with a released version holds until the owner sets one", () => {
    const review = set("dream.apply_drafts", "review", T, "agent");
    const ambient = set("brain.guardrails.ambient_writeback", true, T, "agent");
    const fold = foldSettings([review, ambient]);
    expect(fold.rejected).toEqual([]);
    expect(settingValue(fold, "dream.apply_drafts")).toBe("review");
    expect(settingValue(fold, "brain.guardrails.ambient_writeback")).toBe(true);
    const owned = foldSettings([review, set("dream.apply_drafts", "auto", T - 1, "human")]);
    expect(settingValue(owned, "dream.apply_drafts")).toBe("auto");
  });

  test("in every order, the fold with an agent's records equals the fold without them", async () => {
    const guarded = OPERATOR_KEYS.filter((key) => countsOwnersRecordsOnly(key));
    // The values of the settings the fold checks itself; every other takes any value.
    const values: Readonly<Record<string, ReadonlyArray<unknown>>> = {
      [ORDER]: [["outside"], ["my-app", "outside"]],
      [NAMES]: [["my-app My App"], ["my-app Shop"]],
      "repairs.off": ["all", "leaked-test-samples"],
    };
    const record = fc.record({
      key: fc.constantFrom(...guarded),
      act: fc.constantFrom("set", "seed", "unset", "entry"),
      owner: fc.boolean(),
      at: fc.integer({ min: 0, max: 6 }),
      which: fc.integer({ min: 0, max: 1 }),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(record, { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        async (parts, seedOfOrder) => {
          const rng = seededRandom(seedOfOrder);
          const records = parts.map(({ key, act, owner, at, which }) => {
            const authority = owner ? "human" : "agent";
            const value = (values[key] ?? [7, 9])[which];
            const text = `${key.startsWith("pulse.") ? "site" : "entry"} ${which}`;
            const body =
              act === "entry"
                ? { key, entry: text, present: which === 0 }
                : act === "unset"
                  ? { key }
                  : { key, value, ...(act === "seed" ? { seeded: true } : {}) };
            const kind =
              act === "entry"
                ? SETTING_ENTRY_KIND
                : act === "unset"
                  ? "setting-unset"
                  : "setting-set";
            return rec({ physical: T + at, kind, body: authored(authority, body), rng });
          });
          const owned = records.filter((r) => r.body["authority"] === "human");
          const without = foldSettings(owned);
          const mixed = foldSettings(shuffled(rng, records));
          expect(mixed.settings).toEqual(without.settings);
          expect(mixed.lists).toEqual(without.lists);
          const rejected = new Set(mixed.rejected.map((r) => r.id));
          for (const r of records) {
            if (r.body["authority"] === "agent") expect(rejected.has(r.id)).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("a machine still on 2.3.0", () => {
  test("keeps a whole list of pulse.project_names as a plain value and rejects an entry record", () => {
    const whole = set(NAMES, ["my-app My App"], T, "human");
    const added = entry(NAMES, "site Site", true, T + 1, "human");
    const fold = foldSettings230([whole, added]);
    expect(fold.rejected.map((r) => r.id)).toEqual([added.id]);
    expect(settingValue230(fold, NAMES)).toEqual(["my-app My App"]);
  });
});

describe("the settings that steer the content repairs and the strikes are the owner's too", () => {
  test.each([
    ["repairs.off", "all", "leaked-test-samples", "none"],
    ["rules.strike_limit", 100, 5, 3],
  ])(
    "an agent's record of %s is ignored, the owner's holds",
    (key, agentValue, ownerValue, fallback) => {
      const agentOnly = foldSettings([set(key, agentValue, T + 1, "agent")]);
      expect(settingValue(agentOnly, key)).toEqual(fallback);
      expect(agentOnly.rejected).toHaveLength(1);
      const both = foldSettings([
        set(key, ownerValue, T + 1, "human"),
        set(key, agentValue, T + 2, "agent"),
        unset(key, T + 3, "agent"),
      ]);
      expect(settingValue(both, key)).toEqual(ownerValue);
    },
  );
});
