/**
 * Where a hook writes its audit on a machine with a store. A file of its
 * own, so that a hook that only audits loads no part of the view pass.
 */
import { join } from "node:path";

import { inspectStore } from "../../src/core/store/store-inspect.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";
import { DEVICE_HOOK_AUDIT_DIR } from "../../src/core/view/constants.ts";

/**
 * The device-local hook audit of this machine's store
 * (`<device state>/hook-audit`, design D14 item 1), or `null` when no
 * store is in use here. Never synced.
 */
export function deviceHookAuditDir(configPath?: string): string | null {
  try {
    const store = inspectStore(resolveConfiguredStoreRoot(configPath).root);
    return store === null ? null : join(deviceStateDirFor(store.storeId), DEVICE_HOOK_AUDIT_DIR);
  } catch {
    return null;
  }
}
