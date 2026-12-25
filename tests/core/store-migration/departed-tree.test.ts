/**
 * A later machine of a vault whose legacy tree has left it: the first
 * machine migrated and moved `Brain/` out (`migration-done`, then
 * `legacy-tree-removed`), so the identity marker the migration gave the
 * vault never comes by sync. The operator's `migrate-store` connects such a
 * machine; a tree that is still on its way keeps it waiting.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { readVaultIdentity } from "../../../src/core/brain/vault-identity.ts";
import { STORE_VAULT_DIR } from "../../../src/core/fs/index.ts";
import { storeOnlyMode } from "../../../src/core/store/store-only.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { recordFreshInstallSwitch } from "../../../src/core/store/fresh-switch.ts";
import { acquireProcessLock } from "../../../src/core/store/process-lock.ts";
import { readPartition } from "../../../src/core/store/state-digest.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { retireDevice } from "../../../src/core/store/device-roster.ts";
import { renderOutcome } from "../../../src/cli/brain/verbs/migrate-store.ts";
import { storesStateDir } from "../../../src/core/store/store-paths.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { MCPServer } from "../../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { markerOperation, migrationSite } from "../../helpers/store-migration-site.ts";
import { readViewWriter } from "../../helpers/view-writer.ts";
import { AUTO_MIGRATION_OUTCOME, runAutoStoreMigration } from "./fixtures/auto-worker.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrateStore, removeLegacy, rollback } from "./fixtures/outcome.ts";
import { isOwnLine } from "./fixtures/own-lines.ts";
import { makeVaultFleet, type VaultFleet, type VaultMachine } from "./fixtures/vault-fleet.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FAST = { settleMs: 0 } as const;
const { bootstrapBrain } = await openInstall().brain();
/** A legacy log row only dev-b wrote. */
const OWN_LOG = "Brain/log/2026-11-18.dev-b.jsonl";
const OWN_ROW = JSON.stringify({
  ts: "2026-11-18T09:00:00Z",
  kind: "note",
  payload: { text: "written on dev-b" },
  prev: null,
  h: "0".repeat(64),
});

let fleet: VaultFleet;
let a: VaultMachine;
let b: VaultMachine;
/** The vault's id, and the tree as it was before it left. */
let vaultId: string;
let oldTree: string;

beforeEach(async () => {
  fleet = makeVaultFleet(["dev-a", "dev-b"]);
  a = fleet.machine("dev-a");
  b = fleet.machine("dev-b");
  // dev-b received the vault after the tree had left it, and ran no old release.
  for (const name of ["Brain", ".open-second-brain"]) {
    rmSync(join(b.vault, name), { recursive: true, force: true });
  }
  a.use();
  const migrated = await runAutoStoreMigration(a.vault, {
    ...FAST,
    configPath: defaultConfigPath(),
  });
  expect(migrated.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
  vaultId = readVaultIdentity(a.vault)!.vault_id;
  oldTree = join(fleet.parent, "old-tree");
  cpSync(join(a.vault, "Brain"), oldTree, { recursive: true });
});
afterEach(() => fleet.cleanup());

function treeLeaves(): void {
  a.use();
  const removed = removeLegacy(a.vault, { force: true });
  if (!removed.removed) throw new Error(`not removed: ${removed.reason}`);
}

/** dev-b with the store as sync delivers it, and `Brain/` as `fill` makes it. */
function arrive(fill: (brain: string) => void): void {
  fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel.startsWith("Brain/") });
  b.use();
  mkdirSync(join(b.vault, "Brain"), { recursive: true });
  fill(join(b.vault, "Brain"));
  expect(storeOnlyMode({ vault: b.vault }).reason).toBe("legacy");
}

const recordsAt = (root: string): StoreRecord[] =>
  (["shared", "private"] as const).flatMap((partition) =>
    readPartition(join(root, partition)).flatMap((shard) => shard.all),
  );

/** The legacy items the store holds, each as often as it was imported. */
const importedItems = (m: VaultMachine): string[] =>
  recordsAt(m.root())
    .flatMap((r) => {
      const mark = r.body["migrated"] as { readonly key: string } | undefined;
      return mark === undefined || isOwnLine(r) ? [] : [mark.key];
    })
    .toSorted();

/** Run a command on dev-b, as a new process of that machine. */
const o2b = (...args: string[]) =>
  runCli([...args, "--vault", b.vault], { env: { OPEN_SECOND_BRAIN_CONFIG: defaultConfigPath() } });

const index = (brain: string) =>
  writeFileSync(join(brain, "_INDEX.md"), "---\ntitle: Index\ntype: index\n---\n\n# Vault Index\n");

