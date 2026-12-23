/**
 * The device-local hook audit of this machine's store. The hooks that keep
 * an audit line outside the vault take the folder here, so none of them
 * loads the view for it.
 */

import { join } from "node:path";

import { DEVICE_HOOK_AUDIT_DIR } from "../../src/core/paths/index.ts";
import { inspectStore } from "../../src/core/store/store-inspect.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";

/**
 * The device-local hook audit of this machine's store
 * (`<device state>/hook-audit`), or `null` when no store is in use here.
 * Never synced.
 */
export function deviceHookAuditDir(configPath?: string): string | null {
  try {
    const store = inspectStore(resolveConfiguredStoreRoot(configPath).root);
    return store === null ? null : join(deviceStateDirFor(store.storeId), DEVICE_HOOK_AUDIT_DIR);
  } catch {
    return null;
  }
}
