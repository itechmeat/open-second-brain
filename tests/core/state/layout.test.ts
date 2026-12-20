/**
 * The read-only location of the machine state (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 2): the peek the state
 * inventory reads names the same destination the settling lookup resolves,
 * in every mode, and writes nothing on its way: no adoption, no seed, no
 * backup restore and no marker. The settling lookup keeps settling.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import * as deviceStateLayout from "../../../src/core/store-migration/device-state-layout.ts";
import * as journal from "../../../src/core/store-migration/journal.ts";
import {
  MIGRATION_BACKUP_DIR,
  MIGRATION_BACKUP_FILES_DIR,
  MIGRATION_LOCAL_DIR,
  MIGRATION_STATE_DIR,
  peekMachineStateLocation,
} from "../../../src/core/state/layout.ts";
import {
  forgetMachineStateCache,
  machineStateLocation,
} from "../../../src/core/state/machine-state.ts";
import { noVaultRoot } from "../../../src/core/runtime/platform-dirs.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { switchDevice } from "../brain/fixtures/memory-twins.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
  forgetMachineStateCache();
});

/** The device state of the test machine: every folder a settling lookup may write. */
function stateDir(e: StoreEnv): string {
  const dir = join(e.parent, "state");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

describe("the peek names the settling destination", () => {
  test("an unswitched machine: the vault itself", () => {
    env = makeStoreEnv("o2b-layout-");
    const peek = peekMachineStateLocation(env.vault, env.configPath);
    expect(peek).toEqual({ relocated: false, root: env.vault });
    expect(machineStateLocation(env.vault, env.configPath)).toEqual(peek);
  });

  test("a switched machine: the migration's device-local folder", () => {
    env = makeStoreEnv("o2b-layout-");
    switchDevice(env);
    forgetMachineStateCache();
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const peek = peekMachineStateLocation(env.vault, env.configPath);
    expect(peek).toEqual({ relocated: true, root: join(migrationDir(store), "local") });
    expect(machineStateLocation(env.vault, env.configPath)).toEqual(peek);
  });

  test("a vault with no legacy tree: its own fresh folder", () => {
    env = makeStoreEnv("o2b-layout-", { legacyTree: false });
    const peek = peekMachineStateLocation(env.vault, env.configPath);
    expect(peek.relocated).toBe(true);
    expect(peek.root).not.toBe(env.vault);
    expect(machineStateLocation(env.vault, env.configPath)).toEqual(peek);
  });

  test.each([
    ["null", null],
    ["an empty path", ""],
    ["the no-vault stand-in", "<no-vault>"],
  ])("no vault (%s): the device-local folder", (_name, given) => {
    env = makeStoreEnv("o2b-layout-");
    const vault = given === "<no-vault>" ? noVaultRoot() : given;
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const peek = peekMachineStateLocation(vault, env.configPath);
    expect(peek).toEqual({ relocated: true, root: join(migrationDir(store), "local") });
    expect(machineStateLocation(vault, env.configPath)).toEqual(peek);
  });
});

describe("the peek writes nothing", () => {
  test("a switched machine with a pending backup and a pending fresh folder stays as it was", () => {
    env = makeStoreEnv("o2b-layout-");
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    write(join(migrationDir(store), "backup", "files", ".open-second-brain", "k.json"), "kept");
    switchDevice(env);
    forgetMachineStateCache();
    const state = stateDir(env);
    const before = digestVaultTree(state);
    const vaultBefore = digestVaultTree(env.vault);

    const peek = peekMachineStateLocation(env.vault, env.configPath);

    expect(digestVaultTree(state)).toBe(before);
    expect(digestVaultTree(env.vault)).toBe(vaultBefore);
    expect(existsSync(join(peek.root, ".open-second-brain", "k.json"))).toBe(false);
  });

  test("a bare vault holding an older release's state is only read", () => {
    env = makeStoreEnv("o2b-layout-", { legacyTree: false });
    write(join(env.vault, ".open-second-brain", "secrets", "secrets.json"), "{}");
    const state = stateDir(env);
    const before = digestVaultTree(state);

    const peek = peekMachineStateLocation(env.vault, env.configPath);

    expect(digestVaultTree(state)).toBe(before);
    expect(existsSync(join(peek.root, ".open-second-brain", "secrets", "secrets.json"))).toBe(
      false,
    );
  });

  test("a missing vault directory is located without being created", () => {
    env = makeStoreEnv("o2b-layout-");
    const missing = join(env.parent, "absent-vault");
    const state = stateDir(env);
    const before = digestVaultTree(state);

    const peek = peekMachineStateLocation(missing, env.configPath);

    expect(digestVaultTree(state)).toBe(before);
    expect(existsSync(missing)).toBe(false);
    expect(machineStateLocation(missing, env.configPath).root).toBe(peek.root);
  });
});

describe("the ordinary lookup still settles", () => {
  test("a switched machine restores its backed-up files on the first lookup", () => {
    env = makeStoreEnv("o2b-layout-");
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    write(join(migrationDir(store), "backup", "files", ".open-second-brain", "k.json"), "kept");
    switchDevice(env);
    forgetMachineStateCache();

    const { root } = machineStateLocation(env.vault, env.configPath);

    expect(readFileSync(join(root, ".open-second-brain", "k.json"), "utf8")).toBe("kept");
  });

  test("a bare vault's older state is seeded into its fresh folder", () => {
    env = makeStoreEnv("o2b-layout-", { legacyTree: false });
    write(join(env.vault, ".open-second-brain", "secrets", "secrets.json"), "{}");

    const { root } = machineStateLocation(env.vault, env.configPath);

    expect(readFileSync(join(root, ".open-second-brain", "secrets", "secrets.json"), "utf8")).toBe(
      "{}",
    );
  });
});

describe("the layout's imports", () => {
  const ROOT = resolve(import.meta.dir, "..", "..", "..");
  const LAYOUT = "src/core/state/layout.ts";
  const MACHINE_STATE = "src/core/state/machine-state.ts";
  const SETTLING = [MACHINE_STATE, "src/core/state/state-moves.ts"];
  const MIGRATION_PREFIX = "src/core/store-migration/";
  const graph = buildGraph(ROOT);

  function targetsOf(file: string): string[] {
    return graph.edges.filter((edge) => edge.from === file).map((edge) => edge.to);
  }

  /** Every file `file` loads at run time, following value and dynamic edges. */
  function runtimeReach(file: string): Set<string> {
    const seen = new Set<string>();
    const queue = [file];
    while (queue.length > 0) {
      const next = queue.pop()!;
      for (const edge of graph.edges) {
        if (edge.from !== next || edge.external || seen.has(edge.to)) continue;
        if (!edge.kinds.some((kind) => kind !== "type")) continue;
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
    return seen;
  }

  test("neither the layout nor the settling lookup imports the migration", () => {
    for (const file of [LAYOUT, MACHINE_STATE]) {
      expect(targetsOf(file).filter((to) => to.startsWith(MIGRATION_PREFIX))).toEqual([]);
    }
  });

  test("the layout loads no settling operation", () => {
    const reach = runtimeReach(LAYOUT);
    expect(SETTLING.filter((file) => reach.has(file))).toEqual([]);
  });

  test("the four directory names are defined once, in the layout, and the migration reads them there", () => {
    expect([
      MIGRATION_STATE_DIR,
      MIGRATION_LOCAL_DIR,
      MIGRATION_BACKUP_DIR,
      MIGRATION_BACKUP_FILES_DIR,
    ]).toEqual(["migration", "local", "backup", "files"]);
    const names = [
      "MIGRATION_STATE_DIR",
      "MIGRATION_LOCAL_DIR",
      "MIGRATION_BACKUP_DIR",
      "MIGRATION_BACKUP_FILES_DIR",
    ];
    expect(names.filter((name) => name in deviceStateLayout || name in journal)).toEqual([]);
    for (const consumer of ["journal.ts", "local-state.ts", "backup.ts"]) {
      expect(targetsOf(`${MIGRATION_PREFIX}${consumer}`)).toContain(LAYOUT);
    }
  });
});
