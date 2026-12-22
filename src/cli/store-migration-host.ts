/**
 * The command line's host implementation of the store migration inputs:
 * store creation, the automatic managed-file upgrade, the view writer role
 * and the dream owner claim. Hooks and tests build the same record.
 */

import { ensureBrainStore } from "../core/install/init-store.ts";
import { claimDreamOwner } from "../core/dream/owner/owner.ts";
import { claimViewWriter, readViewWriter } from "../core/view/writer.ts";
import { runSelfHealUpgrade } from "../core/maintenance/self-heal-upgrade.ts";
import { restrictToOwner } from "../core/runtime/owner-acl.ts";
import type { StoreMigrationHost } from "../core/store-migration/migration-host.ts";

/** The record every host and entry route hands the migration. */
export function storeMigrationHost(): StoreMigrationHost {
  return {
    protectToOwner: restrictToOwner,
    createStore: (options) => {
      ensureBrainStore({ ...options, claimViewWriter });
    },
    runUpgrade: (vault, options) => runSelfHealUpgrade(vault, options),
    claimViewWriter: (store, options) => claimViewWriter(store, options),
    readViewWriter: (store) => readViewWriter(store),
    claimDreamOwner: (store, agent, options) => claimDreamOwner(store, agent, options),
  };
}