describe("a later machine after the tree left the vault", () => {
  test.each([
    ["an empty Brain/", () => {}],
    ["a Brain/ with only the index page", index],
  ] as const)("%s: migrate-store connects it and adds no file", (_label, fill) => {
    treeLeaves();
    arrive(fill);
    const vaultsOf = (kind: string) =>
      b
        .records()
        .filter((r) => r.kind === kind)
        .map((r) => r.body["vault_id"]);
    expect(vaultsOf("migration-done")).toEqual([vaultId]);
    expect(vaultsOf("legacy-tree-removed")).toEqual([vaultId]);
    const [files, known] = [readdirSync(join(b.vault, "Brain")), importedItems(b)];

    const outcome = migrateStore(b.vault, FAST);

    expect(outcome.ok).toBe(true);
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("device-switched");
    expect(readdirSync(join(b.vault, "Brain"))).toEqual(files);
    expect(importedItems(b)).toEqual(known);
  });

  test("what it wrote to files meanwhile is imported, under the id the vault had", () => {
    treeLeaves();
    arrive((brain) => {
      mkdirSync(join(brain, "log"));
      writeFileSync(join(b.vault, ...OWN_LOG.split("/")), `${OWN_ROW}\n`);
    });

    expect(migrateStore(b.vault, FAST).ok).toBe(true);

    expect(readVaultIdentity(b.vault)!.vault_id).toBe(vaultId);
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("device-switched");
    expect(JSON.stringify(b.records())).toContain("written on dev-b");
  });

  test("an old copy of the tree, without its marker, is not imported a second time", () => {
    treeLeaves();
    arrive((brain) => {
      cpSync(oldTree, brain, { recursive: true });
      rmSync(join(brain, "vault-id.json"));
    });
    const before = importedItems(b);
    expect(before.length).toBeGreaterThan(0);

    expect(migrateStore(b.vault, FAST).ok).toBe(true);

    expect(importedItems(b)).toEqual(before);
  });

  test("a tree that has not left keeps it waiting for the marker", () => {
    arrive(index);
    const waiting = migrateStore(b.vault, FAST);
    if (waiting.mode !== "waiting") throw new Error(`unexpected ${waiting.mode}`);
    expect(waiting.wait.marker).toBe(true);
    expect(waiting.wait.markerLeft).toBeUndefined();
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("legacy");
  });

  test("a store that has not arrived in full keeps it waiting for the rest", () => {
    treeLeaves();
    // The records dev-a imported are still on their way; its settings are here.
    fleet.syncVault("dev-a", "dev-b", {
      skip: (rel) => rel.startsWith("Brain/") || /\/(log|events)\/.*\.jsonl$/u.test(rel),
    });
    b.use();
    mkdirSync(join(b.vault, "Brain"), { recursive: true });

    const waiting = migrateStore(b.vault, FAST);

    if (waiting.mode !== "waiting") throw new Error(`unexpected ${waiting.mode}`);
    expect(waiting.wait.missing.length).toBeGreaterThan(0);
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("legacy");
  });

  test("a store outside the vault may serve another vault: its files keep waiting", () => {
    treeLeaves();
    const outside = join(fleet.parent, "outside-store");
    cpSync(a.root(), outside, { recursive: true });
    b.use();
    process.env[STORE_ROOT_ENV] = outside;
    mkdirSync(join(b.vault, "Brain", "log"), { recursive: true });
    writeFileSync(join(b.vault, ...OWN_LOG.split("/")), `${OWN_ROW}\n`);

    const waiting = migrateStore(b.vault, FAST);

    if (waiting.mode !== "waiting") throw new Error(`unexpected ${waiting.mode}`);
    expect(waiting.wait.markerLeft).toBe(true);
    expect(existsSync(join(b.vault, "Brain", "vault-id.json"))).toBe(false);
  });

  test("the automatic migration still waits", async () => {
    treeLeaves();
    arrive((brain) => {
      writeFileSync(join(brain, "_brain.yaml"), "schema_version: 1\n");
      mkdirSync(join(brain, "log"));
      writeFileSync(join(b.vault, ...OWN_LOG.split("/")), `${OWN_ROW}\n`);
    });
    const report = await runAutoStoreMigration(b.vault, {
      ...FAST,
      configPath: defaultConfigPath(),
    });
    expect(report.outcome).toBe(AUTO_MIGRATION_OUTCOME.waiting);
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("legacy");
  });
});

