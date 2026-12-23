/**
 * How the caller's looks at a process decide about the gate, the claim of
 * the automatic worker, the lock of the managed-file upgrade and the lock
 * of the removal: a holder that runs, one that stopped, a pid another
 * process has by now, and a holder nobody can judge.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { readMigrationGate } from "../../../src/core/migration-gate.ts";
import * as removal from "../../../src/core/store-migration/auto-removal-notice.ts";
import {
  AUTO_MIGRATION_LOCK_JUDGE,
  claimAutoMigrationLock,
  readAutoMigrationRunning,
} from "../../../src/core/store-migration/auto-state.ts";
import type { MigrationSite } from "../../../src/core/store-migration/place.ts";
import {
  forceReleaseGate,
  holdGateFor,
  releaseGateFor,
  releaseStoppedRunGate,
  stoppedRunGateRemains,
} from "../../../src/core/store-migration/quiesce.ts";
import {
  readSelfHealUpgradeLock,
  selfHealUpgradeLockPath,
} from "../../../src/core/store-migration/upgrade-state.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

const HOLDER = 4242;
const NOW = new Date();
const JUDGE = AUTO_MIGRATION_LOCK_JUDGE.exact;

let root = "";
let vault = "";
/** The process that took the gate or the claim. */
let holder: MigrationSite;
/** Another process, which looks at the holder in one of the four ways. */
let look: Readonly<Record<"live" | "stopped" | "reused" | "undecidable", MigrationSite>>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-holder-looks-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  const base = migrationSite(join(root, "config.yaml"));
  const env = {
    HOME: root,
    XDG_STATE_HOME: join(root, "state"),
    LOCALAPPDATA: join(root, "state"),
  };
  const site: MigrationSite = {
    ...base,
    dirs: { ...base.dirs, home: root, env },
    stateRoot: () => join(root, "machine"),
    hostName: () => "here",
  };
  const started =
    (identity: string | null) =>
    (pid: number): string | null =>
      pid === HOLDER ? identity : "start-of-another";
  holder = { ...site, pid: HOLDER, processStartIdentity: started("start-1") };
  const other = { ...site, pid: HOLDER + 1 };
  look = {
    live: { ...other, processAlive: () => true, processStartIdentity: started("start-1") },
    stopped: { ...other, processAlive: () => false, processStartIdentity: started(null) },
    reused: { ...other, processAlive: () => true, processStartIdentity: started("start-2") },
    undecidable: { ...other, processAlive: () => true, processStartIdentity: started(null) },
  };
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const held = (): boolean => readMigrationGate(holder.dirs) !== null;

describe("the migration gate of another process", () => {
  test.each([
    ["live", true],
    ["stopped", false],
    ["reused", false],
    ["undecidable", true],
  ] as const)("a %s holder keeps it from a run that goes on: %p", (name, keeps) => {
    holdGateFor(vault, holder, "run-1");
    expect(stoppedRunGateRemains(vault, look[name], "run-1")).toBe(!keeps);
    releaseGateFor(vault, look[name], "run-1");
    expect(held()).toBe(keeps);
    if (!held()) holdGateFor(vault, holder, "run-1");
    expect(releaseStoppedRunGate(vault, look[name], "run-1")).toBe(!keeps);
    expect(held()).toBe(keeps);
  });

  test.each([
    ["live", true],
    ["stopped", false],
    ["reused", false],
    ["undecidable", false],
  ] as const)("a %s holder keeps it from the forced release: %p", (name, keeps) => {
    holdGateFor(vault, holder, "run-1");
    if (keeps) expect(() => forceReleaseGate(look[name])).toThrow(/still running/);
    else expect(forceReleaseGate(look[name]).kind).toBe("released");
    expect(held()).toBe(keeps);
  });

  test("the holder opens its own, and a process with its pid and another start does not", () => {
    holdGateFor(vault, holder, "run-1");
    const impostor = { ...look.undecidable, pid: HOLDER };
    releaseGateFor(vault, impostor, "run-1");
    expect(held()).toBe(true);
    releaseGateFor(vault, holder, "run-1");
    expect(held()).toBe(false);
  });
});

describe("the claim of an automatic worker", () => {
  test.each([
    ["live", true],
    ["stopped", false],
    ["reused", false],
    ["undecidable", true],
  ] as const)("a %s worker keeps its claim: %p", (name, keeps) => {
    expect(claimAutoMigrationLock(vault, holder, NOW, { judge: JUDGE })).not.toBeNull();
    const running = readAutoMigrationRunning(vault, look[name], NOW, { judge: JUDGE });
    expect(running?.pid ?? null).toBe(keeps ? HOLDER : null);
    const taken = claimAutoMigrationLock(vault, look[name], NOW, { judge: JUDGE });
    expect(taken === null).toBe(keeps);
  });
});

describe("the locks judged by the process alone", () => {
  test("the managed-file upgrade: a live worker holds, a stopped one does not, another machine's never does", () => {
    const path = selfHealUpgradeLockPath(vault, holder);
    mkdirSync(dirname(path), { recursive: true });
    const lock = (host: string): void =>
      writeFileSync(
        path,
        JSON.stringify({ token: "t", pid: HOLDER, host, since: NOW.toISOString(), worker: true }),
      );
    lock("here");
    expect(readSelfHealUpgradeLock(vault, look.live, NOW).held).toBe(true);
    expect(readSelfHealUpgradeLock(vault, look.stopped, NOW).held).toBe(false);
    lock("elsewhere");
    // A pid of another machine says nothing here, though a process has it.
    expect(readSelfHealUpgradeLock(vault, look.live, NOW)).toMatchObject({
      kind: "other-device",
      held: false,
    });
  });

  test("the removal: a live worker holds, a stopped one does not", () => {
    const path = removal.lockPath(vault, holder);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: HOLDER, at: NOW.getTime() }));
    expect(removal.autoLegacyRemovalRunning(vault, look.live, NOW)).toBe(true);
    expect(removal.autoLegacyRemovalRunning(vault, look.stopped, NOW)).toBe(false);
  });
});
