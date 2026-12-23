/**
 * A maintenance lane holds its lease across its tasks and releases it in a
 * `finally`. A store migration may take the gate of the vault while the
 * lane runs; the release is then a write the gate refuses. It must not
 * throw from the cleanup (which would replace the lane's result): the
 * lease row stays, and it expires at its time to live like an abandoned one.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  acquireLease,
  currentLease,
  releaseLease,
} from "../../../../src/core/upkeep/maintenance/lease.ts";
import {
  holdMigrationGate,
  MigrationInProgressError,
  releaseMigrationGate,
} from "../../../../src/core/migration-gate.ts";
import { DERIVED_STORE_DIR } from "../../../../src/core/brain/path-constants.ts";
import { machineStatePath } from "../../../../src/core/state/machine-state.ts";

let tmp: string;
let vault: string;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-lease-gate-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  for (const key of ["XDG_STATE_HOME", "LOCALAPPDATA"]) {
    saved[key] = process.env[key];
    process.env[key] = join(tmp, "state");
  }
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(tmp, { recursive: true, force: true });
});

test("a release the gate refuses does not throw, and the lease then expires", () => {
  const now = new Date("2026-11-19T10:00:00Z");
  expect(acquireLease(vault, { holder: "lane-a", ttlMs: 60_000, now })).toBe(true);
  holdMigrationGate(vault, "migrate-mid-run");
  try {
    let result = "";
    // The lane's shape: a result returned from the body, the release in `finally`.
    const lane = (): string => {
      try {
        return "the lane's result";
      } finally {
        releaseLease(vault, { holder: "lane-a" });
      }
    };
    expect(() => {
      result = lane();
    }).not.toThrow();
    expect(result).toBe("the lane's result");
  } finally {
    releaseMigrationGate(vault, "migrate-mid-run");
  }
  // The row was left; it is the lease's own time to live that frees it.
  expect(currentLease(vault, { now })?.holder).toBe("lane-a");
  expect(currentLease(vault, { now: new Date(now.getTime() + 61_000) })).toBeNull();
});

test("while a migration holds the gate a lane gets no lease and no lease file appears", () => {
  const lease = { holder: "lane-a", ttlMs: 60_000, now: new Date("2026-11-19T10:00:00Z") };
  const path = machineStatePath(vault, DERIVED_STORE_DIR, "maintenance.sqlite");
  holdMigrationGate(vault, "migrate-first");
  try {
    expect(() => acquireLease(vault, lease)).toThrow(MigrationInProgressError);
    expect(existsSync(path)).toBe(false);
  } finally {
    releaseMigrationGate(vault, "migrate-first");
  }
  // The same call on the free gate takes the lease, in that file.
  expect(acquireLease(vault, lease)).toBe(true);
  expect(existsSync(path)).toBe(true);
});

test("a lane of one vault neither takes nor ends the lease of another", () => {
  const other = join(tmp, "vault-b");
  mkdirSync(join(other, "Brain"), { recursive: true });
  const now = new Date("2026-11-19T10:00:00Z");
  expect(acquireLease(vault, { holder: "lane-a", ttlMs: 60_000, now })).toBe(true);
  expect(acquireLease(other, { holder: "lane-b", ttlMs: 60_000, now })).toBe(true);
  expect(releaseLease(other, { holder: "lane-b" })).toBe(true);
  expect(currentLease(vault, { now })?.holder).toBe("lane-a");
});