describe("files that sync brings while a machine is being connected", () => {
  test("a tree that comes after the first look is migrated, not passed over", () => {
    treeLeaves();
    fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel.startsWith("Brain/") });
    b.use();
    let delivered = false;
    const host = {
      ...MIGRATION_HOST,
      // Asked right before the switch is recorded.
      claimDreamOwner: (...args: Parameters<typeof MIGRATION_HOST.claimDreamOwner>) => {
        if (!delivered) {
          delivered = true;
          cpSync(oldTree, join(b.vault, "Brain"), { recursive: true });
        }
        return MIGRATION_HOST.claimDreamOwner(...args);
      },
    };

    const outcome = migrateStore(b.vault, { ...FAST, host, agent: "tester" });

    expect(delivered).toBe(true);
    expect(outcome.ok).toBe(true);
    expect(outcome.mode).toBe("migration");
  });

  test("a connected machine waits for the records of a migration the log of a tree names", () => {
    // Of the store only its identity is here, of the vault nothing.
    fleet.syncVault("dev-a", "dev-b", {
      skip: (rel) => rel.startsWith("Brain/") || rel.endsWith(".jsonl"),
    });
    b.use();
    expect(recordFreshInstallSwitch({ vault: b.vault, configPath: defaultConfigPath() })).toBe(
      "recorded",
    );
    cpSync(oldTree, join(b.vault, "Brain"), { recursive: true });

    const waiting = migrateStore(b.vault, FAST);
    if (waiting.mode !== "waiting") throw new Error(`unexpected ${waiting.mode}`);
    expect(waiting.reason).toContain("waiting for the records of dev-a");
    expect(importedItems(b)).toEqual([]);

    a.use();
    const items = importedItems(a);
    fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel.startsWith("Brain/") });
    b.use();
    expect(migrateStore(b.vault, FAST).ok).toBe(true);
    expect(importedItems(b)).toEqual(items);
  });
});

describe("what sync brings between the first look and the write", () => {
  test("records of a first machine still on their way: the switch is not recorded", () => {
    treeLeaves();
    // Of the store only its identity is here: nothing to wait for yet.
    fleet.syncVault("dev-a", "dev-b", {
      skip: (rel) => rel.startsWith("Brain/") || rel.endsWith(".jsonl"),
    });
    let delivered = false;
    const host = {
      ...MIGRATION_HOST,
      claimDreamOwner: (...args: Parameters<typeof MIGRATION_HOST.claimDreamOwner>) => {
        if (!delivered) {
          delivered = true;
          fleet.syncVault("dev-a", "dev-b", {
            skip: (rel) => rel.startsWith("Brain/") || /\/(log|events)\/.*\.jsonl$/u.test(rel),
          });
          b.use();
        }
        return MIGRATION_HOST.claimDreamOwner(...args);
      },
    };
    b.use();

    const outcome = migrateStore(b.vault, { ...FAST, host, agent: "tester" });

    expect(delivered).toBe(true);
    if (outcome.mode !== "waiting") throw new Error(`unexpected ${outcome.mode}`);
    expect(outcome.wait.missing.length).toBeGreaterThan(0);
    expect(b.records().filter((r) => r.device === "dev-b")).toEqual([]);
  });

  test("a reason to wait that comes after the settings import is an answer, not a failure", () => {
    fleet.syncVault("dev-a", "dev-b", {
      skip: (rel) => rel.startsWith("Brain/") || rel.endsWith(".jsonl"),
    });
    b.use();
    expect(recordFreshInstallSwitch({ vault: b.vault, configPath: defaultConfigPath() })).toBe(
      "recorded",
    );
    mkdirSync(join(b.vault, "Brain"));
    const own = "schema_version: 1\nprimary_agent: claude\ndream:\n  confirm_threshold: 7\n";
    writeFileSync(join(b.vault, "Brain", "_brain.yaml"), own);
    const before = b.records().length;
    const host = {
      ...MIGRATION_HOST,
      writeDeviceSettings: (...args: Parameters<typeof MIGRATION_HOST.writeDeviceSettings>) => {
        cpSync(oldTree, join(b.vault, "Brain"), { recursive: true });
        return MIGRATION_HOST.writeDeviceSettings(...args);
      },
    };

    const outcome = migrateStore(b.vault, { ...FAST, host });

    if (outcome.mode !== "waiting") throw new Error(`unexpected ${outcome.mode}`);
    expect(outcome.reason).toContain("waiting for the records of dev-a");
    expect(importedItems(b)).toEqual([]);
    // The settings are in the store by now, and the text does not deny it.
    expect(b.records().length).toBeGreaterThan(before);
    expect(renderOutcome(outcome)).toContain("no memory was imported");
    expect(renderOutcome(outcome)).not.toContain("nothing was written");
    // The next run waits before it imports anything.
    const again = renderOutcome(migrateStore(b.vault, FAST));
    expect(again).toContain("nothing was written");
  });
});

