import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The vault adapter (design D14 item 8, task 2.10): `.base` files only for
 * what this machine may use, wikilink audits and note tools refuse with
 * `vault_required` when there is no vault, and `brain init` with no vault
 * creates the store and writes nothing else; a switched machine writes no
 * legacy tree.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { buildAliasIndex } from "../../../src/core/brain/link-graph/alias-index.ts";
import { createNote } from "../../../src/core/brain/notes/create-note.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { inspectStore, openStore } from "../../../src/core/store/store-open.ts";
import { readStoreBindings } from "../../../src/core/store/store-identity.ts";
import { isDeviceSwitched } from "../../../src/core/store-migration/migration-records.ts";
import { readDeviceId } from "../../../src/core/config.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { digestVaultTree } from "../../helpers/vault-digest.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import {
  BASE_TEMPLATES,
  basesFor,
  requireVaultAdapter,
  stampBaseTemplates,
  VAULT_ADAPTER_REQUIRED_CODE,
  VaultAdapterRequiredError,
  vaultAdapterActive,
} from "../../../src/core/vault-adapter/index.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { linkGraphSettings } from "../../helpers/policy-capabilities.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { openDream } from "../../../src/core/dream/index.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";

const { auditMoc, findUnlinkedMentions, buildConceptCluster } = await openLinkGraph().groups(
  "conceptCluster",
  "mocAudit",
  "unlinked",
);

const { claimDreamOwnerOnCreate: claimDreamOwner } = await openDream().creation();

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

function switchDevice(e: StoreEnv): void {
  appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "settings",
    kind: "device-switched",
    agent: "test",
    body: { authority: "human", device: "dev-a" },
  });
}

describe("vault adapter activation", () => {
  test("active only with a non-empty vault path", () => {
    expect(vaultAdapterActive("/some/vault")).toBe(true);
    expect(vaultAdapterActive(null)).toBe(false);
    expect(vaultAdapterActive("  ")).toBe(false);
    expect(vaultAdapterActive(undefined)).toBe(false);
  });

  test("a feature asked for with no vault refuses with vault_required, naming it", () => {
    expect(requireVaultAdapter("/v", "x")).toBe("/v");
    try {
      requireVaultAdapter(null, "note writes");
      throw new Error("unreachable");
    } catch (err) {
      expect(err).toBeInstanceOf(VaultAdapterRequiredError);
      expect((err as VaultAdapterRequiredError).code).toBe(VAULT_ADAPTER_REQUIRED_CODE);
      expect((err as Error).message).toContain("note writes needs a vault");
    }
  });

  test("wikilink audits and note tools refuse with no vault", () => {
    expect(() =>
      auditMoc(null, "x", {
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
        settings: linkGraphSettings,
      }),
    ).toThrow(VaultAdapterRequiredError);
    expect(() => findUnlinkedMentions(null, "x", { policy: testRulePolicy })).toThrow(
      VaultAdapterRequiredError,
    );
    expect(() => buildAliasIndex(null, testRulePolicy)).toThrow(VaultAdapterRequiredError);
    expect(() =>
      buildConceptCluster(null, "x", {
        policy: testRulePolicy,
        nowMs: Date.parse("2026-06-05T12:00:00Z"),
      }),
    ).toThrow(VaultAdapterRequiredError);
    expect(() =>
      createNote(
        null as unknown as string,
        {
          path: "Notes/a.md",
          body: "x",
          platformDirsEnv: processDirsEnv(),
          policy: testRulePolicy,
        } as never,
      ),
    ).toThrow(VaultAdapterRequiredError);
  });
});

describe(".base files", () => {
  test("no bundled base queries user notes, so a store-only machine gets none", () => {
    expect(BASE_TEMPLATES.every((t) => t.queries === "legacy-tree")).toBe(true);
    expect(basesFor(true)).toEqual([]);
    expect(basesFor(false).map((t) => t.file)).toEqual(BASE_TEMPLATES.map((t) => t.file));
  });

  test("stamping on a legacy machine writes every template once, force overwrites", () => {
    env = makeStoreEnv("o2b-adapter-bases-", { legacyTree: false });
    mkdirSync(join(env.vault, "Brain", "bases"), { recursive: true });
    const first = stampBaseTemplates(env.vault, { storeOnly: false });
    expect(first.created).toHaveLength(BASE_TEMPLATES.length);
    const again = stampBaseTemplates(env.vault, { storeOnly: false });
    expect(again.skipped).toHaveLength(BASE_TEMPLATES.length);
    const forced = stampBaseTemplates(env.vault, { storeOnly: false, force: true });
    expect(forced.overwritten).toHaveLength(BASE_TEMPLATES.length);
  });

  test("stamping on a store-only machine writes nothing", () => {
    env = makeStoreEnv("o2b-adapter-bases-so-", { legacyTree: false });
    const result = stampBaseTemplates(env.vault, { storeOnly: true });
    expect(result).toEqual({ created: [], overwritten: [], skipped: [] });
    expect(existsSync(join(env.vault, "Brain"))).toBe(false);
  });
});

