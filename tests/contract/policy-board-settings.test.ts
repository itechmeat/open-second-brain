/**
 * The group `boardSettings` of the policy handle: settings writes bound to
 * the store the caller read. Each case writes through the group only and
 * reads the records of the stores back.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import {
  SETTING_PULSE_PROJECT_NAMES,
  SETTING_PULSE_PROJECT_ORDER,
  STORE_ROOT_ENV,
} from "../../src/core/store/constants.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";

const envs: StoreEnv[] = [];
afterEach(() => {
  for (const e of envs.splice(0).toReversed()) e.cleanup();
});

function brain(prefix: string): { readonly env: StoreEnv; readonly store: StoreHandle } {
  const env = makeStoreEnv(prefix);
  envs.push(env);
  switchDevice(env.storeRoot);
  return { env, store: openStore({ root: env.storeRoot, device: "dev-a" }) };
}

const pulseSettings = (root: string, partition: "shared" | "private" = "shared") =>
  readStreamRecords(root, partition, { stream: "settings" }).records.filter((r) =>
    String(r.body["key"]).startsWith("pulse."),
  );

const context = (
  { env, store }: ReturnType<typeof brain>,
  authority: "human" | "agent" = "human",
) => ({
  vault: env.vault,
  configPath: env.configPath,
  store,
  authority,
  agent: "@operator",
  forgetDreamOwnerCheck: () => {},
});

const named = (name: string) => [
  { name: SETTING_PULSE_PROJECT_NAMES, entry: `my-app ${name}`, present: true },
];

const codeOf = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (err) {
    return String((err as { readonly code?: unknown }).code ?? err);
  }
};

describe("the settings writes bound to a store", () => {
  test("a write goes to the store it is given when the configuration names another one", async () => {
    const a = brain("o2b-board-settings-a-");
    const b = brain("o2b-board-settings-b-");
    // The second fixture took the process store root: the configuration names b.
    expect(process.env[STORE_ROOT_ENV]).toBe(b.env.storeRoot);
    const policy = openPolicy({ vault: a.env.vault, configPath: a.env.configPath });
    try {
      const group = await policy.boardSettings();
      expect(group.writeStoreSettingEntries(context(a), named("My App"))).toHaveLength(1);
      group.setBrainSetting(context(a), SETTING_PULSE_PROJECT_ORDER, ["outside"]);
      group.unsetBrainSetting(context(a), SETTING_PULSE_PROJECT_ORDER);
      expect(pulseSettings(a.env.storeRoot)).toHaveLength(3);
      expect(pulseSettings(b.env.storeRoot)).toEqual([]);
      expect(group.BrainSettingError).toBe((await policy.settings()).BrainSettingError);
    } finally {
      policy.close();
    }
  });

  test("a setting of a machine still on its vault file goes to the store it is given", async () => {
    // Not switched to the store: `brain` would switch the device.
    const env = makeStoreEnv("o2b-board-settings-file-", { dualWrite: false });
    envs.push(env);
    const a = { env, store: openStore({ root: env.storeRoot, device: "dev-a" }) };
    const file = join(a.env.vault, "Brain", "_brain.yaml");
    const before = readFileSync(file, "utf8");
    const policy = openPolicy({ vault: a.env.vault, configPath: a.env.configPath });
    try {
      const group = await policy.boardSettings();
      expect(group.setBrainSetting(context(a), "primary_agent", "agent-one").mode).toBe("store");
      expect(readFileSync(file, "utf8")).toBe(before);
      expect(
        readStreamRecords(a.env.storeRoot, "shared", { stream: "settings" }).records.map(
          (r) => r.body["value"],
        ),
      ).toContain("agent-one");
    } finally {
      policy.close();
    }
  });

  test("an agent is refused an operator-only entry and nothing is written", async () => {
    const a = brain("o2b-board-settings-agent-");
    const policy = openPolicy({ vault: a.env.vault, configPath: a.env.configPath });
    try {
      const group = await policy.boardSettings();
      expect(
        codeOf(() => group.writeStoreSettingEntries(context(a, "agent"), named("My App"))),
      ).toBe("operator_only_setting");
      expect(pulseSettings(a.env.storeRoot)).toEqual([]);
    } finally {
      policy.close();
    }
  });

  test("a private value is refused, told apart beforehand, and reaches no partition", async () => {
    const a = brain("o2b-board-settings-private-");
    const policy = openPolicy({ vault: a.env.vault, configPath: a.env.configPath });
    try {
      const group = await policy.boardSettings();
      const secret = named("<private>x</private>");
      expect(group.storeSettingEntriesPrivate(context(a), secret)).toBe(true);
      expect(group.storeSettingEntriesPrivate(context(a), named("My App"))).toBe(false);
      expect(codeOf(() => group.writeStoreSettingEntries(context(a), secret))).toBe(
        "private_setting_value",
      );
      for (const partition of ["shared", "private"] as const)
        expect(pulseSettings(a.env.storeRoot, partition)).toEqual([]);
    } finally {
      policy.close();
    }
  });

  test("a call without a store and a call after close are refused", async () => {
    const a = brain("o2b-board-settings-close-");
    const policy = openPolicy({ vault: a.env.vault, configPath: a.env.configPath });
    const group = await policy.boardSettings();
    const { store: _store, ...bare } = context(a);
    const calls: Record<string, () => unknown> = {
      writeStoreSettingEntries: () =>
        group.writeStoreSettingEntries(bare as never, named("My App")),
      storeSettingEntriesPrivate: () =>
        group.storeSettingEntriesPrivate(bare as never, named("My App")),
      setBrainSetting: () =>
        group.setBrainSetting(bare as never, SETTING_PULSE_PROJECT_ORDER, ["outside"]),
      unsetBrainSetting: () => group.unsetBrainSetting(bare as never, SETTING_PULSE_PROJECT_ORDER),
    };
    // Every operation of the group but its error class.
    expect(Object.keys(calls).toSorted()).toEqual(
      Object.keys(group)
        .filter((name) => name !== "BrainSettingError")
        .toSorted(),
    );
    for (const [name, run] of Object.entries(calls))
      expect(run, name).toThrow(`${name} requires the store`);
    policy.close();
    expect(() => group.writeStoreSettingEntries(context(a), named("My App"))).toThrow(/closed/);
    expect(pulseSettings(a.env.storeRoot)).toEqual([]);
  });
});
