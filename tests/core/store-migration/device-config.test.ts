/**
 * What the migration writes into this machine's device config (design D14
 * items 3 and 15): the changed device keys of `_brain.yaml`, never over a
 * key the user already set, and the MCP token map, so a vault-free server
 * authenticates a token minted before the migration; a rollback makes the
 * per-vault token map authoritative again.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import * as custody from "../../../src/core/brain/secrets/index.ts";
import {
  mintAgentToken,
  revokeAgentToken,
  rotateAgentToken,
} from "../../../src/core/brain/secrets/token-store.ts";
import { tokenStorePath } from "../../../src/core/brain/secrets/store.ts";
import { readBrainSettingsFromStore } from "../../../src/core/brain/policy/settings-source.ts";
import { renderOutcome } from "../../../src/cli/brain/verbs/migrate-store.ts";
import { MIGRATION_STEP, runMigration } from "./fixtures/migrate.ts";
import { rollback } from "./fixtures/outcome.ts";
import { deviceTokenStorePath } from "../../../src/core/brain/secrets/index.ts";
import { resolveMcpToken } from "../../../src/core/serving/token-source.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { MissingOperationError, type OwnerProtection } from "../../../src/core/paths/index.ts";
import {
  createOwnerOnly,
  handBackDeviceTokens,
  placeDeviceTokens,
  removeDeviceTokens,
} from "../../../src/core/runtime/device-config.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";

// A brain is built on disk for each test, which a loaded machine makes slow.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FAST = { settleMs: 0 } as const;
let fleet: Fleet | null = null;
afterEach(() => {
  fleet?.cleanup();
  fleet = null;
});

describe("the migration's device config", () => {
  test("changed device keys are written to the machine config; a key the user set stays", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    const configPath = process.env["OPEN_SECOND_BRAIN_CONFIG"]!;
    a.write(
      "Brain/_brain.yaml",
      "schema_version: 1\nsnapshots:\n  retention_count: 9\nstorage:\n  max_bytes: 5000000\n",
    );
    appendFileSync(configPath, "brain_storage_max_bytes: 9000000\n");

    const result = runMigration(a.vault, FAST);
    expect(result.ok).toBe(true);
    expect(result.device_config?.written).toEqual(["brain_snapshots_retention_count: 9"]);
    expect(result.device_config?.kept).toEqual(["brain_storage_max_bytes"]);
    const text = readFileSync(configPath, "utf8");
    expect(text).toContain("brain_snapshots_retention_count: 9\n");
    expect(text).toContain("brain_storage_max_bytes: 9000000");
    expect(text).not.toContain("5000000");
    // Switched, the setting is in force with its type, not its default.
    const { config } = readBrainSettingsFromStore({ configPath });
    expect(config.snapshots.retention_count).toBe(9);
  });

  test("a command the brain names is written to no machine config and is named in the result", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    const configPath = process.env["OPEN_SECOND_BRAIN_CONFIG"]!;
    a.write(
      "Brain/_brain.yaml",
      "schema_version: 1\nsnapshots:\n  retention_count: 9\nhygiene:\n  resolver_cmd: ./resolve.sh\n",
    );
    const result = runMigration(a.vault, FAST);
    expect(result.ok).toBe(true);
    expect(result.device_config?.written).toEqual(["brain_snapshots_retention_count: 9"]);
    expect(result.settings?.commands).toEqual(["hygiene.resolver_cmd"]);
    expect(readFileSync(configPath, "utf8")).not.toContain("resolve");
    const shown = renderOutcome({ mode: "migration", ...result } as never);
    expect(shown).toContain("o2b brain settings set hygiene.resolver_cmd");
    expect(shown).not.toContain("./resolve.sh");
  });

  test("a token minted before the migration authenticates a vault-free server; a rollback hands the map back", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    const configPath = process.env["OPEN_SECOND_BRAIN_CONFIG"]!;
    // The fixture's keyfile is a placeholder; minting makes a real one.
    rmSync(join(a.vault, ".open-second-brain", "secrets", "keyfile"));
    const { tokenMaterial } = mintAgentToken(
      a.vault,
      "mcp_token_teller",
      "teller",
      defaultConfigPath(),
      restrictToOwner,
    );
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: null, configPath }, tokenMaterial),
    ).toBeNull();

    const result = runMigration(a.vault, FAST);
    expect(result.device_tokens?.status).toBe("copied");
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: null, configPath }, tokenMaterial),
    ).toMatchObject({
      agent: "teller",
    });

    const back = rollback(a.vault);
    expect(back.device_tokens_aside).toBeNull();
    expect(existsSync(deviceTokenStorePath(configPath))).toBe(false);
    expect(
      resolveMcpToken(
        { protectToOwner: restrictToOwner, vault: a.vault, configPath },
        tokenMaterial,
      ),
    ).toMatchObject({
      agent: "teller",
    });
  });

  test("on a switched machine minting, rotation and revocation write the device-config map", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    const configPath = process.env["OPEN_SECOND_BRAIN_CONFIG"]!;
    rmSync(join(a.vault, ".open-second-brain", "secrets", "keyfile"));
    mintAgentToken(a.vault, "mcp_token_teller", "teller", defaultConfigPath(), restrictToOwner);
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    const perVault = readFileSync(tokenStorePath(a.vault, restrictToOwner), "utf8");

    const { tokenMaterial } = mintAgentToken(
      a.vault,
      "mcp_token_late",
      "late",
      defaultConfigPath(),
      restrictToOwner,
    );
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: null, configPath }, tokenMaterial),
    ).toMatchObject({
      agent: "late",
    });
    const rotated = rotateAgentToken(
      a.vault,
      "mcp_token_late",
      defaultConfigPath(),
      restrictToOwner,
    ).tokenMaterial;
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: null, configPath }, rotated),
    ).toMatchObject({ agent: "late" });
    expect(revokeAgentToken(a.vault, "mcp_token_late", defaultConfigPath(), restrictToOwner)).toBe(
      true,
    );
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: null, configPath }, rotated),
    ).toBeNull();
    // The vault's own map is untouched once switched.
    expect(readFileSync(tokenStorePath(a.vault, restrictToOwner), "utf8")).toBe(perVault);
  });

  test("a rollback hands back the token map as it is now: later tokens work, revoked ones do not", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    const configPath = process.env["OPEN_SECOND_BRAIN_CONFIG"]!;
    rmSync(join(a.vault, ".open-second-brain", "secrets", "keyfile"));
    const early = mintAgentToken(
      a.vault,
      "mcp_token_early",
      "early",
      defaultConfigPath(),
      restrictToOwner,
    ).tokenMaterial;
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    // After the switch: one token revoked, one minted.
    expect(revokeAgentToken(a.vault, "mcp_token_early", defaultConfigPath(), restrictToOwner)).toBe(
      true,
    );
    const late = mintAgentToken(
      a.vault,
      "mcp_token_late",
      "late",
      defaultConfigPath(),
      restrictToOwner,
    ).tokenMaterial;

    const back = rollback(a.vault);
    expect(back.device_tokens_aside).toBeNull();
    expect(existsSync(deviceTokenStorePath(configPath))).toBe(false);
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: a.vault, configPath }, early),
    ).toBeNull();
    expect(
      resolveMcpToken({ protectToOwner: restrictToOwner, vault: a.vault, configPath }, late),
    ).toMatchObject({ agent: "late" });
    if (process.platform !== "win32") {
      expect(statSync(tokenStorePath(a.vault, restrictToOwner)).mode & 0o777).toBe(0o600);
    }
  });
});

describe("a revoked token stays revoked", () => {
  const NAMES = ["mcp_token_one", "mcp_token_two"] as const;

  /** A machine whose vault holds two tokens. */
  function minted(): { a: Machine; device: string; materials: string[] } {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    rmSync(join(a.vault, ".open-second-brain", "secrets", "keyfile"));
    const materials = NAMES.map(
      (name) =>
        mintAgentToken(a.vault, name, name, defaultConfigPath(), restrictToOwner).tokenMaterial,
    );
    return { a, device: deviceTokenStorePath(defaultConfigPath()), materials };
  }
  const revoke = (a: Machine, name: string): void => {
    expect(revokeAgentToken(a.vault, name, defaultConfigPath(), restrictToOwner)).toBe(true);
  };
  /** Which of the tokens the vault's server accepts now. */
  const accepted = (a: Machine, materials: string[]): boolean[] =>
    materials.map(
      (material) =>
        resolveMcpToken(
          { protectToOwner: restrictToOwner, vault: a.vault, configPath: defaultConfigPath() },
          material,
        ) !== null,
    );
  test("when the migration stopped at the note of the copy", () => {
    const { a, device, materials } = minted();
    const real = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).endsWith("device-tokens.json")) throw new Error("stopped");
      real(from, to);
    });
    try {
      expect(() => runMigration(a.vault, FAST)).toThrow("stopped");
    } finally {
      spy.mockRestore();
    }
    a.use();
    expect(runMigration(a.vault, { ...FAST, resume: true }).ok).toBe(true);
    revoke(a, NAMES[0]);
    rollback(a.vault);
    expect(accepted(a, materials)).toEqual([false, true]);
    expect(existsSync(device)).toBe(false);
  });

  test("when it was revoked between a stop after the copy and the run again", () => {
    const { a, device, materials } = minted();
    const atStep = (step: string): void => {
      if (step === MIGRATION_STEP.migrationDone) throw new Error("stopped");
    };
    expect(() => runMigration(a.vault, { ...FAST, hooks: { atStep } })).toThrow("stopped");
    a.use();
    expect(existsSync(device)).toBe(true);
    revoke(a, NAMES[0]);
    expect(runMigration(a.vault, { ...FAST, resume: true }).ok).toBe(true);
    expect(accepted(a, materials)).toEqual([false, true]);
    // The rollback's backup is older than the revocation.
    rollback(a.vault);
    expect(accepted(a, materials)).toEqual([false, true]);
  });

  test("when the copy a stopped migration made was changed before the run again", () => {
    const { a, device, materials } = minted();
    const atStep = (step: string): void => {
      if (step === MIGRATION_STEP.migrationDone) throw new Error("stopped");
    };
    expect(() => runMigration(a.vault, { ...FAST, hooks: { atStep } })).toThrow("stopped");
    a.use();
    writeFileSync(device, JSON.stringify(JSON.parse(readFileSync(device, "utf8"))));
    const again = runMigration(a.vault, { ...FAST, resume: true });
    expect(again.device_tokens?.status).toBe("kept");
    revoke(a, NAMES[0]);
    rollback(a.vault);
    expect(accepted(a, materials)).toEqual([false, true]);
  });

  test("when 2.6.4 made and noted the copy, which was changed before the run again", () => {
    const { a, device, materials } = minted();
    const atStep = (step: string): void => {
      if (step === MIGRATION_STEP.migrationDone) throw new Error("stopped");
    };
    expect(() => runMigration(a.vault, { ...FAST, hooks: { atStep } })).toThrow("stopped");
    a.use();
    const note = join(migrationDir(a.store()), "device-tokens.json");
    const { path, sha256 } = JSON.parse(readFileSync(note, "utf8")) as Record<string, unknown>;
    writeFileSync(note, `${JSON.stringify({ path, sha256 })}\n`);
    writeFileSync(device, JSON.stringify(JSON.parse(readFileSync(device, "utf8"))));
    expect(runMigration(a.vault, { ...FAST, resume: true }).device_tokens?.status).toBe("kept");
    revoke(a, NAMES[0]);
    rollback(a.vault);
    expect(accepted(a, materials)).toEqual([false, true]);
  });

  test("when both maps changed after a stop and before the run again", () => {
    const { a, device, materials } = minted();
    const atStep = (step: string): void => {
      if (step === MIGRATION_STEP.migrationDone) throw new Error("stopped");
    };
    expect(() => runMigration(a.vault, { ...FAST, hooks: { atStep } })).toThrow("stopped");
    a.use();
    writeFileSync(device, JSON.stringify(JSON.parse(readFileSync(device, "utf8"))));
    // The vault's map is still the live one here.
    revoke(a, NAMES[1]);
    const again = runMigration(a.vault, { ...FAST, resume: true });
    expect(again.device_tokens?.status).toBe("kept");
    // After the switch the device's map is.
    revoke(a, NAMES[0]);
    const afterSwitch = accepted(a, materials);
    expect(afterSwitch[0]).toBe(false);
    rollback(a.vault);
    expect(accepted(a, materials)).toEqual(afterSwitch);
  });

  test("when the same map was on the device before the migration, which stays", () => {
    const { a, device, materials } = minted();
    copyFileSync(tokenStorePath(a.vault, restrictToOwner), device);
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    revoke(a, NAMES[0]);
    rollback(a.vault);
    expect(accepted(a, materials)).toEqual([false, true]);
    expect(existsSync(device)).toBe(true);
  });

  test("when another map was on the device before the migration, which stays", () => {
    const { a, device, materials } = minted();
    copyFileSync(tokenStorePath(a.vault, restrictToOwner), device);
    // Minted in the vault alone: the two maps differ from here on.
    const only = mintAgentToken(
      a.vault,
      "mcp_token_vault",
      "vault",
      defaultConfigPath(),
      restrictToOwner,
    ).tokenMaterial;
    expect(runMigration(a.vault, FAST).device_tokens?.status).toBe("kept");
    revoke(a, NAMES[0]);
    // Twice: the map notes only the material the last rotation replaced.
    for (let turn = 0; turn < 2; turn++) {
      rotateAgentToken(a.vault, NAMES[1], defaultConfigPath(), restrictToOwner);
    }
    const before = readFileSync(device, "utf8");
    rollback(a.vault);
    expect(accepted(a, [...materials, only])).toEqual([false, false, true]);
    expect(readFileSync(device, "utf8")).toBe(before);
  });

  test("when the vault's map changed too and the machine's is set aside", () => {
    const { a, device } = minted();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    const path = join(a.vault, ".open-second-brain", "secrets", "mcp-tokens.json");
    const map = JSON.parse(readFileSync(path, "utf8"));
    revoke(a, NAMES[0]);
    // Rotated in the vault later than this machine knows of.
    Object.assign(map.tokens[NAMES[1]], { rotated_at: "2099-01-01T00:00:00Z", token_hash: "new" });
    writeFileSync(path, JSON.stringify(map));
    const dir = migrationDir(a.store());
    const vaultMap = { path, restored: null };
    handBackDeviceTokens(dir, vaultMap);
    const now = JSON.parse(readFileSync(path, "utf8")).tokens;
    expect(NAMES.map((name) => now[name].status)).toEqual(["revoked", "active"]);
    expect(now[NAMES[1]].token_hash).toBe("new");
    expect(removeDeviceTokens(dir, vaultMap)).toBe(`${device}.rolled-back`);
  });

  /** The state of a rollback in which both maps changed: `limits` stand in each by name. */
  function bothLimited(
    vaultLimits: Record<string, object>,
    deviceLimits: Record<string, object>,
    vaultVersion = 1,
  ) {
    const { a, device, materials } = minted();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    const path = join(a.vault, ".open-second-brain", "secrets", "mcp-tokens.json");
    const change = (file: string, limits: Record<string, object>, version: number): void => {
      const map = JSON.parse(readFileSync(file, "utf8"));
      for (const [name, members] of Object.entries(limits))
        Object.assign(map.tokens[name], members);
      // The changed vault map is not one the device copy came after.
      writeFileSync(file, `${JSON.stringify({ ...map, version })}\n\n`);
    };
    change(path, vaultLimits, vaultVersion);
    change(device, deviceLimits, 2);
    const before = readFileSync(path, "utf8");
    handBackDeviceTokens(migrationDir(a.store()), { path, restored: null });
    const text = readFileSync(path, "utf8");
    const answer = (index: number, now = Date.now()) =>
      custody.resolveAgentForTokenAt(path, materials[index]!, restrictToOwner, () => now);
    return { path, before, text, map: JSON.parse(text), answer };
  }

  test("a limit set on the device holds in the vault's changed map, in the version that says so", () => {
    const { map, answer } = bothLimited(
      {},
      { [NAMES[0]]: { access: "read", expires_at: "2099-01-01T00:00:00Z" } },
    );
    expect(map.version).toBe(2);
    expect(map.tokens[NAMES[0]]).toMatchObject({
      status: "active",
      access: "read",
      expires_at: "2099-01-01T00:00:00Z",
    });
    expect(Object.keys(map.tokens[NAMES[1]])).not.toContain("access");
    expect(answer(0)?.mayWrite).toBe(false);
    expect(answer(0, Date.parse("2099-01-01T00:00:00Z"))).toBeNull();
    expect(answer(1)?.mayWrite).toBe(true);
  });

  test("of two limits the narrower holds: reading, the earlier end, an end nobody can read", () => {
    const early = "2098-01-01T00:00:00Z";
    const late = "2099-01-01T00:00:00Z";
    const { map, answer } = bothLimited(
      { [NAMES[0]]: { access: "read", expires_at: late }, [NAMES[1]]: { expires_at: early } },
      { [NAMES[0]]: { expires_at: early }, [NAMES[1]]: { access: "admin", expires_at: late } },
      2,
    );
    expect([map.tokens[NAMES[0]].access, map.tokens[NAMES[0]].expires_at]).toEqual(["read", early]);
    expect(map.tokens[NAMES[1]].expires_at).toBe(early);
    expect([answer(0)?.mayWrite, answer(1)?.mayWrite]).toEqual([false, false]);
    fleet?.cleanup();
    const unreadable = bothLimited(
      { [NAMES[0]]: { expires_at: late } },
      { [NAMES[0]]: { expires_at: "someday" } },
      2,
    );
    expect(unreadable.answer(0)).toBeNull();
  });

  test("a limit of a token revoked on the device stays with it, so the map still counts as holding tokens", () => {
    const { path, map } = bothLimited(
      { [NAMES[1]]: { status: "revoked" } },
      { [NAMES[0]]: { access: "read", status: "revoked" } },
    );
    expect([map.version, map.tokens[NAMES[0]].status]).toEqual([2, "revoked"]);
    expect(custody.hasAnyAgentTokenAt(path, restrictToOwner)).toBe(true);
  });

  test("a revocation taken over into a map that held a limit in the first version leaves version 2", () => {
    const { map } = bothLimited(
      { [NAMES[1]]: { access: "read" } },
      { [NAMES[0]]: { status: "revoked" } },
    );
    expect([map.version, map.tokens[NAMES[0]].status]).toEqual([2, "revoked"]);
  });

  test("another token of the same name keeps its own limits, and a map with nothing to take keeps its bytes", () => {
    const { before, text } = bothLimited(
      { [NAMES[0]]: { created_at: "2020-01-01T00:00:00Z" } },
      { [NAMES[0]]: { access: "read" } },
    );
    expect(text).toBe(before);
  });

  test("when the rollback stops right after the switch was cleared", () => {
    const { a, device, materials } = minted();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    revoke(a, NAMES[0]);
    const afterSwitchCleared = (): never => {
      throw new Error("stopped");
    };
    expect(() => rollback(a.vault, { hooks: { afterSwitchCleared } })).toThrow("stopped");
    a.use();
    expect(accepted(a, materials)).toEqual([false, true]);
    expect(rollback(a.vault).device_tokens_aside).toBeNull();
    expect(accepted(a, materials)).toEqual([false, true]);
    expect(existsSync(device)).toBe(false);
  });
});

