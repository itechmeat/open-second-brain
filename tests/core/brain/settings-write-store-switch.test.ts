import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A settings write is appended to the store its decision was read from
 * (second review of the project names, finding 3): the writer reads the
 * settings of the store the configuration names, decides, and appends; a
 * switch of the configuration to another writable store between the read
 * and the append refuses the write with a message that says so, and
 * nothing reaches either store. Generic for the settings writer: a brain
 * setting, a store-native setting and one of the owner's pulse settings,
 * through the writer and through the settings command, for `set` and
 * `unset`. The switch is made by the one module the read resolves the
 * store through: its first answer is the real one, and the configuration
 * names the other store from then on.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import {
  setBrainSetting,
  unsetBrainSetting,
} from "../../../src/core/brain/policy/settings-write.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";

const PROTECTION = "../../../src/core/store/read/protection-store.ts";
const OWNER = { vault: null, authority: "human", agent: "owner" } as const;

let a: TestStore;
let b: TestStore;
let real: Record<string, unknown> | null = null;

beforeEach(() => {
  b = makeTestStore("o2b-settings-switch-b-");
  a = makeTestStore("o2b-settings-switch-a-");
});
afterEach(() => {
  // The runner keeps a module mock past the file: the real module goes back in its place.
  if (real !== null) mock.module(PROTECTION, () => real);
  mock.restore();
  real = null;
  a.cleanup();
  b.cleanup();
});

/** The configuration names store `b` from the moment the settings read has resolved its store. */
async function switchAfterTheRead(): Promise<void> {
  const module: Record<string, unknown> = { ...(await import(PROTECTION)) };
  real = module;
  const resolve = module["protectionStore"] as (...args: unknown[]) => unknown;
  let first = true;
  mock.module(PROTECTION, () => ({
    ...module,
    protectionStore: (...args: unknown[]) => {
      const answer = resolve(...args);
      if (first) process.env[STORE_ROOT_ENV] = b.root;
      first = false;
      return answer;
    },
  }));
}

const settingsOf = (root: string) =>
  readStreamRecords(root, "shared", { stream: "settings" }).records.map((r) => ({
    kind: r.kind,
    key: r.body["key"],
  }));

const STORE_SWITCHED = /another brain store/;

describe("a switch of the configuration between the settings read and the append", () => {
  test.each([
    ["a brain setting", "notes.read_paths", ["Projects/"]],
    ["a store-native setting", "pulse.turn_reminder", false],
    ["an owner's pulse setting", "pulse.project_order", ["outside"]],
  ])("set of %s is refused, and neither store gets a record", async (_n, name, value) => {
    await switchAfterTheRead();
    expect(() =>
      setBrainSetting(
        { configPath: defaultConfigPath(), ...OWNER, forgetDreamOwnerCheck: () => {} },
        name,
        value,
      ),
    ).toThrow(STORE_SWITCHED);
    expect(settingsOf(a.root)).toEqual([]);
    expect(settingsOf(b.root)).toEqual([]);
  });

  test.each([
    ["a brain setting", "notes.read_paths", ["Projects/"]],
    ["an owner's pulse setting", "pulse.project_names", ["my-app My App"]],
  ])("unset of %s is refused, and the value stays in force", async (_n, name, value) => {
    setBrainSetting(
      { configPath: defaultConfigPath(), ...OWNER, forgetDreamOwnerCheck: () => {} },
      name,
      value,
    );
    const before = settingsOf(a.root);
    await switchAfterTheRead();
    expect(() =>
      unsetBrainSetting(
        { configPath: defaultConfigPath(), ...OWNER, forgetDreamOwnerCheck: () => {} },
        name,
      ),
    ).toThrow(STORE_SWITCHED);
    expect(settingsOf(a.root)).toEqual(before);
    expect(settingsOf(b.root)).toEqual([]);
  });

  test("the settings command's unset is refused with the message, and nothing is written", async () => {
    setBrainSetting(
      { configPath: defaultConfigPath(), ...OWNER, forgetDreamOwnerCheck: () => {} },
      "pulse.project_names",
      ["my-app My App"],
    );
    const before = settingsOf(a.root);
    await switchAfterTheRead();
    const run = await runCli(["brain", "settings", "unset", "pulse.project_names"]);
    expect(run.returncode).toBe(1);
    expect(run.stderr).toMatch(STORE_SWITCHED);
    expect(settingsOf(a.root)).toEqual(before);
    expect(settingsOf(b.root)).toEqual([]);
  });

  test("with no switch the write goes on as before", () => {
    setBrainSetting(
      { configPath: defaultConfigPath(), ...OWNER, forgetDreamOwnerCheck: () => {} },
      "pulse.project_order",
      ["outside"],
    );
    unsetBrainSetting(
      { configPath: defaultConfigPath(), ...OWNER, forgetDreamOwnerCheck: () => {} },
      "pulse.project_order",
    );
    expect(settingsOf(a.root).map((r) => r.kind)).toEqual(["setting-set", "setting-unset"]);
    expect(settingsOf(b.root)).toEqual([]);
  });
});