describe("a machine stopped while it was connected or switched", () => {
  const stopAt = (point: string) => ({
    atStep: (step: string): void => {
      if (step === point) throw new Error("stopped");
    },
  });

  test("the next run finds the claims of the first machine made", () => {
    fleet.cleanup();
    fleet = makeVaultFleet(["dev-a"]);
    a = fleet.machine("dev-a");
    rmSync(join(a.vault, "Brain"), { recursive: true });
    a.use();
    initStore({ root: a.root() });
    const options = { ...FAST, agent: "tester" };
    const host = {
      ...MIGRATION_HOST,
      claimViewWriter: (): never => {
        throw new Error("stopped");
      },
    };
    expect(() => migrateStore(a.vault, { ...options, host })).toThrow("stopped");

    expect(migrateStore(a.vault, options).ok).toBe(true);

    const store = openStore({ root: a.root(), device: "dev-a" });
    expect(readViewWriter(store).writer).toBe("dev-a");
    expect(a.records().filter((r) => r.kind.includes("dream-owner"))).toHaveLength(1);
  });

  test("a run that ends an interrupted switch and then waits does not say it wrote nothing", () => {
    fleet.cleanup();
    fleet = makeVaultFleet(["dev-a"]);
    a = fleet.machine("dev-a");
    a.use();
    process.env[STORE_ROOT_ENV] = join(fleet.parent, "outside-store");
    initStore({ root: a.root() });
    expect(() => migrateStore(a.vault, { ...FAST, hooks: stopAt("device-switched") })).toThrow(
      "stopped",
    );
    // That vault is gone, and the one configured now lacks its marker.
    const other = join(fleet.parent, "other-vault");
    renameSync(a.vault, other);
    rmSync(join(other, "Brain", "vault-id.json"));

    const first = migrateStore(other, FAST);

    expect(first.mode).toBe("waiting");
    expect(renderOutcome(first)).not.toContain("nothing was written");
    expect(renderOutcome(migrateStore(other, FAST))).toContain("nothing was written");
  });
});

describe("two migrations that began together and stopped", () => {
  const stopped = () => {
    throw new Error("stopped");
  };
  const stop = { beforeVerify: stopped };
  const both = () => {
    fleet.syncVault("dev-a", "dev-b");
    fleet.syncVault("dev-b", "dev-a");
  };
  const stops = (m: VaultMachine, hooks: object = {}, resume = false) => {
    m.use();
    expect(() => migrateStore(m.vault, { ...FAST, resume, hooks: { ...stop, ...hooks } })).toThrow(
      "stopped",
    );
  };
  /** `late` takes its snapshot first, `early` writes its first record first; both stop. */
  const cross = (late: VaultMachine, early: VaultMachine) => {
    stops(late, {
      atStep: (step: string): void => {
        if (step !== "snapshot-taken") return;
        stops(early);
        late.use();
      },
    });
    both();
  };
  const start = (...names: string[]) => {
    fleet.cleanup();
    fleet = makeVaultFleet(["dev-a", "dev-b", ...names]);
    a = fleet.machine("dev-a");
    b = fleet.machine("dev-b");
    a.use();
    initStore({ root: a.root() });
    both();
  };
  const cohortsOf = (m: VaultMachine, device: string) =>
    m.records().filter((r) => r.kind === "migration-cohort" && r.device === device);
  const resume = (m: VaultMachine) => {
    m.use();
    return migrateStore(m.vault, { ...FAST, resume: true });
  };
  /** `early` goes on although `late` is on record, and `late` follows it. */
  const finish = (late: VaultMachine, early: VaultMachine) => {
    expect(resume(late).mode).toBe("waiting");
    const outcome = resume(early);
    expect([outcome.mode, outcome.ok]).toEqual(["migration", true]);
    both();
    expect(resume(late).ok).toBe(true);
  };

  test("the earlier one goes on", () => {
    start();
    cross(a, b);
    finish(a, b);
  });

  test.each([
    ["the one that rolled back is the earlier", false],
    ["the one that rolled back is the later", true],
  ])("after a rollback: %s", (_label, flip) => {
    start();
    a.use();
    expect(migrateStore(a.vault, FAST).ok).toBe(true);
    rollback(a.vault);
    both();
    const [late, early] = flip ? [a, b] : [b, a];
    cross(late, early);
    finish(late, early);
  });

  test("beside the cohort of a third device that was retired", () => {
    start("dev-c");
    const c = fleet.machine("dev-c");
    fleet.syncVault("dev-a", "dev-c");
    stops(c);
    fleet.syncVault("dev-c", "dev-a");
    a.use();
    const store = openStore({ root: a.root(), device: "dev-a" });
    retireDevice(store, { device: "dev-c", agent: "tester", vault: null });
    both();
    cross(a, b);
    finish(a, b);
  });

  test("a run writes its cohort once, and a later machine none", () => {
    start();
    stops(a);
    stops(a, {}, true);
    expect(cohortsOf(a, "dev-a")).toHaveLength(1);
    expect(resume(a).ok).toBe(true);
    fleet.syncVault("dev-a", "dev-b");
    b.use();
    expect(migrateStore(b.vault, FAST).ok).toBe(true);
    expect(cohortsOf(b, "dev-b")).toEqual([]);
  });

  /** As an earlier release left dev-b beside the cohort of another device: imported, and no cohort. */
  const dropCohortOfB = (): void => {
    const settings = join(b.vaultStore, "shared", "settings", "dev-b");
    for (const name of readdirSync(settings)) {
      const lines = readFileSync(join(settings, name), "utf8").split("\n");
      const kept = lines.filter((line) => !line.includes('"migration-cohort"'));
      expect(kept.length).toBe(lines.length - 1);
      writeFileSync(join(settings, name), kept.join("\n"));
    }
    b.use();
    expect(cohortsOf(b, "dev-b")).toEqual([]);
  };

  test("a run that had imported without a cohort of its own gets none that is newer", () => {
    start();
    cross(a, b);
    dropCohortOfB();
    const outcome = resume(b);
    expect([outcome.mode, outcome.ok]).toEqual(["migration", true]);
    expect(cohortsOf(b, "dev-b")).toEqual([]);
  });

  test("nor do two wait for each other where the one that took its snapshot first has none", () => {
    start();
    stops(b, {
      atStep: (step: string): void => {
        if (step !== "snapshot-taken") return;
        stops(a);
        b.use();
      },
    });
    dropCohortOfB();
    both();
    // dev-b took its snapshot first, dev-a began to import first.
    finish(b, a);
  });
});

