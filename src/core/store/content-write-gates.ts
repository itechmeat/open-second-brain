/**
 * The content-write gate of a store-only write (design D14 item 13).
 *
 * On an unswitched machine every content writer passes the vault identity
 * guard (`../brain/vault-identity.ts`), which holds the freeze marker and
 * the migration gate before it checks the vault's identity marker. On a
 * store-only machine the store write checks the store identity in place of
 * the vault marker, and a migration gate left naming the vault is a
 * leftover of the migration that switched it, which refuses nothing. The
 * freeze still holds: its marker lives in the device-local state there
 * and freezes this machine. A writer that skips the vault guard on a
 * store-only machine calls {@link assertStoreContentWrite} instead. With
 * no vault, the freeze is read from the device-local state through the
 * no-vault root, so no vault is needed.
 *
 * A check from inside a store append is {@link assertStoreAppendNotFrozen}
 * for a vault, and {@link assertStoreTargetNotFrozen} for the store the
 * door admission is handed: both move no file while a migration or device
 * switch may be in flight, and still refuse wherever the settling check
 * above the door would.
 *
 * A writer whose records live in the store on every machine (topics, the
 * board, the pulse board, the subjects of rules, repairs) passes no vault
 * guard on a machine that keeps its pages, and the door looks at the
 * store's own marker only. It calls {@link assertStoreNativeWrite}.
 */

import { join, resolve } from "node:path";

import { BRAIN_INTERNAL_STATE_REL } from "../brain/path-constants.ts";
import { BRAIN_ROOT_REL } from "../fs/index.ts";
import { pathPresent } from "../fs/index.ts";
import {
  assertNoMigrationInProgress,
  migrationGateRefuses,
  MigrationInProgressError,
} from "../migration-gate.ts";
import { withConfigFile } from "../paths/index.ts";
import {
  assertVaultNotFrozen,
  assertVaultNotFrozenPeeked,
  freezeMarkerMayStandAt,
  readFreezeMarkerIn,
  FROZEN_MARKER_FILE,
  readStoreFreezeMarkerPeeked,
  vaultFrozenNotice,
  VaultFrozenError,
} from "./freeze-gate.ts";
import { noVaultRoot } from "../runtime/platform-dirs.ts";
import { configuredStoreId, deviceStateDir, freshVaultRel } from "../state/layout.ts";
import { deviceSwitchedHere, namedVault, storeOnlyMode } from "./store-only.ts";
import type { StoreHandle } from "./store-handle.ts";

/**
 * Refuse a store-only content write while this machine is frozen
 * (`VaultFrozenError`). The state that holds the marker is the one of the
 * brain `configPath` names (none: of the running operation's).
 */
export function assertStoreContentWrite(vault: string | null, configPath?: string): void {
  withConfigFile(configPath, () => assertVaultNotFrozen(vault ?? noVaultRoot()));
}

/**
 * Refuse a content write of a writer whose records live in the store on
 * every machine, before its first write, while the brain is stopped: a
 * migration of its vault holds this machine's gate
 * (`MigrationInProgressError`), or the vault is frozen
 * (`VaultFrozenError`), in the order and the words the vault guard
 * refuses a page write with. `vault` absent is the configured one; with no
 * vault the door's own check stands alone.
 *
 * On a machine that keeps its pages it costs one failed open of the gate
 * file and one look each for the `Brain/` folder and the marker in it. Only
 * when a gate or a marker is there does it ask more. A gate left naming the
 * vault of a switched machine is a leftover of its migration and refuses
 * nothing. The marker of a vault with no pages yet lives in this machine's
 * state for that vault, which the door does not read; the marker of a
 * switched machine lives in its device-local state, which the door reads.
 */
export function assertStoreNativeWrite(
  context: { readonly vault?: string | null; readonly configPath?: string } = {},
): void {
  const vault = namedVault(context);
  if (vault === null || vault.trim() === "") return;
  const root = resolve(vault);
  if (
    migrationGateRefuses(root) &&
    storeOnlyMode({ ...context, vault: root }).reason !== "device-switched"
  ) {
    assertNoMigrationInProgress(root);
  }
  if (mayBeAt(root, join(root, BRAIN_ROOT_REL))) {
    if (freezeMarkerMayStandAt(markerIn(root))) assertStoreContentWrite(root, context.configPath);
    return;
  }
  // The state of a vault with no pages, kept before its store existed or since.
  const fresh = freshVaultRel(root);
  const kept = [deviceStateDir(configuredStoreId(context.configPath)), deviceStateDir(null)];
  if (kept.some((dir) => freezeMarkerMayStandAt(markerIn(join(dir, fresh))))) {
    assertStoreContentWrite(root, context.configPath);
  }
}

/**
 * {@link assertStoreNativeWrite} for a write to `store` once the
 * configuration names another one: `vault` is the vault that belonged to
 * `store` while it was configured. Its state is looked for where this
 * machine keeps it for `store`, never through the configuration, and no
 * file moves. On a machine that switched to `store` the door's own check
 * reads the marker, and a gate is a leftover.
 */
export function assertVaultOfStoreNotStopped(store: StoreHandle, vault: string): void {
  if (vault.trim() === "" || deviceSwitchedHere(store, store.device)) return;
  const root = resolve(vault);
  assertNoMigrationInProgress(root);
  const marker = readFreezeMarkerIn(
    mayBeAt(root, join(root, BRAIN_ROOT_REL))
      ? root
      : join(store.deviceStateDir, freshVaultRel(root)),
  );
  if (marker !== null) throw new VaultFrozenError(vaultFrozenNotice(root, marker), marker);
}

/**
 * Whether `err`, or the failure a store write wrapped, is the refusal of a
 * stopped brain: a freeze or a migration, which ends without a repair.
 */
export function isContentStop(err: unknown): err is Error {
  const cause = err instanceof Error ? err.cause : undefined;
  return [err, cause].some(
    (e) => e instanceof VaultFrozenError || e instanceof MigrationInProgressError,
  );
}

/** Whether something is, or may be, at `path`: a place that cannot be examined asks the full check. */
function mayBeAt(vault: string, path: string): boolean {
  try {
    return pathPresent(vault, path);
  } catch {
    return true;
  }
}

/** Where the freeze marker lies below a state root (`freeze-gate.ts`). */
function markerIn(root: string): string {
  return join(root, BRAIN_INTERNAL_STATE_REL, FROZEN_MARKER_FILE);
}

/**
 * {@link assertStoreContentWrite} for a check that runs inside a store
 * append: the marker is resolved without settling the machine state, and
 * a marker at the resolved root or at any source the settling lookup
 * would adopt, seed or restore into it refuses (`VaultFrozenError`).
 */
export function assertStoreAppendNotFrozen(vault: string | null): void {
  assertVaultNotFrozenPeeked(vault ?? noVaultRoot());
}

/**
 * {@link assertStoreAppendNotFrozen} bound to the store an append writes:
 * the marker in the device-local state of that store (`storeStateDir`,
 * named by its id), or in a source the settling lookup would move there,
 * refuses, and the freeze of another store the configuration names does
 * not. Moves no file. The notice names the no-vault root, as the no-vault
 * lookup does.
 */
export function assertStoreTargetNotFrozen(storeStateDir: string, storeId: string): void {
  const marker = readStoreFreezeMarkerPeeked(storeStateDir, storeId);
  if (marker === null) return;
  throw new VaultFrozenError(vaultFrozenNotice(noVaultRoot(), marker), marker);
}
