/**
 * One machine with a legacy vault the migration can take over whole, for
 * the tests that run the commands of the store migration as processes: its
 * own configuration, home, state and store folders below one temporary
 * parent, named in this process too, so a claim taken here is the claim the
 * command meets. `restore` puts the environment back and removes the folder.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { STATE_SURFACE_ID, STATE_SURFACES } from "../../src/core/state/surfaces.ts";
import { claimAutoMigrationLock } from "../../src/core/store-migration/auto-state.ts";
import { boardHtmlPath } from "../../src/core/pages/load-pages.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import {
  makeLegacyVault,
  UNMAPPED_LEGACY_ENTRIES,
} from "../core/store-migration/fixtures/legacy-vault.ts";
import { migrationSite } from "./store-migration-site.ts";

export interface MigrationSandbox {
  readonly parent: string;
  readonly vault: string;
  readonly env: Readonly<Record<string, string>>;
  /** Create the empty store a manual migration expects. */
  createStore(): void;
  /** Open the page of the board, as `o2b brain board open` leaves it; its path. */
  openBoardPage(): string;
  /** The claim the detached worker is handed. */
  claimWorker(): string;
  /** Put a search index and metrics below the vault, which `state migrate` moves. */
  seedVaultState(): void;
  restore(): void;
}

export function migrationSandbox(prefix: string): MigrationSandbox {
  const fx = makeLegacyVault(prefix);
  for (const rel of UNMAPPED_LEGACY_ENTRIES) {
    rmSync(join(fx.vault, ...rel.split("/")), { force: true });
  }
  // The automatic migration refuses items it cannot parse: this one goes.
  rmSync(join(fx.vault, "Brain", "log", "2026-11-01.dev-b.jsonl"));
  const configPath = join(fx.parent, "config.yaml");
  writeFileSync(configPath, `vault: ${fx.vault}\n`);
  const storeRoot = join(fx.parent, "store");
  const env: Record<string, string> = {
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    HOME: join(fx.parent, "home"),
    USERPROFILE: join(fx.parent, "home"),
    XDG_CONFIG_HOME: join(fx.parent, "config"),
    XDG_STATE_HOME: join(fx.parent, "state"),
    XDG_DATA_HOME: join(fx.parent, "data"),
    XDG_CACHE_HOME: join(fx.parent, "cache"),
    XDG_RUNTIME_DIR: join(fx.parent, "run"),
    LOCALAPPDATA: join(fx.parent, "state"),
    APPDATA: join(fx.parent, "config"),
    // The hosts an update looks for: none of this account's own.
    CODEX_HOME: join(fx.parent, "home", ".codex"),
    CLAUDE_CONFIG_DIR: join(fx.parent, "home", ".claude"),
    HERMES_HOME: join(fx.parent, "home", ".hermes"),
    [STORE_ROOT_ENV]: storeRoot,
    O2B_DEVICE_ID: "dev-a",
    OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "true",
  };
  const saved = Object.keys(env).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  return {
    parent: fx.parent,
    vault: fx.vault,
    env,
    createStore: () => void initStore({ root: storeRoot }),
    openBoardPage: () => {
      const page = boardHtmlPath(openStore({ root: storeRoot, device: "dev-a" }));
      mkdirSync(dirname(page), { recursive: true, mode: 0o700 });
      writeFileSync(page, "<!doctype html>\n");
      return page;
    },
    claimWorker: () => {
      const token = claimAutoMigrationLock(fx.vault, migrationSite(), new Date());
      if (token === null) throw new Error("the claim of the worker was not given");
      return token;
    },
    seedVaultState: () => {
      const at = (id: string) => STATE_SURFACES.find((s) => s.id === id)!.derive(fx.vault, null);
      for (const [path, body] of [
        [at(STATE_SURFACE_ID.searchIndex), "index-bytes"],
        [join(at(STATE_SURFACE_ID.metrics), "recall.jsonl"), "{}\n"],
      ] as const) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, body);
      }
    },
    restore: () => {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      fx.cleanup();
    },
  };
}
