/**
 * What happens while a capture waits for a lock. The month file is waited
 * for briefly, long enough for the brain to be frozen or for a migration to
 * start or to end, so none of these may be missed; and a lock of the capture
 * itself that stays held costs the caller a second, not the full wait of a
 * store lock.
 *
 * The events run at the moment the lock file of the month file is asked
 * for, after the capture's first look at the brain.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { disk, real, resetDisk } from "./fs-mock.ts";

const { extractPreCompactRecords } =
  await import("../../../../src/core/delivery/pre-compact-extract.ts");
const { continuityLogPath, listContinuityRecords } =
  await import("../../../../src/core/audit/continuity/store.ts");
const { openPolicy } = await import("../../../../src/core/brain/policy/index.ts");
const { acquireLockSync } = await import("../../../../src/core/brain/sync-lockfile.ts");
const { resetVaultIdentityPins } = await import("../../../../src/core/brain/vault-identity.ts");
const { defaultConfigPath } = await import("../../../../src/core/config.ts");
const { holdMigrationGate, releaseMigrationGate } =
  await import("../../../../src/core/migration-gate.ts");
const { forgetMachineStateCache } = await import("../../../../src/core/state/machine-state.ts");
const { resetFreezeMarkerCache } = await import("../../../../src/core/store/freeze-gate.ts");
const { withLocalLock } = await import("../../../../src/core/store/local-lock.ts");
const { storesStateDir } = await import("../../../../src/core/store/store-paths.ts");
const { makeStoreEnv } = await import("../../store/fixtures/store-env.ts");
const { ledgerRows, switchDevice } = await import("../store-only/fixtures.ts");

const RUN = "migrate-test";
let env: ReturnType<typeof makeStoreEnv>;
let monthFile: string;

beforeEach(() => {
  env = makeStoreEnv("o2b-capture-wait-", { dualWrite: true });
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  monthFile = continuityLogPath(env.vault, "2026-05");
});
afterEach(() => {
  resetDisk();
  releaseMigrationGate(env.vault, RUN);
  env.cleanup();
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

const capture = (extra: { dryRun?: boolean } = {}) =>
  extractPreCompactRecords(env.vault, {
    createdAt: "2026-05-20T17:00:00.000Z",
    sessionId: "session-a",
    turnStart: "1",
    turnEnd: "2",
    text: "User: one\nUser: two",
    ...extra,
  });

/** Run `event` when the lock of the month file is asked for the `nth` time. */
function whenLockIsAsked(nth: number, event: () => void): () => number {
  let asked = 0;
  disk.beforeOpen = (path) => {
    if (path !== `${monthFile}.lock`) return;
    asked += 1;
    if (asked === nth) event();
  };
  return () => asked;
}

describe("while a capture waits for the month file", () => {
  test("a writer that lets go costs it no record", () => {
    const held = acquireLockSync(monthFile);
    const asked = whenLockIsAsked(2, () => held.release());
    const result = capture();
    expect(asked()).toBeGreaterThanOrEqual(2);
    expect(result.errors).toEqual([]);
    expect(listContinuityRecords(env.vault)).toHaveLength(2);
  });

  test("a freeze is not passed", async () => {
    const { freezeVault } = await openPolicy({
      vault: env.vault,
      configPath: defaultConfigPath(),
      deviceProvider: () => "dev-a",
    }).freeze();
    const asked = whenLockIsAsked(1, () => freezeVault({ agent: "@operator", reason: "hold" }));
    const result = capture();
    expect(asked()).toBe(1);
    expect(result.records).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.every((error) => error.includes("frozen"))).toBe(true);
    expect(real.existsSync(monthFile)).toBe(false);
    expect(ledgerRows(env.storeRoot, "shared", "continuity")).toEqual([]);
  });

  test("a migration that starts is not passed", () => {
    const asked = whenLockIsAsked(1, () => holdMigrationGate(env.vault, RUN));
    const result = capture();
    expect(asked()).toBe(1);
    expect(result.records).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.every((error) => error.includes("migration"))).toBe(true);
    expect(real.existsSync(monthFile)).toBe(false);
  });

  test.each([
    ["with its gate lifted", false],
    ["with its gate left behind", true],
  ] as const)("a migration that ended, %s, gets the records in the store", (_name, gate) => {
    const asked = whenLockIsAsked(1, () => {
      if (gate) holdMigrationGate(env.vault, RUN);
      switchDevice(env.storeRoot);
    });
    const result = capture();
    expect(asked()).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.records).toHaveLength(2);
    expect(real.existsSync(monthFile)).toBe(false);
    // Once, and not a second time as the copy of a write to the old tree.
    expect(ledgerRows(env.storeRoot, "shared", "continuity")).toHaveLength(2);
  });
});

describe("the lock of the capture itself", () => {
  const WAIT_ENV = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";
  const waited = process.env[WAIT_ENV];
  afterEach(() => {
    if (waited === undefined) delete process.env[WAIT_ENV];
    else process.env[WAIT_ENV] = waited;
  });
  const lock = (): string => join(storesStateDir(), "pre-compact-extract");

  test("is waited for a second at most, however long a store lock may be", () => {
    process.env[WAIT_ENV] = "30000";
    const started = performance.now();
    const result = withLocalLock(lock(), () => capture());
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(result.errors).toEqual([]);
    expect(listContinuityRecords(env.vault)).toHaveLength(2);
  }, 60_000);

  test("is taken by a capture and not by a preview", () => {
    const takes = (dryRun: boolean): boolean => {
      disk.folders = [];
      expect(capture({ dryRun }).errors).toEqual([]);
      return disk.folders.some((path) => path.startsWith(`${lock()}.lock`));
    };
    expect(takes(true)).toBe(false);
    expect(takes(false)).toBe(true);
  });
});
