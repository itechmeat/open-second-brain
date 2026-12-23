/**
 * This machine and this process, as the store migration takes them from its
 * caller. Composed on every call, since a test changes its environment and
 * its machine configuration between calls.
 */

import { processFacts } from "../../src/core/runtime/process-identity.ts";
import { machineStateRoot } from "../../src/core/state/machine-state.ts";
import type { MigrationSite } from "../../src/core/store-migration/place.ts";
import { storeMachinePlace } from "../../src/core/config.ts";
import { resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";

export function migrationSite(configPath?: string): MigrationSite {
  return {
    ...storeMachinePlace(resolveConfiguredStoreRoot, configPath),
    ...processFacts(),
    stateRoot: machineStateRoot,
  };
}