describe("a map of this device that is not the migration's copy", () => {
  const OTHER = '{"version":1,"tokens":{}}\n';

  /** A machine whose vault holds one token, with the place of its device map. */
  function minted(): { a: Machine; device: string; material: string } {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    rmSync(join(a.vault, ".open-second-brain", "secrets", "keyfile"));
    const { tokenMaterial: material } = mintAgentToken(
      a.vault,
      "mcp_token_one",
      "one",
      defaultConfigPath(),
      restrictToOwner,
    );
    return { a, device: deviceTokenStorePath(defaultConfigPath()), material };
  }

  /** Run `act` with `during` called right before the device map gets its name. */
  function atPlacing(device: string, during: () => void, act: () => void): void {
    const real = fs.linkSync;
    const spy = spyOn(fs, "linkSync").mockImplementation((from, to) => {
      if (String(to) === device) during();
      real(from, to);
    });
    try {
      act();
    } finally {
      spy.mockRestore();
    }
  }

  test("made after a migration stopped before its copy, stays on the device and out of the vault", () => {
    const { a, device, material } = minted();
    const real = fs.renameSync;
    const rename = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === device) throw new Error("stopped");
      real(from, to);
    });
    const stop = (): never => {
      throw new Error("no links here");
    };
    try {
      atPlacing(device, stop, () => expect(() => runMigration(a.vault, FAST)).toThrow("stopped"));
    } finally {
      rename.mockRestore();
    }
    a.use();
    writeFileSync(device, OTHER);
    const again = runMigration(a.vault, { ...FAST, resume: true });
    expect(again.device_tokens?.status).toBe("kept");
    rollback(a.vault);
    expect(readFileSync(device, "utf8")).toBe(OTHER);
    expect(
      resolveMcpToken(
        { protectToOwner: restrictToOwner, vault: a.vault, configPath: defaultConfigPath() },
        material,
      ),
    ).toMatchObject({ agent: "one" });
  });

  test("made with the same bytes while the copy is placed, is noted as found", () => {
    const { a, device } = minted();
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    const own = tokenStorePath(a.vault, restrictToOwner);
    atPlacing(
      device,
      () => copyFileSync(own, device),
      () =>
        expect(placeDeviceTokens(a.vault, defaultConfigPath(), dir, custody).status).toBe("same"),
    );
    expect(JSON.parse(readFileSync(join(dir, "device-tokens.json"), "utf8"))).toMatchObject({
      path: device,
      found: true,
    });
  });

  test("made while a cut one was set aside, is kept, and the one set aside is named", () => {
    const { a, device } = minted();
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    writeFileSync(device, '{"vers');
    atPlacing(
      device,
      () => writeFileSync(device, OTHER),
      () =>
        expect(placeDeviceTokens(a.vault, defaultConfigPath(), dir, custody)).toEqual({
          status: "kept",
          path: device,
          set_aside: `${device}.unreadable`,
        }),
    );
    expect(readFileSync(device, "utf8")).toBe(OTHER);
  });

  test("the refusal of the copy is reported before the folder that stays behind it", () => {
    const { a } = minted();
    const source = join(dirname(a.vault), "source.json");
    writeFileSync(source, "{}");
    const unprotected = Object.assign(() => false, { warn: () => {} });
    const { rmSync } = fs;
    const spy = spyOn(fs, "rmSync").mockImplementation((path, options) => {
      if (!String(path).includes(".place-")) rmSync(path, options);
    });
    let refusal: Error | undefined;
    try {
      createOwnerOnly(source, `${source}.copy`, unprotected as unknown as OwnerProtection);
    } catch (error) {
      refusal = error as Error;
    } finally {
      spy.mockRestore();
    }
    const [first, second, ...more] = refusal!.message.split("\n");
    expect(first).toContain("could not be restricted to the current user");
    expect(second).toContain("was not removed whole");
    expect(more).toEqual([]);
  });

  test("without the place of the token map is refused by its name and writes nothing", () => {
    const { a, device } = minted();
    const dir = join(dirname(a.vault), "migration");
    mkdirSync(dir);
    const partial = { ...custody, tokenStorePath: undefined };
    const held = existsSync(device);
    const place = () => placeDeviceTokens(a.vault, defaultConfigPath(), dir, partial as never);
    expect(place).toThrow(MissingOperationError);
    expect(place).toThrow(/tokenStorePath/);
    expect(readdirSync(dir)).toEqual([]);
    expect(existsSync(device)).toBe(held);
  });
});
