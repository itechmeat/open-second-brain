/**
 * Vault resolution for the hooks (design D14 item 1, task 2.10): `null`
 * when no vault is configured or the machine config cannot be read, and
 * the hook target: the vault, the brain store with no vault, or nothing.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  resolveHookModelVault,
  resolveHookTarget,
  resolveHookVault,
} from "../../hooks/lib/hook-vault.ts";
import { discoverConfig } from "../../src/core/config.ts";
import { noVaultRoot } from "../../src/core/runtime/platform-dirs.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

describe("hook vault resolution", () => {
  test("the configured vault", () => {
    env = makeStoreEnv("o2b-hook-vault-set-");
    expect(resolveHookVault()).toBe(env.vault);
  });

  test("no vault: null", () => {
    env = makeStoreEnv("o2b-hook-vault-none-", { legacyTree: false, configureVault: false });
    expect(resolveHookVault()).toBeNull();
  });

  test("an unreadable machine config resolves to no vault instead of throwing", () => {
    env = makeStoreEnv("o2b-hook-vault-bad-", { legacyTree: false, configureVault: false });
    const dirAsConfig = join(env.parent, "config-dir");
    mkdirSync(dirAsConfig);
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = dirAsConfig;
    expect(resolveHookVault()).toBeNull();
  });
});

describe("hook target", () => {
  test("a configured vault: the vault part of the hook runs", () => {
    env = makeStoreEnv("o2b-hook-target-vault-");
    // The target carries the config it was resolved from: the dream day
    // check reads it, so the config is read once.
    expect(resolveHookTarget()).toEqual({
      vault: env.vault,
      hasVault: true,
      config: discoverConfig(),
    });
  });

  test("no vault but a brain store: the store-side part runs on the no-vault stand-in", () => {
    env = makeStoreEnv("o2b-hook-target-store-", { legacyTree: false, configureVault: false });
    expect(resolveHookTarget()).toEqual({
      vault: noVaultRoot(),
      hasVault: false,
      config: discoverConfig(),
    });
  });

  test("neither a vault nor a store: null, the hook returns quietly", () => {
    env = makeStoreEnv("o2b-hook-target-none-", {
      legacyTree: false,
      configureVault: false,
      partitions: [],
    });
    expect(resolveHookTarget()).toBeNull();
  });
});

describe("the vault a hook's model egress answers to", () => {
  test("a configured vault that is there: it, examinable", () => {
    env = makeStoreEnv("o2b-hook-model-vault-set-");
    expect(resolveHookModelVault()).toEqual({ vault: env.vault, examinable: true });
  });

  test("no vault configured: none, and nothing stands in the way", () => {
    env = makeStoreEnv("o2b-hook-model-vault-none-", { legacyTree: false, configureVault: false });
    expect(resolveHookModelVault()).toEqual({ vault: null, examinable: true });
  });

  test("a configured vault whose folder is gone is not a vaultless machine: its opt-out cannot be read", () => {
    env = makeStoreEnv("o2b-hook-model-vault-gone-");
    rmSync(env.vault, { recursive: true, force: true });
    expect(resolveHookModelVault()).toEqual({ vault: null, examinable: false });
  });

  test("an unreadable machine config may name a vault: nothing may leave for it", () => {
    env = makeStoreEnv("o2b-hook-model-vault-bad-", { legacyTree: false, configureVault: false });
    const dirAsConfig = join(env.parent, "config-dir");
    mkdirSync(dirAsConfig);
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = dirAsConfig;
    expect(resolveHookModelVault()).toEqual({ vault: null, examinable: false });
  });
});
