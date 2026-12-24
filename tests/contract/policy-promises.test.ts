/**
 * The seven promises of the policy contract, exercised through the door
 * of `core/brain/policy` only. Fixtures are temporary vaults and stores
 * prepared on disk; every policy operation goes through `openPolicy` and
 * one of its groups.
 */
import { afterEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  OPERATION,
  PROTECT_TARGETS,
  SafeguardAbortError,
  SafeguardTimeoutError,
  createSafeguard,
  isProtectTarget,
  openPolicy,
  type PermissionsDocument,
} from "../../src/core/brain/policy/index.ts";
import { createPermissionWarningWriter } from "../../src/core/runtime/permission-warnings.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { AUTHORITY_FIELD } from "../../src/core/store-engine/index.ts";
import { SETTING_SET_KIND } from "../../src/core/store/constants.ts";
import { VaultFrozenError } from "../../src/core/store/freeze-gate.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { countReads, RACY_WINDOW_PASSED_MS } from "../helpers/read-counter.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const mkTemp = tempDirs();
let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});
/** A vault directory with a legacy Brain tree. */
function vaultWithBrain(prefix: string): string {
  const root = mkTemp(prefix);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  const configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\n`, "utf8");
  return vault;
}
function configOf(vault: string): string {
  return join(vault, "..", "config.yaml");
}
const silent = () => {};
const AGENT = { authority: "agent" as const, agent: "codex", forgetDreamOwnerCheck: () => {} };
const HUMAN = { authority: "human" as const, agent: "@operator", forgetDreamOwnerCheck: () => {} };
const DENY = "version: 1\ndefault_action: deny\n";
const ALLOW = "version: 1\ndefault_action: allow\n";
describe("promise 1: the permissions source distinguishes absence from failure", () => {
  test("absent document on an unswitched vault is an absent answer", async () => {
    const vault = vaultWithBrain("o2b-promise1-abs-");
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const permissions = await policy.permissions();
      const loaded = permissions.loadPermissionsDocumentFor();
      expect(loaded.document).toBeNull();
      expect(loaded.path).toBe(join(vault, "Brain", "_permissions.yaml"));
    } finally {
      policy.close();
    }
  });
  test("a human shared document takes precedence over the legacy file", async () => {
    env = makeStoreEnv("o2b-promise1-human-");
    switchDevice(env.storeRoot);
    writeFileSync(join(env.vault, "Brain", "_permissions.yaml"), ALLOW, "utf8");
    const policy = openPolicy({
      vault: env.vault,
      configPath: env.configPath,
      warn: createPermissionWarningWriter(),
    });
    try {
      const settings = await policy.settings();
      settings.setBrainSetting(HUMAN, "permissions.document", DENY);
      const permissions = await policy.permissions();
      const loaded = permissions.loadPermissionsDocumentFor();
      expect(loaded.path).toBe("brain setting permissions.document");
      expect(loaded.document?.default_action).toBe("deny");
    } finally {
      policy.close();
    }
  });
  test("an agent record falls back to a valid legacy file, and with no file is absent", async () => {
    env = makeStoreEnv("o2b-promise1-agent-");
    writeFileSync(join(env.vault, "Brain", "_permissions.yaml"), DENY, "utf8");
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "codex",
      body: { [AUTHORITY_FIELD]: "agent", key: "permissions.document", value: ALLOW },
    });
    const policy = openPolicy({ vault: env.vault, configPath: env.configPath, warn: silent });
    try {
      const permissions = await policy.permissions();
      expect(permissions.loadPermissionsDocumentFor().document?.default_action).toBe("deny");
      rmSync(join(env.vault, "Brain", "_permissions.yaml"));
      expect(permissions.loadPermissionsDocumentFor().document).toBeNull();
    } finally {
      policy.close();
    }
  });
  test("malformed content, a lost shard and lost shared storage fail closed", async () => {
    const vault = vaultWithBrain("o2b-promise1-bad-");
    writeFileSync(join(vault, "Brain", "_permissions.yaml"), "version: 1\ndefault_action: maybe\n");
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const permissions = await policy.permissions();
      let raised: unknown;
      try {
        permissions.loadPermissionsDocumentFor();
      } catch (err) {
        raised = err;
      }
      expect(raised).toBeInstanceOf(permissions.PermissionsDocumentError);
      expect((raised as Error).message).toContain("default_action");
    } finally {
      policy.close();
    }
    env = makeStoreEnv("o2b-promise1-shard-");
    switchDevice(env.storeRoot);
    const storePolicy = openPolicy({
      vault: env.vault,
      configPath: env.configPath,
      warn: silent,
    });
    try {
      const settings = await storePolicy.settings();
      settings.setBrainSetting(HUMAN, "permissions.document", DENY);
      const permissions = await storePolicy.permissions();
      expect(permissions.loadPermissionsDocumentFor().document?.default_action).toBe("deny");
      const shardDir = join(env.storeRoot, "shared", "settings", "dev-a");
      rmSync(shardDir, { recursive: true, force: true });
      expect(() => permissions.loadPermissionsDocumentFor()).toThrow(
        permissions.PermissionsDocumentError,
      );
      rmSync(join(env.storeRoot, "shared", "store.json"), { force: true });
      expect(() => permissions.loadPermissionsDocumentFor()).toThrow(
        permissions.PermissionsDocumentError,
      );
    } finally {
      storePolicy.close();
    }
  });
});
describe("promise 2: a permission decision is deterministic", () => {
  const document: PermissionsDocument = {
    version: 1,
    default_action: "deny",
    roles: { reviewer: { write: "ask", ingest: "deny" } },
    agents: { codex: { role: "reviewer", write: "allow" } },
    entries: [
      { id: "blanket", agent: "codex", action: "write", verdict: "deny" },
      {
        id: "scoped-allow",
        agent: "codex",
        action: "write",
        target: "notes/foo.md",
        verdict: "allow",
      },
    ],
  };
  test("a targeted allow beats a blanket deny for every equivalent spelling and route", async () => {
    const vault = vaultWithBrain("o2b-promise2-");
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const permissions = await policy.permissions();
      const resolve = permissions.resolvePermission;
      const baseline = resolve(document, { agent: "codex", via: "token" }, "write", "notes/foo.md");
      expect([baseline.verdict, baseline.source]).toEqual(["allow", "entry:scoped-allow"]);
      for (const target of ["notes\\foo.md", "./notes/foo.md", "notes//foo.md"]) {
        for (const via of ["token", "config", "operator"] as const) {
          const decision = resolve(document, { agent: "codex", via }, "write", target);
          expect([decision.verdict, decision.source, decision.reason]).toEqual([
            baseline.verdict,
            baseline.source,
            baseline.reason,
          ]);
        }
      }
      const targetless = resolve(document, { agent: "codex", via: "token" }, "write");
      expect([targetless.verdict, targetless.source]).toEqual(["deny", "entry:blanket"]);
    } finally {
      policy.close();
    }
  });
  test("tied deny entries resolve by document order, and role and default fall through", async () => {
    const vault = vaultWithBrain("o2b-promise2-tie-");
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const permissions = await policy.permissions();
      const resolve = permissions.resolvePermission;
      const tied: PermissionsDocument = {
        ...document,
        entries: [
          { id: "ask-one", agent: "codex", action: "write", verdict: "ask" },
          { id: "deny-one", agent: "codex", action: "write", verdict: "deny" },
          { id: "deny-two", agent: "codex", action: "write", verdict: "deny" },
        ],
      };
      for (const via of ["token", "config", "operator"] as const) {
        const decision = resolve(tied, { agent: "codex", via }, "write");
        expect([decision.verdict, decision.source, decision.reason]).toEqual([
          "deny",
          "entry:deny-one",
          "entry deny-one",
        ]);
      }
      const role = resolve(
        { ...document, entries: [], agents: { codex: { role: "reviewer" } } },
        { agent: "codex", via: "config" },
        "ingest",
      );
      expect([role.verdict, role.source]).toEqual(["deny", "role:reviewer"]);
      const fallback = resolve(
        { ...document, entries: [], agents: {} },
        { agent: "codex", via: "config" },
        "write",
      );
      expect([fallback.verdict, fallback.source]).toEqual(["deny", "default"]);
    } finally {
      policy.close();
    }
  });
});
describe("promise 3: the decision ledger preserves the audit result", () => {
  test("an invalid timestamp reports a failed append with an audit reason and writes no row", async () => {
    const vault = vaultWithBrain("o2b-promise3-bad-");
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const ledger = await policy.ledger();
      const failed = ledger.appendDecisionLedger({
        ts: "not-a-time",
        actor: "codex",
        via: "token",
        action: "write",
        target: "notes/a.md",
        verdict: "deny",
        source: "entry:x",
        reason: "entry x",
      });
      expect(failed.logged).toBe(false);
      expect(failed.audit_reason).toContain("decision ledger append failed");
      expect(ledger.queryDecisionLedger()).toEqual([]);
      expect(existsSync(join(vault, "Brain", "logs", "decisions"))).toBe(false);
    } finally {
      policy.close();
    }
  });
  test("queries keep deterministic order, inclusive bounds and limit after ordering", async () => {
    const vault = vaultWithBrain("o2b-promise3-rows-");
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const ledger = await policy.ledger();
      const rows: ReadonlyArray<{
        readonly ts: string;
        readonly actor: string;
        readonly action: "write";
        readonly target: string;
      }> = [
        { ts: "2026-10-10T10:00:00Z", actor: "gemini", action: "write", target: "a.md" },
        { ts: "2026-10-10T11:00:00Z", actor: "codex", action: "write", target: "b.md" },
        { ts: "2026-10-10T12:00:00Z", actor: "codex", action: "write", target: "c.md" },
      ];
      for (const row of rows) {
        const appended = ledger.appendDecisionLedger({
          ...row,
          via: "token",
          verdict: "deny",
          source: "entry:x",
          reason: "entry x",
        });
        expect(appended.logged).toBe(true);
      }
      const bounded = ledger.queryDecisionLedger({
        since: "2026-10-10T10:00:00Z",
        until: "2026-10-10T12:00:00Z",
      });
      expect(bounded.map((row) => row.ts)).toEqual(rows.map((row) => row.ts));
      const filtered = ledger.queryDecisionLedger({
        actor: "codex",
        since: "2026-10-10T11:00:00Z",
        limit: 1,
      });
      expect(filtered.map((row) => row.target)).toEqual(["b.md"]);
      const atBoundary = ledger.queryDecisionLedger({
        actor: "gemini",
        since: "2026-10-10T10:00:00Z",
        until: "2026-10-10T10:00:00Z",
      });
      expect(atBoundary.map((row) => row.target)).toEqual(["a.md"]);
    } finally {
      policy.close();
    }
  });
});
describe("promise 4: settings keep their source and authority", () => {
  test("legacy edits, no-op writes, device refusals and operator-only refusal keep bytes", async () => {
    const vault = vaultWithBrain("o2b-promise4-legacy-");
    const configPath = configOf(vault);
    writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n", "utf8");
    const policy = openPolicy({ vault, configPath, warn: silent });
    try {
      const settings = await policy.settings();
      const first = settings.setBrainSetting(HUMAN, "dream.candidate_threshold", 7);
      expect([first.changed, first.value, first.mode]).toEqual([true, 7, "legacy"]);
      const afterFirst = readFileSync(join(vault, "Brain", "_brain.yaml"));
      expect(settings.getBrainSetting("dream.candidate_threshold").value).toBe(7);
      const again = settings.setBrainSetting(HUMAN, "dream.candidate_threshold", 7);
      expect(again.changed).toBe(false);
      expect(readFileSync(join(vault, "Brain", "_brain.yaml"))).toEqual(afterFirst);
      let deviceCode: unknown;
      try {
        settings.resolveSettingName("snapshots.retention_count");
      } catch (err) {
        deviceCode = (err as { code?: unknown }).code;
      }
      expect(deviceCode).toBe("device_setting");
      let operatorCode: unknown;
      try {
        settings.setBrainSetting(AGENT, "integrity.owner_scope_delivery", "fail");
      } catch (err) {
        operatorCode = (err as { code?: unknown }).code;
      }
      expect(operatorCode).toBe("operator_only_setting");
      expect(readFileSync(join(vault, "Brain", "_brain.yaml"))).toEqual(afterFirst);
      expect(settings.unsetBrainSetting(HUMAN, "dream.candidate_threshold").changed).toBe(true);
      expect(settings.unsetBrainSetting(HUMAN, "dream.candidate_threshold").changed).toBe(false);
    } finally {
      policy.close();
    }
  });
  test("store-only reads, human precedence, stronger list entries and a warm memo that misses", async () => {
    env = makeStoreEnv("o2b-promise4-store-");
    switchDevice(env.storeRoot);
    const policy = openPolicy({
      vault: env.vault,
      configPath: env.configPath,
      warn: createPermissionWarningWriter(),
    });
    try {
      const settings = await policy.settings();
      const before = settings.loadBrainConfigDetailed().config.dream.candidate_threshold;
      expect(before as unknown).toEqual(
        settings.getBrainSetting("dream.candidate_threshold").default,
      );
      settings.setBrainSetting(HUMAN, "dream.candidate_threshold", 9);
      const warmHit = settings.loadBrainConfigDetailed();
      expect(warmHit.config.dream.candidate_threshold).toBe(9);
      const agentRefusal = (() => {
        try {
          settings.unsetBrainSetting(AGENT, "dream.candidate_threshold");
        } catch (err) {
          return err;
        }
        return null;
      })();
      expect(agentRefusal).toBeInstanceOf(settings.BrainSettingError);
      expect((agentRefusal as { code: string }).code).toBe("human_value_in_force");
      settings.setBrainSetting(HUMAN, "schema.page_types", ["paper"]);
      const listRefusal = (() => {
        try {
          settings.setBrainSetting(AGENT, "schema.page_types", ["memo"]);
        } catch (err) {
          return err;
        }
        return null;
      })();
      expect((listRefusal as { code: string }).code).toBe("human_value_in_force");
      expect(settings.getBrainSetting("schema.page_types").value).toEqual(["paper"]);
      const warnings: string[] = [];
      const noisy = openPolicy({
        vault: env.vault,
        configPath: env.configPath,
        warn: (path, field, message) => warnings.push(`${path}:${field}:${message}`),
      });
      try {
        const noisySettings = await noisy.settings();
        noisySettings.setBrainSetting(HUMAN, "permissions.document", `${DENY}future_key: 1\n`);
        expect(warnings.some((line) => line.includes("future_key"))).toBe(true);
      } finally {
        noisy.close();
      }
    } finally {
      policy.close();
    }
  });
});
describe("promise 5: freeze and path decisions keep their boundaries", () => {
  test("a repeated freeze keeps the first marker and two lifts record one removal", async () => {
    const vault = vaultWithBrain("o2b-promise5-freeze-");
    let providerCalls = 0;
    const policy = openPolicy({
      vault,
      configPath: configOf(vault),
      warn: silent,
      deviceProvider: () => {
        providerCalls += 1;
        return "dev-a";
      },
    });
    try {
      const freeze = await policy.freeze();
      const first = freeze.freezeVault({
        agent: "@first",
        reason: "hold",
        now: new Date("2026-10-10T10:00:00Z"),
      });
      expect(first.changed).toBe(true);
      expect(providerCalls).toBe(1);
      const second = freeze.freezeVault({ agent: "@second", reason: "again" });
      expect([second.changed, second.marker.by, second.marker.reason]).toEqual([
        false,
        "@first",
        "hold",
      ]);
      expect(providerCalls).toBe(1);
      expect(freeze.readFreezeMarker()?.reason).toBe("hold");
      expect(freeze.unfreezeVault({ agent: "@second" }).changed).toBe(true);
      expect(freeze.unfreezeVault({ agent: "@second" }).changed).toBe(false);
      expect(freeze.readFreezeMarker()).toBeNull();
      expect(providerCalls).toBe(1);
    } finally {
      policy.close();
    }
  });
  test("an unreadable marker blocks content, an authorised lift removes it, and no provider refuses", async () => {
    const vault = vaultWithBrain("o2b-promise5-unreadable-");
    mkdirSync(join(vault, "Brain", ".state"), { recursive: true });
    writeFileSync(join(vault, "Brain", ".state", "frozen.json"), "{ broken", "utf8");
    const policy = openPolicy({
      vault,
      configPath: configOf(vault),
      warn: silent,
      deviceProvider: () => "",
    });
    try {
      const freeze = await policy.freeze();
      expect(() => freeze.assertVaultNotFrozen()).toThrow(VaultFrozenError);
      expect(freeze.unfreezeVault({ agent: "@operator" }).changed).toBe(true);
      expect(freeze.readFreezeMarker()).toBeNull();
    } finally {
      policy.close();
    }
    const emptyVault = vaultWithBrain("o2b-promise5-empty-");
    const empty = openPolicy({
      vault: emptyVault,
      configPath: configOf(emptyVault),
      warn: silent,
      deviceProvider: () => "",
    });
    try {
      const freeze = await empty.freeze();
      const marker = freeze.freezeVault({ agent: "@operator" });
      expect(marker.marker.device_id).toBe("");
    } finally {
      empty.close();
    }
    const noProviderVault = vaultWithBrain("o2b-promise5-noprovider-");
    const noProvider = openPolicy({
      vault: noProviderVault,
      configPath: configOf(noProviderVault),
      warn: silent,
    });
    try {
      const freeze = await noProvider.freeze();
      expect(() => freeze.freezeVault({ agent: "@operator" })).toThrow(TypeError);
      expect(existsSync(join(noProviderVault, "Brain", ".state", "frozen.json"))).toBe(false);
    } finally {
      noProvider.close();
    }
  });
  test("scope and binding stay separate, and a protection preview drift refuses", async () => {
    const vault = vaultWithBrain("o2b-promise5-path-");
    mkdirSync(join(vault, "Other"), { recursive: true });
    writeFileSync(join(vault, "Other", "note.md"), "body", "utf8");
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      'schema_version: 1\nwrite_binding:\n  path_prefixes:\n    - "Notes"\n',
      "utf8",
    );
    const policy = openPolicy({ vault, configPath: configOf(vault), warn: silent });
    try {
      const scopeGroup = await policy.scope();
      const rules = scopeGroup.resolveVaultScope();
      const inspected = scopeGroup.inspectPath("Other/note.md", rules);
      expect(inspected.excluded).toBe(false);
      const bindingGroup = await policy.binding();
      const binding = bindingGroup.resolveWriteBinding();
      expect(binding?.pathPrefixes).toEqual(["Notes"]);
      expect(bindingGroup.writeBindingAdmits(binding!, inspected.relPath)).toBe(false);
      const protection = await policy.protection();
      const compute = protection.computeProtect({ target: "claudecode" });
      mkdirSync(join(vault, ".claude"), { recursive: true });
      writeFileSync(join(vault, ".claude", "settings.json"), "{}\n", "utf8");
      expect(() => protection.applyProtect({ target: "claudecode", approved: compute })).toThrow(
        /moved since/,
      );
    } finally {
      policy.close();
    }
  });
});
describe("promise 6: safeguard checkpoints preserve cancellation priority", () => {
  test("the exact deadline passes, expiry follows, and abort wins over expiry", () => {
    expect(isProtectTarget(PROTECT_TARGETS[0])).toBe(true);
    expect(OPERATION.dream).toBe("dream");
    let clock = 1_000;
    const atDeadline = createSafeguard({ operation: "dream", timeoutMs: 50, now: () => clock });
    clock = 1_050;
    expect(() => atDeadline.checkpoint()).not.toThrow();
    clock = 1_051;
    expect(() => atDeadline.checkpoint()).toThrow(SafeguardTimeoutError);
    const controller = new AbortController();
    clock = 1_000;
    const aborting = createSafeguard({
      operation: "dream",
      timeoutMs: 50,
      now: () => clock,
      signal: controller.signal,
    });
    clock = 1_051;
    controller.abort();
    let raised: unknown;
    try {
      aborting.checkpoint();
    } catch (err) {
      raised = err;
    }
    expect(raised).toBeInstanceOf(SafeguardAbortError);
  });
  test("zero disables only the deadline and an aborted signal still reports the abort", () => {
    let clock = 0;
    const zero = createSafeguard({ operation: "reindex", timeoutMs: 0, now: () => clock });
    clock = Number.MAX_SAFE_INTEGER;
    expect(() => zero.checkpoint()).not.toThrow();
    const controller = new AbortController();
    const noDeadline = createSafeguard({
      operation: "reindex",
      timeoutMs: 0,
      now: () => clock,
      signal: controller.signal,
    });
    controller.abort();
    expect(() => noDeadline.checkpoint()).toThrow(SafeguardAbortError);
  });
});
describe("promise 7: vaults do not affect each other", () => {
  test("two handles alternate distinct vaults, bindings, settings and freezes", async () => {
    const vaultA = vaultWithBrain("o2b-promise7-a-");
    const vaultB = vaultWithBrain("o2b-promise7-b-");
    writeFileSync(
      join(vaultA, "Brain", "_brain.yaml"),
      'schema_version: 1\nwrite_binding:\n  path_prefixes:\n    - "Notes"\n',
      "utf8",
    );
    writeFileSync(
      join(vaultB, "Brain", "_brain.yaml"),
      'schema_version: 1\nwrite_binding:\n  path_prefixes:\n    - "Projects"\n',
      "utf8",
    );
    writeFileSync(join(vaultA, "Brain", "_permissions.yaml"), DENY, "utf8");
    writeFileSync(join(vaultB, "Brain", "_permissions.yaml"), ALLOW, "utf8");
    const a = openPolicy({
      vault: vaultA,
      configPath: configOf(vaultA),
      warn: silent,
      deviceProvider: () => "dev-a",
    });
    const b = openPolicy({
      vault: vaultB,
      configPath: configOf(vaultB),
      warn: silent,
      deviceProvider: () => "dev-b",
    });
    try {
      const settingsA = await a.settings();
      const settingsB = await b.settings();
      settingsA.setBrainSetting(HUMAN, "dream.candidate_threshold", 7);
      expect(settingsA.getBrainSetting("dream.candidate_threshold").value).toBe(7);
      expect(settingsB.getBrainSetting("dream.candidate_threshold").value).not.toBe(7);
      const bindingA = await (await a.binding()).resolveWriteBinding();
      const bindingB = await (await b.binding()).resolveWriteBinding();
      expect(bindingA?.pathPrefixes).toEqual(["Notes"]);
      expect(bindingB?.pathPrefixes).toEqual(["Projects"]);
      const permissionsA = await (await a.permissions()).loadPermissionsDocumentFor();
      const permissionsB = await (await b.permissions()).loadPermissionsDocumentFor();
      expect(permissionsA.document?.default_action).toBe("deny");
      expect(permissionsB.document?.default_action).toBe("allow");
      const freezeA = await a.freeze();
      const freezeB = await b.freeze();
      freezeA.freezeVault({ agent: "@a", reason: "A" });
      expect(freezeA.readFreezeMarker()?.by).toBe("@a");
      expect(freezeB.readFreezeMarker()).toBeNull();
      const saved = settingsA.getBrainSetting;
      a.close();
      a.close();
      expect(() => saved("dream.candidate_threshold")).toThrow(/closed/);
      expect(settingsB.getBrainSetting("dream.candidate_threshold").value).not.toBe(7);
      expect(freezeB.readFreezeMarker()).toBeNull();
      await expect(a.settings()).rejects.toThrow(/closed/);
    } finally {
      a.close();
      b.close();
    }
    const pendingVault = vaultWithBrain("o2b-promise7-pending-");
    const pendingHandle = openPolicy({
      vault: pendingVault,
      configPath: configOf(pendingVault),
      warn: silent,
    });
    const pending = pendingHandle.settings();
    pendingHandle.close();
    await expect(pending).rejects.toThrow(/closed/);
  });
  test("each handle owns its memo and closing one leaves the other warm", async () => {
    env = makeStoreEnv("o2b-promise7-memo-");
    switchDevice(env.storeRoot);
    const context = { vault: env.vault, configPath: env.configPath, warn: silent };
    const a = openPolicy(context);
    const b = openPolicy(context);
    try {
      setSystemTime(Date.now() + RACY_WINDOW_PASSED_MS);
      const warm = countReads();
      try {
        const settingsA = await a.settings();
        const settingsB = await b.settings();
        settingsA.loadBrainConfigDetailed();
        settingsB.loadBrainConfigDetailed();
      } finally {
        warm.stop();
      }
      // The warm-up read the shards, so the zero below is the memo's doing.
      expect(warm.counts.settingsShards).toBeGreaterThan(0);
      const loadedBeforeClose = await b.settings();
      expect(loadedBeforeClose).toBeTruthy();
      b.close();
      const after = countReads();
      try {
        const settingsA = await a.settings();
        settingsA.loadBrainConfigDetailed();
      } finally {
        after.stop();
        setSystemTime();
      }
      expect(after.counts.settingsShards).toBe(0);
    } finally {
      a.close();
      b.close();
    }
  });
  test("a borrowed store survives close and two handles on one store see each other's writes", async () => {
    env = makeStoreEnv("o2b-promise7-store-");
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const context = {
      vault: null,
      configPath: env.configPath,
      store,
      warn: silent,
      deviceProvider: () => "",
    };
    const first = openPolicy(context);
    const second = openPolicy(context);
    try {
      const settingsFirst = await first.settings();
      const settingsSecond = await second.settings();
      settingsFirst.setBrainSetting(HUMAN, "dream.candidate_threshold", 8);
      expect(settingsSecond.getBrainSetting("dream.candidate_threshold").value).toBe(8);
      first.close();
      first.close();
      // The borrowed store still accepts records after the handle closed.
      const appended = appendRecord(store, {
        partition: "shared",
        stream: "settings",
        kind: SETTING_SET_KIND,
        agent: "@operator",
        body: { [AUTHORITY_FIELD]: "human", key: "brain.dream.candidate_threshold", value: 11 },
      });
      expect(appended.record).toBeTruthy();
      expect(settingsSecond.getBrainSetting("dream.candidate_threshold").value).toBe(11);
    } finally {
      first.close();
      second.close();
    }
  });
});