describe("an id that cannot be told", () => {
  const initB = () => bootstrapBrain(b.vault, { ...markerOperation(defaultConfigPath()) });
  const marker = () => readVaultIdentity(b.vault);

  test("a link in the place of the vault's store is refused, and no id is taken through it", () => {
    const outside = join(fleet.parent, "outside-store");
    cpSync(a.vaultStore, outside, { recursive: true });
    rmSync(b.vaultStore, { recursive: true, force: true });
    symlinkSync(outside, b.vaultStore, "junction");
    b.use();
    mkdirSync(join(b.vault, "Brain"));

    expect(() => migrateStore(b.vault, FAST)).toThrow("is a link (or a junction)");
    expect(initB).toThrow("is a link (or a junction)");
    expect(marker()).toBeNull();
  });

  test.skipIf(process.platform === "win32")(
    "a store whose imported records cannot be read gives no new id",
    () => {
      fleet.syncVault("dev-a", "dev-b", {
        skip: (rel) => rel === "Brain/vault-id.json" || rel.includes("/settings/"),
      });
      b.use();
      // Every shard is a link a sync peer swapped in, which the reader refuses.
      const shards = readdirSync(b.vaultStore, { recursive: true, encoding: "utf8" })
        .filter((rel) => rel.endsWith(".jsonl"))
        .map((rel) => join(b.vaultStore, rel));
      for (const shard of shards) {
        renameSync(shard, `${shard}.aside`);
        symlinkSync(`${shard}.aside`, shard);
      }

      expect(initB).toThrow("cannot be told whether the brain store at");
      expect(marker()).toBeNull();

      for (const shard of shards) {
        rmSync(shard);
        renameSync(`${shard}.aside`, shard);
      }
      initB();
      expect(marker()!.vault_id).toBe(vaultId);
    },
  );

  test.each(["inside", "outside"])(
    "records that arrived before store.json give no new id, and nothing is imported twice (store %s)",
    async (place) => {
      treeLeaves();
      const root = place === "inside" ? b.vaultStore : join(fleet.parent, "outside-store");
      const isIdentity = (from: string): boolean => /[\\/]store\.json$/u.test(from);
      cpSync(a.vaultStore, root, { recursive: true, filter: (from) => !isIdentity(from) });
      b.use();
      if (place === "outside") process.env[STORE_ROOT_ENV] = root;
      cpSync(oldTree, join(b.vault, "Brain"), { recursive: true });
      rmSync(join(b.vault, "Brain", "vault-id.json"));

      const early = await o2b("brain", "init");
      expect(early.returncode).toBe(1);
      expect(early.stderr).toContain("holds records and no store.json yet; let sync finish");
      expect(marker()).toBeNull();

      if (place === "outside") {
        // Of the two partitions only one can be read.
        cpSync(join(a.vaultStore, "private"), join(root, "private"), { recursive: true });
        expect(initB).toThrow("holds records and no store.json yet");
      }

      cpSync(a.vaultStore, root, { recursive: true });
      const items = importedItems(b);
      expect((await o2b("brain", "init")).returncode).toBe(place === "inside" ? 0 : 1);
      const migrated = await o2b("brain", "migrate-store");
      expect(migrated.returncode).toBe(place === "inside" ? 0 : 1);
      expect(importedItems(b)).toEqual(items);
    },
  );

  test("without the private partition the later log shards tell the vault, not only the oldest", () => {
    // The oldest line names a private page, so its record went to `private`.
    const text = "About [[Brain/preferences/pref-secret]]";
    const row = JSON.stringify({
      ...JSON.parse(OWN_ROW),
      ts: "2026-01-02T09:00:00Z",
      payload: { text },
    });
    fleet.cleanup();
    fleet = makeVaultFleet(["dev-a", "dev-b"]);
    a = fleet.machine("dev-a");
    b = fleet.machine("dev-b");
    for (const { vault } of [a, b]) {
      writeFileSync(join(vault, "Brain", "log", "2026-01-02.dev-x.jsonl"), `${row}\n`);
    }
    a.use();
    initStore({ root: a.root() });
    expect(migrateStore(a.vault, FAST).ok).toBe(true);
    const outside = join(fleet.parent, "outside-store");
    cpSync(join(a.root(), "shared"), join(outside, "shared"), { recursive: true });
    const oldest = (m: VaultMachine) => importedItems(m).filter((key) => key.includes(".dev-x."));
    expect(oldest(a)).not.toEqual([]);
    b.use();
    process.env[STORE_ROOT_ENV] = outside;
    expect(oldest(b)).toEqual([]);
    rmSync(join(b.vault, "Brain", "vault-id.json"));

    expect(initB).toThrow("already holds this vault's log");
    expect(marker()).toBeNull();
  });

  test("a store outside the vault that is not here in full gives a vault without a log no id", () => {
    const outside = join(fleet.parent, "outside-store");
    const bodies = /[\\/](log|events)[\\/].*\.jsonl$/u;
    cpSync(a.vaultStore, outside, { recursive: true, filter: (from) => !bodies.test(from) });
    b.use();
    process.env[STORE_ROOT_ENV] = outside;
    mkdirSync(join(b.vault, "Brain"));

    expect(initB).toThrow("is not here in full");
    expect(marker()).toBeNull();

    // Once it is, an empty folder is another vault.
    cpSync(a.vaultStore, outside, { recursive: true });
    initB();
    expect(marker()!.vault_id).not.toBe(vaultId);
  });
});

