/**
 * A machine handed to the store migration by its caller, whatever the
 * environment of the process names: folders, a configuration, a device and
 * a store of its own below one root.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import type { PlatformDirsEnv } from "../../../../src/core/paths/index.ts";
import { processFacts } from "../../../../src/core/runtime/process-identity.ts";
import { deviceSwitchedHere } from "../../../../src/core/store/store-only.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import type {
  MigrationSite,
  StoreMigrationHost,
} from "../../../../src/core/store-migration/index.ts";
import { readOwnStartIdentity } from "../../../helpers/own-start-identity.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";

export interface GivenMachine {
  readonly root: string;
  readonly storeRoot: string;
  readonly dirs: PlatformDirsEnv;
  readonly at: MigrationSite;
  store(): StoreHandle;
  switched(): boolean;
}

/**
 * Folders below `root`, as one platform's environment names them. The
 * caller may name them in the environment of the process and watch them, so
 * the start of the process is read before (`own-start-identity.ts`).
 */
export function foldersBelow(root: string): Record<string, string> {
  readOwnStartIdentity();
  const env = {
    HOME: join(root, "home"),
    USERPROFILE: join(root, "home"),
    XDG_STATE_HOME: join(root, "state"),
    LOCALAPPDATA: join(root, "state"),
    XDG_DATA_HOME: join(root, "data"),
    APPDATA: join(root, "data"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_CACHE_HOME: join(root, "cache"),
  };
  for (const folder of Object.values(env)) mkdirSync(folder, { recursive: true });
  return env;
}

/** The machine below `root` that holds `vault`, with an empty store. */
export function givenMachine(root: string, vault: string, device: string): GivenMachine {
  const storeRoot = join(root, "store");
  const dirs = { ...processDirsEnv(), home: join(root, "home"), env: foldersBelow(root) };
  initStore({ root: storeRoot, dirs });
  const at: MigrationSite = {
    ...processFacts(),
    dirs,
    configPath: join(root, "config.yaml"),
    vault: () => vault,
    device: () => device,
    recordedDevice: () => device,
    agent: () => "given-agent",
    storeLocation: () => ({ root: storeRoot, source: "config" }) as never,
    autoMigration: () => ({ enabled: true, problem: null }),
    autoLegacyRemoval: () => true,
    stateRoot: (of) => join(root, "machine-state", basename(of)),
  };
  writeFileSync(at.configPath, `vault: ${vault}\nstore_root: ${storeRoot}\n`);
  const store = (): StoreHandle => openStore({ root: storeRoot, device, dirs });
  return {
    root,
    storeRoot,
    dirs,
    at,
    store,
    switched: () => deviceSwitchedHere(store(), device, dirs),
  };
}

/**
 * The host record of such a machine. The operations of the caller that look
 * up their own machine (the roles, the managed-file upgrade) stand aside:
 * what they read is theirs, and the unit is what is judged.
 */
export function standingHost(device: string): StoreMigrationHost {
  return {
    ...MIGRATION_HOST,
    createStore: () => {
      throw new Error("the store is there already");
    },
    runUpgrade: () => ({ outcome: "current", filesUpdated: [], error: null }),
    claimViewWriter: () => ({ claimed: true }),
    readViewWriter: () => ({ writer: device }),
    claimDreamOwner: () => null,
  };
}
