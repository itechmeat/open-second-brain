/**
 * The command line's host implementation of the store migration inputs:
 * store creation, the automatic managed-file upgrade, the view writer role
 * and the dream owner claim. Hooks and tests build the same record.
 */

import { ensureBrainStore } from "../core/install/init-store.ts";
import { claimDreamOwner } from "../core/dream/owner/owner.ts";
import { openTopics } from "../core/topics/index.ts";
import { claimViewWriter } from "../core/view/writer.ts";
import type { ViewWriterRole } from "../core/view/index.ts";
import { runSelfHealUpgrade } from "../core/maintenance/self-heal-upgrade.ts";
import { restrictToOwner } from "../core/runtime/owner-acl.ts";
import type { StoreMigrationHost } from "../core/store-migration/migration-host.ts";

/** The operations of the view writer role a host is made with, loaded before the migration starts. */
export async function viewWriterRole(): Promise<ViewWriterRole> {
  return await openTopics().viewWriter();
}

/** The record every host and entry route hands the migration; `role` is {@link viewWriterRole}. */
export function storeMigrationHost(role: ViewWriterRole): StoreMigrationHost {
  return {
    protectToOwner: restrictToOwner,
    createStore: (options) => {
      ensureBrainStore({ ...options, claimViewWriter, viewWriterRole: role });
    },
    runUpgrade: (vault, options) => runSelfHealUpgrade(vault, options),
    claimViewWriter: (store, options) => claimViewWriter(store, { ...options, role }),
    readViewWriter: (store) => role.readViewWriter(store),
    claimDreamOwner: (store, agent, options) => claimDreamOwner(store, agent, options),
  };
}