describe("a vault whose marker is gone, and the commands that name the way", () => {
  test("brain init of a vault that is not the configured one asks the store of that vault", async () => {
    const other = join(fleet.parent, "other-vault");
    cpSync(a.vault, other, { recursive: true });
    rmSync(join(other, "Brain", "vault-id.json"));
    b.use();

    const init = await runCli(["brain", "init", "--vault", other], {
      env: { OPEN_SECOND_BRAIN_CONFIG: defaultConfigPath() },
    });

    expect(init.returncode).toBe(0);
    expect(readVaultIdentity(other)!.vault_id).toBe(vaultId);
  });

  /** dev-b with the whole vault but the marker: its `Brain/` was deleted by hand and made again. */
  const withoutMarker = (): void => {
    fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel === "Brain/vault-id.json" });
    writeFileSync(join(b.vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
    b.use();
  };
  test("the doctor names the command, which names brain init, which gives the id back", async () => {
    withoutMarker();
    const before = importedItems(b);

    const doctor = (await o2b("brain", "doctor")).stdout;
    expect(doctor).toContain("run `o2b brain migrate-store`");
    expect(doctor).not.toContain("o2b brain init");
    const waiting = await o2b("brain", "migrate-store");
    expect(waiting.returncode).toBe(1);
    expect(waiting.stdout).toContain("run `o2b brain init`");

    const init = await o2b("brain", "init");
    expect(init.returncode).toBe(0);
    // It says which id it took, and from where: the store may be another vault's.
    expect(init.stdout).toContain(
      `vault id: ${vaultId}, taken from the brain store at ${b.root()}`,
    );

    expect(readVaultIdentity(b.vault)!.vault_id).toBe(vaultId);
    expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
    expect(importedItems(b)).toEqual(before);
    expect((await o2b("brain", "doctor")).stdout).not.toContain("identity marker");
  });

  test("beside a store outside the vault: brain init makes no second id and names the copy", async () => {
    withoutMarker();
    const outside = join(fleet.parent, "outside-store");
    cpSync(a.vaultStore, outside, { recursive: true });
    rmSync(b.vaultStore, { recursive: true });
    process.env[STORE_ROOT_ENV] = outside;

    const waiting = await o2b("brain", "migrate-store");
    expect(waiting.returncode).toBe(1);
    expect(waiting.stdout).toContain("copy vault-id.json into its Brain/ folder");
    const init = await o2b("brain", "init");
    expect(init.returncode).toBe(1);
    expect(init.stderr).toContain("already holds this vault's log");
    expect(existsSync(join(b.vault, "Brain", "vault-id.json"))).toBe(false);

    // The copy the text names is where it says.
    const named = /\((stores\/[^)]*vault-id\.json)\)/u.exec(waiting.stdout)![1]!;
    a.use();
    const copy = join(storesStateDir(), "..", ...named.split("/"));
    b.use();
    process.env[STORE_ROOT_ENV] = outside;
    cpSync(copy, join(b.vault, "Brain", "vault-id.json"));
    const before = importedItems(b);
    expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
    expect(importedItems(b)).toEqual(before);
  });

  test("the automatic migration says the wait and the command, in its report and at a start", async () => {
    withoutMarker();
    const configPath = defaultConfigPath();
    const run = await runAutoStoreMigration(b.vault, { ...FAST, configPath });
    expect(run.outcome).toBe(AUTO_MIGRATION_OUTCOME.waiting);

    const status = (await o2b("brain", "upgrade", "--dry-run", "--json")).stdout;
    expect(status).toContain("this vault has no identity marker here");
    expect(status).toContain("o2b brain migrate-store");
    const doctor = (await o2b("brain", "doctor")).stdout;
    expect(doctor).toContain("this vault has no identity marker here");
    const server = new MCPServer({ vault: b.vault, configPath }, { reach: "local" });
    const request = { jsonrpc: "2.0", id: 1, method: "tools/call" } as const;
    const params = { name: "vault_health", arguments: {} };
    expect(JSON.stringify(await server.handleRequest({ ...request, params }))).toContain(
      "If it does not end by itself, run `o2b brain migrate-store`.",
    );
  });
});