describe("brain init", () => {
  test("with no vault it creates the store and writes nothing else", () => {
    env = makeStoreEnv("o2b-adapter-init-none-", {
      legacyTree: false,
      configureVault: false,
      partitions: [],
    });
    const result = bootstrapBrain(null, {
      claimDreamOwner,
      claimViewWriter,
      configPath: env.configPath,
    });
    expect(result.legacyTree).toBe(false);
    expect(result.created).toEqual([]);
    expect(result.store?.status).toBe("created");
    expect(inspectStore(env.storeRoot)?.partitions.size).toBe(2);
    expect(readdirSync(env.vault)).toEqual([]);
    const again = bootstrapBrain(null, {
      claimDreamOwner,
      claimViewWriter,
      configPath: env.configPath,
    });
    expect(again.store?.status).toBe("existing");
    expect(again.store?.storeId).toBe(result.store?.storeId);
  });

  test("with no vault an existing store keeps its partitions", () => {
    env = makeStoreEnv("o2b-adapter-init-shared-", {
      legacyTree: false,
      configureVault: false,
      partitions: ["shared"],
    });
    const result = bootstrapBrain(null, {
      claimDreamOwner,
      claimViewWriter,
      configPath: env.configPath,
    });
    expect(result.store?.partitions).toEqual(["shared"]);
  });

  test("with no vault it records this device's switch, as `o2b init` does", () => {
    env = makeStoreEnv("o2b-adapter-init-switch-", {
      legacyTree: false,
      configureVault: false,
      partitions: [],
    });
    const result = bootstrapBrain(null, {
      claimDreamOwner,
      claimViewWriter,
      configPath: env.configPath,
    });
    const inspection = inspectStore(env.storeRoot);
    expect(inspection).not.toBeNull();
    expect(isDeviceSwitched(inspection!, "dev-a")).toBe(true);
    expect(result.freshSwitch).toEqual({ outcome: "recorded" });
    const again = bootstrapBrain(null, {
      claimDreamOwner,
      claimViewWriter,
      configPath: env.configPath,
    });
    expect(again.freshSwitch).toEqual({ outcome: "already-switched" });
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a switch that could not be recorded is reported", () => {
    env = makeStoreEnv("o2b-adapter-init-switch-fail-", {
      legacyTree: false,
      configureVault: false,
      partitions: ["shared"],
    });
    const shared = join(env.storeRoot, "shared");
    chmodSync(shared, 0o500);
    try {
      const result = bootstrapBrain(null, {
        claimDreamOwner,
        claimViewWriter,
        configPath: env.configPath,
      });
      expect(result.freshSwitch?.outcome).toBe("error");
      expect(result.freshSwitch?.detail).toBeTruthy();
    } finally {
      chmodSync(shared, 0o700);
    }
  });

  test("a first init with no device id binds the store to the id it mints", () => {
    env = makeStoreEnv("o2b-adapter-init-mint-", {
      legacyTree: false,
      configureVault: false,
      partitions: [],
    });
    delete process.env["O2B_DEVICE_ID"];
    const result = bootstrapBrain(null, {
      claimDreamOwner,
      claimViewWriter,
      configPath: env.configPath,
    });
    const device = readDeviceId(env.configPath);
    expect(device).not.toBeNull();
    expect(readStoreBindings()).toContainEqual(
      expect.objectContaining({ store_id: result.store?.storeId, device }),
    );
  });

  test("with no vault --primary-agent is refused: no _brain.yaml is written", () => {
    env = makeStoreEnv("o2b-adapter-init-agent-", { legacyTree: false, configureVault: false });
    expect(() =>
      bootstrapBrain(null, {
        claimDreamOwner,
        claimViewWriter,
        configPath: env!.configPath,
        primaryAgent: "codex",
      }),
    ).toThrow(/o2b brain settings set primary_agent/);
  });

  test("a switched machine refuses --primary-agent", () => {
    env = makeStoreEnv("o2b-adapter-init-agent-sw-");
    switchDevice(env);
    const before = digestVaultTree(join(env.vault, "Brain"));
    expect(() =>
      bootstrapBrain(env!.vault, { configPath: env!.configPath, primaryAgent: "codex" }),
    ).toThrow(/o2b brain settings set primary_agent/);
    expect(digestVaultTree(join(env.vault, "Brain"))).toEqual(before);
  });

  test("with no vault --starter is refused", () => {
    env = makeStoreEnv("o2b-adapter-init-starter-", { legacyTree: false, configureVault: false });
    expect(() =>
      bootstrapBrain(null, {
        claimDreamOwner,
        claimViewWriter,
        configPath: env!.configPath,
        starter: true,
      }),
    ).toThrow(/no vault is configured/);
  });

  test("with a vault on an unswitched machine it keeps today's tree plus the bases", () => {
    env = makeStoreEnv("o2b-adapter-init-legacy-", { legacyTree: false });
    const result = bootstrapBrain(env.vault, { configPath: env.configPath });
    expect(result.legacyTree).toBe(true);
    expect(result.store).toBeUndefined();
    expect(existsSync(join(env.vault, "Brain", "_brain.yaml"))).toBe(true);
    for (const { file } of BASE_TEMPLATES) {
      expect(existsSync(join(env.vault, "Brain", "bases", file))).toBe(true);
    }
  });

  test("a switched machine writes no byte under Brain/", () => {
    env = makeStoreEnv("o2b-adapter-init-switched-");
    switchDevice(env);
    const before = digestVaultTree(join(env.vault, "Brain"));
    const result = bootstrapBrain(env.vault, { configPath: env.configPath, force: true });
    expect(result.legacyTree).toBe(false);
    expect(digestVaultTree(join(env.vault, "Brain"))).toEqual(before);
  });
});
