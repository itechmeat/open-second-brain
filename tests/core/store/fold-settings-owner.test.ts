/**
 * The pulse board's two settings only the owner writes (change
 * pulse-project-names, design D4.1; spec `pulse-board` "Only the owner
 * writes the two pulse settings"): the settings fold rejects every record
 * of `pulse.project_names` and `pulse.project_order` whose authority is
 * not `human`, whatever its kind, and keeps the value in force; the one
 * list of those keys agrees with the operator-only marks of the settings
 * table; the fold and the settings table each load alone; the other
 * operator-only settings fold as before; and a machine still on 2.3.0
 * (a frozen copy of its settings fold) keeps a whole list of the new key
 * as a plain value and lists an entry record of it rejected.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { STORE_NATIVE_SETTINGS } from "../../../src/core/brain/policy/settings-names.ts";
import { PULSE_OWNER_SETTINGS, SETTING_ENTRY_KIND } from "../../../src/core/store/constants.ts";
import { foldSettings, settingValue } from "../../../src/core/store/fold-settings.ts";
import {
  foldSettings as foldSettings230,
  settingValue as settingValue230,
} from "./fixtures/settings-230/fold-settings.ts";
import { authored, rec } from "./fixtures/fold-records.ts";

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

describe("the other operator-only settings fold as before", () => {
  test("an agent's record of the permissions document and of the vault map applies", () => {
    const fold = foldSettings([
      set("permissions.document", "deny:\n  - Private/**\n", T, "agent"),
      set("vault_map.document", "notes: Notes\n", T + 1, "agent"),
    ]);
    expect(fold.rejected).toEqual([]);
    expect(fold.settings.get("permissions.document")?.value).toBe("deny:\n  - Private/**\n");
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