describe("a wait that sync does not end", () => {
  test("another vault on a switched machine: brain init gives it the marker it waits for", async () => {
    treeLeaves();
    const outside = join(fleet.parent, "outside-store");
    cpSync(a.vaultStore, outside, { recursive: true });
    b.use();
    process.env[STORE_ROOT_ENV] = outside;
    const configPath = defaultConfigPath();
    expect(recordFreshInstallSwitch({ vault: b.vault, configPath })).toBe("recorded");
    mkdirSync(join(b.vault, "Brain", "log"), { recursive: true });
    writeFileSync(join(b.vault, ...OWN_LOG.split("/")), `${OWN_ROW}\n`);
    const before = importedItems(b);

    const waiting = await o2b("brain", "migrate-store");
    expect(waiting.returncode).toBe(1);
    expect(waiting.stdout).toContain("give it its own marker with `o2b brain init`");
    const init = await o2b("brain", "init");
    expect(init.returncode).toBe(0);
    expect(init.stdout).toContain("created: Brain/vault-id.json");
    expect(init.stdout).not.toContain("taken from");

    expect(readVaultIdentity(b.vault)!.vault_id).not.toBe(vaultId);
    expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
    expect(importedItems(b)).toEqual([...before, `${OWN_LOG}#1`].toSorted());
  });

  test("two stores that never sync: the wait says what is here, and both ways out", async () => {
    // Only the vault travels: its log names the migration of dev-a.
    fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel.startsWith(STORE_VAULT_DIR) });
    b.use();
    process.env[STORE_ROOT_ENV] = join(fleet.parent, "own-store");
    initStore({ root: b.root() });

    const waiting = await o2b("brain", "migrate-store");
    expect(waiting.returncode).toBe(1);
    expect(waiting.stdout).toContain("the store here holds no record of it");
    expect(waiting.stdout).not.toContain("is on record");
    expect(waiting.stdout).toContain("o2b store move-into-vault");
    expect(waiting.stdout).toContain("o2b store device retire <device-id> --force");

    const retired = await runCli(["store", "device", "retire", "dev-a", "--force"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: defaultConfigPath() },
    });
    expect(retired.returncode).toBe(0);
    expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
    expect(new Set(importedItems(b)).size).toBeGreaterThan(0);
  });

  test("files of the first machine that never come: nothing is lost meanwhile", async () => {
    fleet.syncVault("dev-a", "dev-b", {
      skip: (rel) => /\/(log|events)\/.*\.jsonl$/u.test(rel) && !rel.startsWith("Brain/"),
    });
    b.use();
    const waiting = await o2b("brain", "migrate-store");
    expect(waiting.returncode).toBe(1);
    expect(waiting.stdout).toContain("Nothing is lost while it waits");
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("legacy");
  });
});

