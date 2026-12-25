/**
 * A process that runs while another store takes the place of the one it
 * read follows the new store's state (its freeze, its secrets), at the
 * price of one look at the identity file.
 */
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { readFreezeMarker, resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { configuredStoreId, migrationLocalRoot } from "../../../src/core/state/layout.ts";
import {
  forgetMachineStateCache,
  machineStateRoot,
  rememberedStateLocation,
} from "../../../src/core/state/machine-state.ts";
import { openPortability } from "../../../src/core/brain/portability/index.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { recordSwitchMarker } from "../../../src/core/store/store-only.ts";
import { vaultStoreRoot } from "../../../src/core/store/store-paths.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

const { createProfile, switchProfile } = await openPortability().profiles();

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-store-replaced-");
  recordSwitchMarker(env.storeRoot, "dev-a");
  // Past the window in which a file is too young for its stamp to count.
  setSystemTime(new Date(Date.now() + 60_000));
});
afterEach(() => {
  setSystemTime();
  env.cleanup();
  forgetMachineStateCache();
  resetFreezeMarkerCache();
});

function freeze(root: string): void {
  const path = join(root, "Brain", ".state", "frozen.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ schema: 1, frozen_at: "2026-12-01T00:00:00Z" }));
}

/** Put a new store at the root of the present one; returns its id, read by nothing yet. */
function replaceStore(): string {
  renameSync(env.storeRoot, `${env.storeRoot}-old`);
  initStore({ root: env.storeRoot });
  const { store_id: id } = JSON.parse(
    fs.readFileSync(join(env.storeRoot, "shared", "store.json"), "utf8"),
  ) as { store_id: string };
  return id;
}

test("a store put in the place of another brings its own freeze and state folder", () => {
  const before = configuredStoreId()!;
  expect(rememberedStateLocation(env.vault).root).toBe(migrationLocalRoot(before));
  freeze(migrationLocalRoot(before));
  expect(readFreezeMarker(env.vault)).not.toBeNull();

  const after = replaceStore();
  expect(after).not.toBe(before);
  // The freeze of the store that left no longer stops this one.
  expect(readFreezeMarker(env.vault)).toBeNull();
  expect(rememberedStateLocation(env.vault).root).toBe(migrationLocalRoot(after));
  expect(configuredStoreId()).toBe(after);
  freeze(migrationLocalRoot(after));
  expect(readFreezeMarker(env.vault)).not.toBeNull();
});

test("an identity file that is gone or cut keeps the known store until another can be read", () => {
  const known = configuredStoreId()!;
  freeze(migrationLocalRoot(known));
  const files = ["shared", "private"].map((p) => join(env.storeRoot, p, "store.json"));
  for (const file of files) writeFileSync(file, '{"store_');
  expect(configuredStoreId()).toBe(known);
  expect(readFreezeMarker(env.vault)).not.toBeNull();
  for (const file of files) rmSync(file);
  expect(configuredStoreId()).toBe(known);
  expect(readFreezeMarker(env.vault)).not.toBeNull();
  const after = replaceStore();
  expect(configuredStoreId()).toBe(after);
});

test("a freeze kept while no store was there is found once the new store is", () => {
  const all = migrationLocalRoot(null);
  freeze(all);
  // The first store takes the folder of all stores over.
  expect(readFreezeMarker(env.vault)).not.toBeNull();
  expect(existsSync(join(all, "Brain"))).toBe(false);
  freeze(all);
  replaceStore();
  expect(readFreezeMarker(env.vault)).not.toBeNull();
});

test("the store of another active profile brings its own freeze", () => {
  // No setting names the store, so it is the one in the vault of the active profile.
  delete process.env[STORE_ROOT_ENV];
  const vaults = ["one", "two"].map((name) => join(env.parent, name));
  for (const vault of vaults) {
    mkdirSync(vault);
    initStore({ root: vaultStoreRoot(vault) });
    createProfile(env.configPath, basename(vault), vault, processDirsEnv());
  }
  // A folder with no `Brain/`: its state lies with the configured store.
  const vault = join(env.parent, "bare");
  mkdirSync(vault);
  switchProfile(env.configPath, "one");
  const first = configuredStoreId();
  expect(readFreezeMarker(vault)).toBeNull();
  switchProfile(env.configPath, "two");
  expect(configuredStoreId()).not.toBe(first);
  freeze(machineStateRoot(vault));
  expect(readFreezeMarker(vault)).not.toBeNull();
});

// Windows removes no folder a process works in.
test.skipIf(IS_WINDOWS)("the freeze of a vault is read from a working folder that is gone", () => {
  freeze(env.vault);
  const back = process.cwd();
  const gone = join(env.parent, "gone");
  mkdirSync(gone);
  process.chdir(gone);
  try {
    rmSync(gone, { recursive: true });
    expect(() => process.cwd()).toThrow();
    expect(readFreezeMarker(env.vault)).not.toBeNull();
  } finally {
    process.chdir(back);
  }
});

test("a freeze whose move failed is found once the move can be made", () => {
  const all = migrationLocalRoot(null);
  freeze(all);
  const spy = spyOn(fs, "copyFileSync").mockImplementation(() => {
    throw new Error("ENOSPC: no space left on device");
  });
  try {
    rememberedStateLocation(env.vault);
  } finally {
    spy.mockRestore();
  }
  expect(existsSync(join(all, "Brain"))).toBe(true);
  expect(readFreezeMarker(env.vault)).not.toBeNull();
});

/** How many of `calls` were made on an identity file. */
const identity = (calls: ReadonlyArray<ReadonlyArray<unknown>>): number =>
  calls.filter(([path]) => String(path).endsWith("store.json")).length;

test("the check of a known store is one stat and no reading", () => {
  rememberedStateLocation(env.vault);
  const stat = spyOn(fs, "statSync");
  const read = spyOn(fs, "readFileSync");
  try {
    rememberedStateLocation(env.vault);
    expect(identity(stat.mock.calls)).toBe(1);
    configuredStoreId();
    expect(identity(stat.mock.calls)).toBe(2);
    expect(identity(read.mock.calls)).toBe(0);
  } finally {
    stat.mockRestore();
    read.mockRestore();
  }
});
