/**
 * More cases of the policy promises, through the door of
 * `core/brain/policy` only: the explicit takeover of a seeded setting and
 * a destination that changes between the read a setting write is decided
 * from and its append (promise 4), a freeze the vault identity check
 * refuses (promise 5), a permissions read of a handle with no config path
 * (promise 1), and the vault scope reads that share a handle memo and a
 * quarantine change that a warmed handle memo must see (promise 7).
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { appendFileSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { brainDirsForWrite } from "../../src/core/brain/paths.ts";
import {
  resetVaultIdentityPins,
  vaultIdentityPath,
  writeVaultIdentity,
} from "../../src/core/brain/vault-identity.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import {
  AUTHORITY_FIELD,
  SETTING_SET_KIND,
  STORE_ROOT_ENV,
} from "../../src/core/store/constants.ts";
import { addQuarantine, releaseQuarantine } from "../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../src/core/store/shard-quarantine.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { countReads, installReadCounter, RACY_WINDOW_PASSED_MS } from "../helpers/read-counter.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const envs: StoreEnv[] = [];
afterEach(() => {
  for (const e of envs.splice(0).toReversed()) e.cleanup();
  resetVaultIdentityPins();
});

function storeOnly(prefix: string): StoreEnv {
  const e = makeStoreEnv(prefix);
  envs.push(e);
  switchDevice(e.storeRoot);
  return e;
}

const silent = () => {};
const HUMAN = { authority: "human" as const, agent: "@operator", forgetDreamOwnerCheck: () => {} };
const KEY = "brain.dream.candidate_threshold";
const NAME = "dream.candidate_threshold";

describe("promise 4: settings keep their source and authority", () => {
  test("a seeded value set again by hand is taken over with a record of its own", async () => {
    const e = storeOnly("o2b-promise4-seed-");
    appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "o2b",
      body: { [AUTHORITY_FIELD]: "human", key: KEY, value: 9, seeded: true },
    });
    const policy = openPolicy({ vault: e.vault, configPath: e.configPath, warn: silent });
    try {
      const settings = await policy.settings();
      const seeded = settings.getBrainSetting(NAME);
      expect([seeded.value, seeded.seeded]).toEqual([9, true]);
      const taken = settings.setBrainSetting(HUMAN, NAME, 9);
      expect([taken.changed, taken.value]).toEqual([true, 9]);
      expect(settings.getBrainSetting(NAME).seeded).toBeUndefined();
      expect(settings.setBrainSetting(HUMAN, NAME, 9).changed).toBe(false);
    } finally {
      policy.close();
    }
  });

  test("a destination that changes between the read and the append refuses the write", async () => {
    const e = storeOnly("o2b-promise4-destination-");
    const other = storeOnly("o2b-promise4-other-");
    // The second fixture took the process store root; this one decides.
    process.env[STORE_ROOT_ENV] = e.storeRoot;
    appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "@operator",
      body: { [AUTHORITY_FIELD]: "human", key: KEY, value: 4 },
    });
    const policy = openPolicy({ vault: e.vault, configPath: e.configPath, warn: silent });
    const before = [shardBytes(e.storeRoot), shardBytes(other.storeRoot)];
    let shardReads = 0;
    let armed = true;
    // The write reads the shards first to learn the mode, then to decide;
    // from the deciding read on, the configuration names the other store.
    installReadCounter((kind) => {
      if (kind !== "settingsShards") return;
      shardReads += 1;
      if (armed && shardReads === 2) {
        armed = false;
        process.env[STORE_ROOT_ENV] = other.storeRoot;
      }
    });
    try {
      const settings = await policy.settings();
      let message = "";
      try {
        settings.setBrainSetting(HUMAN, NAME, 5);
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
      }
      expect(armed).toBe(false);
      expect(message).toContain("now names another brain store");
      expect([shardBytes(e.storeRoot), shardBytes(other.storeRoot)]).toEqual(before);
    } finally {
      installReadCounter(() => {});
      policy.close();
    }
  });
});

describe("promise 5: freeze and path decisions keep their boundaries", () => {
  test("a freeze the vault identity check refuses calls no device provider", async () => {
    const e = storeOnly("o2b-promise5-identity-");
    writeVaultIdentity(e.vault);
    brainDirsForWrite(e.vault);
    rmSync(vaultIdentityPath(e.vault));
    writeVaultIdentity(e.vault);
    const config = readFileSync(e.configPath);
    let calls = 0;
    const policy = openPolicy({
      vault: e.vault,
      configPath: e.configPath,
      warn: silent,
      deviceProvider: () => {
        calls += 1;
        return "dev-a";
      },
    });
    try {
      const freeze = await policy.freeze();
      expect(() => freeze.freezeVault({ agent: "@operator", reason: "hold" })).toThrow(/vault/i);
      expect(calls).toBe(0);
      expect(freeze.readFreezeMarker()).toBeNull();
      expect(readFileSync(e.configPath)).toEqual(config);
    } finally {
      policy.close();
    }
  });
});

describe("promise 1: the permissions source distinguishes absence from failure", () => {
  test("a handle with no config path refuses the permissions read before it reads", async () => {
    const e = storeOnly("o2b-promise1-no-config-");
    const policy = openPolicy({ vault: e.vault, configPath: "", warn: silent });
    try {
      const permissions = await policy.permissions();
      const reads = countReads();
      try {
        expect(() => permissions.loadPermissionsDocumentFor()).toThrow(
          "loadPermissionsDocumentFor requires a config path in the policy context",
        );
      } finally {
        reads.stop();
      }
      expect(reads.counts.settingsShards).toBe(0);
    } finally {
      policy.close();
    }
  });
});

describe("promise 7: vaults do not affect each other", () => {
  test("the vault scope reads of one handle share its settings memo", async () => {
    const e = storeOnly("o2b-promise7-scope-memo-");
    setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
    const policy = openPolicy({ vault: e.vault, configPath: e.configPath, warn: silent });
    try {
      const scope = await policy.scope();
      const first = countReads();
      try {
        scope.resolveVaultScope();
      } finally {
        first.stop();
      }
      const second = countReads();
      try {
        scope.resolveVaultScope();
      } finally {
        second.stop();
      }
      expect(first.counts.settingsShards).toBeGreaterThan(0);
      expect(second.counts.settingsShards).toBe(0);
    } finally {
      setSystemTime();
      policy.close();
    }
  });

  test("a quarantine change invalidates the settings a warmed handle remembers", async () => {
    const e = storeOnly("o2b-promise7-quarantine-");
    const appended = appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "@operator",
      body: { [AUTHORITY_FIELD]: "human", key: KEY, value: 13 },
    });
    // A corrupt line after the record, quarantined, so the shard is read.
    const offset = statSync(appended.path).size;
    appendFileSync(appended.path, "{not a record\n", "utf8");
    // A record after it, so the corrupt line is no torn tail.
    appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "@operator",
      body: { [AUTHORITY_FIELD]: "human", key: "brain.notes.limit", value: 50 },
    });
    const partitionRoot = join(e.storeRoot, "shared");
    addQuarantine(e.storeRoot, {
      partition: "shared",
      shard: appended.rel,
      offset,
      sha256: lineSha256At(appended.path, offset, partitionRoot)!,
      kind: "corrupt-line",
      reason: "test",
    });
    setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
    const policy = openPolicy({ vault: e.vault, configPath: e.configPath, warn: silent });
    try {
      const settings = await policy.settings();
      expect(settings.loadBrainConfigDetailed().config.dream.candidate_threshold).toBe(13);
      // Releasing the quarantine changes the ledger only: the shard bytes
      // stay, and the line is an unseen one again.
      releaseQuarantine(e.storeRoot, "shared", appended.rel, offset);
      setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
      expect(() => settings.loadBrainConfigDetailed()).toThrow();
    } finally {
      setSystemTime();
      policy.close();
    }
  });
});

/** Every settings shard of a store's shared partition, as text, sorted by path. */
function shardBytes(root: string): string {
  const dir = join(root, "shared", "settings");
  try {
    return readdirText(dir);
  } catch {
    return "";
  }
}

function readdirText(dir: string): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else out.push(`${p}\n${readFileSync(p, "utf8")}`);
    }
  };
  walk(dir);
  return out.toSorted().join("\n");
}