test("the files a machine still works on are not called a tree nothing reads", async () => {
  treeLeaves();
  arrive((brain) => cpSync(oldTree, brain, { recursive: true }));
  const doctor = (await o2b("brain", "doctor")).stdout;
  expect(doctor).toContain("migration-available");
  expect(doctor).not.toContain("legacy-tree-reappeared");

  expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
  expect((await o2b("brain", "doctor")).stdout).toContain("legacy-tree-reappeared");
});

test("two runs that connect the machine at once leave one switch record", async () => {
  treeLeaves();
  arrive(() => {});
  const store = openStore({ root: b.root(), device: "dev-b" });
  // The lock of an import that runs in another process.
  const release = acquireProcessLock(join(store.deviceStateDir, "migration", "transition-import"), {
    budgetMs: 1000,
    label: "transition import lock",
    remedy: "",
  });
  const run = runCli(["brain", "migrate-store", "--vault", b.vault], {
    subprocess: true,
    env: {
      OPEN_SECOND_BRAIN_CONFIG: defaultConfigPath(),
      OPEN_SECOND_BRAIN_LOCK_WAIT_MS: "20000",
    },
  });
  const switches = () =>
    b.records().filter((r) => r.kind === "device-switched" && r.device === "dev-b");
  // Long enough for the other run to reach the record, were it not to wait.
  for (let i = 0; i < 30 && switches().length === 0; i++) await Bun.sleep(100);
  expect(switches()).toEqual([]);
  expect(recordFreshInstallSwitch({ vault: b.vault, configPath: defaultConfigPath() })).toBe(
    "recorded",
  );
  release();

  expect((await run).returncode).toBe(0);

  expect(switches()).toHaveLength(1);
});

test.each(["in the vault", "outside the vault"])(
  "a vault folder that is not there is refused, and its memory is migrated once it is back (store %s)",
  async (place) => {
    // Memory in files that this machine never migrated, on a disk that is not mounted.
    treeLeaves();
    arrive((brain) => {
      mkdirSync(join(brain, "log"));
      writeFileSync(join(b.vault, ...OWN_LOG.split("/")), `${OWN_ROW}\n`);
    });
    const outside = join(fleet.parent, "own-store");
    if (place === "outside the vault") {
      cpSync(b.vaultStore, outside, { recursive: true });
      process.env[STORE_ROOT_ENV] = outside;
    }
    const away = join(fleet.parent, "unmounted");
    renameSync(b.vault, away);

    const refused = await o2b("brain", "migrate-store");

    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain(`the vault folder ${b.vault} is not there`);
    expect(refused.stderr).not.toContain("o2b store init");
    expect(existsSync(b.vault)).toBe(false);

    renameSync(away, b.vault);
    for (const root of [b.vaultStore, ...(existsSync(outside) ? [outside] : [])]) {
      expect(recordsAt(root).filter((r) => r.device === "dev-b")).toEqual([]);
    }
    delete process.env[STORE_ROOT_ENV];
    expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
    expect(JSON.stringify(b.records())).toContain("written on dev-b");
  },
);

test.skipIf(process.platform === "win32")(
  "a Brain link whose target is not there is refused, and nothing is switched",
  async () => {
    treeLeaves();
    fleet.syncVault("dev-a", "dev-b", { skip: (rel) => rel.startsWith("Brain/") });
    b.use();
    symlinkSync(join(fleet.parent, "not-mounted"), join(b.vault, "Brain"));

    expect(() => migrateStore(b.vault, FAST)).toThrow("is a link whose target is not there");
    // Nothing connects or creates a brain in the place of a disk that may come back.
    const doctor = (await o2b("brain", "doctor")).stdout;
    expect(doctor).toContain("is a link whose target is not there");
    expect(doctor).not.toContain("run `o2b init");
    expect(doctor).not.toContain("run `o2b brain init");

    expect(storeOnlyMode({ vault: b.vault }, { persistSwitch: false }).reason).toBe(
      "no-legacy-tree",
    );
    rmSync(join(b.vault, "Brain"));
    expect(migrateStore(b.vault, FAST).ok).toBe(true);
    expect(storeOnlyMode({ vault: b.vault }).reason).toBe("device-switched");
  },
);
