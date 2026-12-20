/**
 * Test-side snapshot gate: the core gate bound to the machine config path
 * the process resolves, so a test call written the way an entry point
 * hands the gate over needs no explicit path.
 */

import {
  restoreSnapshotWithRecoveryPoint as coreRestoreSnapshotWithRecoveryPoint,
  takeSnapshot as coreTakeSnapshot,
  withDestructiveSnapshot as coreWithDestructiveSnapshot,
  type DestructiveSnapshot,
  type RestoreWithRecoveryPointResult,
  type WithDestructiveSnapshotOptions,
  type WithDestructiveSnapshotResult,
} from "../../src/core/snapshots/snapshot-gate.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import type { RestoreSnapshotOptions } from "../../src/core/snapshots/snapshot.ts";
import type { BrainSnapshotReason } from "../../src/core/brain/types.ts";

export {
  assertRecoveryPointOnDisk,
  createUniqueSnapshot,
} from "../../src/core/snapshots/snapshot-gate.ts";

type OptionalConfig = Omit<WithDestructiveSnapshotOptions, "configPath"> & {
  readonly configPath?: string;
};

export function withDestructiveSnapshot<T>(
  vault: string,
  reason: BrainSnapshotReason,
  op: (snapshot: DestructiveSnapshot) => T,
  opts: OptionalConfig = {},
): WithDestructiveSnapshotResult<T> {
  return coreWithDestructiveSnapshot(vault, reason, op, {
    ...opts,
    configPath: opts.configPath ?? defaultConfigPath(),
  });
}

export function takeSnapshot(
  vault: string,
  reason: BrainSnapshotReason,
  opts: OptionalConfig = {},
): DestructiveSnapshot {
  return coreTakeSnapshot(vault, reason, {
    ...opts,
    configPath: opts.configPath ?? defaultConfigPath(),
  });
}

export function restoreSnapshotWithRecoveryPoint(
  vault: string,
  runId: string,
  opts: Partial<RestoreSnapshotOptions & OptionalConfig> = {},
): RestoreWithRecoveryPointResult {
  return coreRestoreSnapshotWithRecoveryPoint(vault, runId, {
    ...opts,
    configPath: opts.configPath ?? defaultConfigPath(),
  });
}
