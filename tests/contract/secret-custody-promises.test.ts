/**
 * The six promises of the contract page of `core/brain/secrets`
 * (`docs/modules/core/brain/secrets.md`), each tested through the door
 * `src/core/brain/secrets/index.ts` with independently assembled
 * contexts: owner protection is the host restriction, the invocation is a
 * recording stand-in, the clock is fixed. A stored value is read only the
 * way the door gives it: a run that hands the resolved value to the
 * recording invocation. The read-only leg is proven through the
 * registered route as well, in `tests/cli/secret-custody-door.test.ts` and
 * in promise 1 below. Expected values are computed here and never read
 * back from the module. No credential, key or endpoint value appears:
 * every secret is assembled from parts.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import type { SecretContext } from "../../src/core/brain/secrets/index.ts";
import {
  ROTATION_GRACE_MS,
  SecretStoreLockedError,
  deviceTokenStorePath,
  exportSecretBundle,
  hasAnyAgentTokenAt,
  importSecretBundle,
  keyPath,
  listAgentTokens,
  listSecrets,
  lockSecretKeyfile,
  mintAgentToken,
  removeSecret,
  resolveAgentForTokenAt,
  revokeAgentToken,
  rotateAgentToken,
  runWithSecret,
  setSecret,
  storeLockedForThisProcess,
  tokenMapReadPath,
  tokenStorePath,
  unlockSecretKeyfile,
  unwrapSecretKeyfile,
} from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import {
  CANARY_VALUE,
  LATER,
  NOW,
  OTHER_PASSPHRASE,
  PASSPHRASE,
  adopted,
  auditActions,
  auditLines,
  cleanupFixtures,
  configPath,
  ctx,
  recorder,
  resetFixtures,
  seededCanary,
  store,
  stored,
  vault,
  verifyReadOnlyLookup,
} from "./secret-custody-fixtures.ts";

beforeEach(resetFixtures);

afterEach(cleanupFixtures);

describe("promise 1: owner-protected writes and read-only lookup", () => {
  test("set, list and rm keep identity checks, locking and metadata-only listing", () => {
    const dir = vault("p1");
    const meta = setSecret(
      dir,
      {
        name: "api-key",
        value: fakeCredential("sk-promise-", "alpha-6001"),
        envVar: "API_KEY",
        allow: ["curl *"],
        agent: "tester",
        now: NOW,
      },
      restrictToOwner,
    );
    expect(meta).toEqual({
      name: "api-key",
      env_var: "API_KEY",
      allow: ["curl *"],
      created_at: "2026-06-05T10:00:00Z",
      last_used_at: null,
    });
    const listed = listSecrets(dir, restrictToOwner);
    expect(listed.map((m) => m.name)).toEqual(["api-key"]);
    // Metadata only: no value and no ciphertext key material is listed.
    expect(JSON.stringify(listed)).not.toContain("alpha-6001");
    expect(existsSync(join(dir, ".open-second-brain", "secrets", "keyfile"))).toBe(true);
    expect(existsSync(join(dir, ".open-second-brain", "secrets", ".gitignore"))).toBe(true);
    // A second set under the same name keeps the creation time and audits the replacement.
    setSecret(
      dir,
      {
        name: "api-key",
        value: fakeCredential("sk-promise-", "beta-6002"),
        agent: "tester",
        now: LATER,
      },
      restrictToOwner,
    );
    expect(listSecrets(dir, restrictToOwner)[0]?.created_at).toBe("2026-06-05T10:00:00Z");
    expect(removeSecret(dir, "api-key", ctx(LATER), restrictToOwner)).toBe(true);
    expect(removeSecret(dir, "api-key", ctx(LATER), restrictToOwner)).toBe(false);
    expect(auditActions(dir)).toEqual(["secret_set", "secret_set", "secret_removed"]);
  });

  test("a legacy vault copy is adopted once, whole, and the vault copy stays", () => {
    const { vault: dir, legacy, relocated } = adopted();
    expect(existsSync(relocated)).toBe(false);
    expect(listSecrets(dir, restrictToOwner)).toEqual([]);
    expect(existsSync(relocated)).toBe(true);
    expect(existsSync(join(legacy, "keyfile"))).toBe(true);
    expect(readFileSync(join(relocated, "keyfile")).equals(Buffer.alloc(32, 7))).toBe(true);
    // The staging folder is gone and its name is not the process id.
    expect(readdirSync(join(relocated, "..")).filter((n) => n.includes(".adopt-"))).toEqual([]);
    // A second read adopts nothing: the folder is the mark.
    rmSync(join(legacy, "secrets.json"));
    expect(listSecrets(dir, restrictToOwner)).toEqual([]);
    expect(existsSync(join(relocated, "secrets.json"))).toBe(true);
    expect(readdirSync(join(relocated, "..")).filter((n) => n.includes(".adopt-"))).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an interrupted adoption leaves the original files and no partial directory; a retry adopts",
    () => {
      const { vault: dir, legacy, relocated } = adopted();
      chmodSync(join(legacy, "secrets.json"), 0o000);
      try {
        expect(() => keyPath(dir, restrictToOwner)).toThrow();
        expect(existsSync(relocated)).toBe(false);
        expect(existsSync(join(legacy, "keyfile"))).toBe(true);
        expect(readdirSync(join(legacy)).toSorted()).toEqual(["keyfile", "secrets.json"]);
      } finally {
        chmodSync(join(legacy, "secrets.json"), 0o600);
      }
      expect(keyPath(dir, restrictToOwner)).toBe(join(relocated, "keyfile"));
      expect(readFileSync(join(relocated, "keyfile")).equals(Buffer.alloc(32, 7))).toBe(true);
      expect(readdirSync(join(relocated, "..")).filter((n) => n.includes(".adopt"))).toEqual([]);
    },
  );

  test("read-only lookup through the routes neither stamps use nor audits an execution", async () => {
    const dir = vault("p1-readonly");
    const value = fakeCredential("sk-promise-", "alpha-6001");
    store("api-key", dir, { value });
    await verifyReadOnlyLookup(dir, "api-key", value);
  });

  test("the writer lock is released when the operation under it fails", () => {
    const dir = vault("lock-release");
    store("kept", dir);
    const file = join(dir, ".open-second-brain", "secrets", "secrets.json");
    const good = readFileSync(file, "utf8");
    writeFileSync(file, "{ not json");
    expect(() => store("second", dir)).toThrow(/JSON|corrupt/);
    writeFileSync(file, good);
    store("second", dir);
    expect(listSecrets(dir, restrictToOwner).map((m) => m.name)).toEqual(["kept", "second"]);
    expect(readdirSync(join(file, "..")).filter((n) => n.endsWith(".lock"))).toEqual([]);
  });
});

describe("promise 2: key transitions", () => {
  test("the first unlock wraps and verifies; a wrong offer keeps the keyfile byte-identical", () => {
    const dir = vault("p2");
    store("wrapped", dir);
    const kp = keyPath(dir, restrictToOwner);
    const raw = readFileSync(kp);
    expect(raw.length).toBe(32);
    unlockSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner);
    const envelope = readFileSync(kp, "utf8");
    expect(JSON.parse(envelope).version).toBe(1);
    expect(() => unlockSecretKeyfile(dir, OTHER_PASSPHRASE, ctx(), restrictToOwner)).toThrow(
      /passphrase/,
    );
    expect(readFileSync(kp, "utf8")).toBe(envelope);
    expect(auditActions(dir)).toEqual(["secret_set", "secret_unlocked"]);
    // Unwrap clears the held material with the wrap.
    unwrapSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner);
    expect(readFileSync(kp).equals(raw)).toBe(true);
    expect(storeLockedForThisProcess(dir, restrictToOwner)).toBe(false);
  });

  test("lock, a missing keyfile and a wrong unwrap keep their distinct refusals", async () => {
    const dir = vault("p2-refusals");
    store("one", dir);
    expect(() => lockSecretKeyfile(dir, ctx(), restrictToOwner)).toThrow(/nothing to lock/);
    expect(() => unwrapSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner)).toThrow(
      /nothing to unwrap/,
    );
    unlockSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner);
    expect(storeLockedForThisProcess(dir, restrictToOwner)).toBe(false);
    lockSecretKeyfile(dir, ctx(), restrictToOwner);
    expect(storeLockedForThisProcess(dir, restrictToOwner)).toBe(true);
    // A locked store refuses use while its metadata stays listable.
    expect(listSecrets(dir, restrictToOwner).map((m) => m.name)).toEqual(["one"]);
    expect(() => store("two", dir)).toThrow(SecretStoreLockedError);
    expect(() => unwrapSecretKeyfile(dir, OTHER_PASSPHRASE, ctx(), restrictToOwner)).toThrow(
      /passphrase/,
    );
    unwrapSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner);
    // A run on a store whose keyfile is gone refuses and starts nothing: the
    // exec path reads the key through the minting reader, as on the base, so
    // its refusal is the authentication failure of the stored value.
    // The read-only lookup's named refusal, which mints no keyfile, is the
    // resolver suite's row (`tests/core/secret-resolver.test.ts`).
    rmSync(keyPath(dir, restrictToOwner));
    const { requests, invoke } = recorder(
      () => "",
      () => "",
    );
    await expect(
      runWithSecret(dir, "one", ["tool", "read"], {
        agent: "tester",
        now: NOW,
        protectToOwner: restrictToOwner,
        invoke,
      }),
    ).rejects.toThrow(/unable to authenticate data/);
    expect(requests).toEqual([]);
    expect(listSecrets(dir, restrictToOwner).map((m) => m.name)).toEqual(["one"]);
  });

  test("a held key serves a read after unlock, and the lock ends it", async () => {
    const dir = vault("held");
    store("held", dir);
    unlockSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner);
    expect(await stored(dir, "held")).toBe(fakeCredential("promise-", "held", "-value-6001"));
    lockSecretKeyfile(dir, ctx(), restrictToOwner);
    await expect(stored(dir, "held")).rejects.toThrow(SecretStoreLockedError);
  });
});

describe("promise 3: only an allowed argv runs, and nothing leaks", () => {
  test("both streams are redacted, the status is preserved and the matched vector is the one invoked", async () => {
    const { requests, run } = seededCanary();
    const result = await run(["tool", "run", "--flag", "x y"]);
    expect(result).toEqual({
      exitCode: 7,
      stdout: "safe ***REDACTED***\n",
      stderr: "warn ***REDACTED***\n",
    });
    expect(requests).toEqual([
      { argv: ["tool", "run", "--flag", "x y"], name: "CUSTODY_CANARY", value: CANARY_VALUE },
    ]);
    expect(JSON.stringify(result)).not.toContain("CustodyCanary7042");
    const expectRedacted = (r: { stdout: string; stderr: string }) => {
      expect(r.stdout).toBe("safe ***REDACTED***\n");
      expect(r.stderr).toBe("warn ***REDACTED***\n");
      expect(JSON.stringify(r)).not.toContain("CustodyCanary7042");
    };
    expectRedacted(result);
    expect(() => expectRedacted({ stdout: "safe CustodyCanary7042\n", stderr: "" })).toThrow();
    expect(() => expectRedacted({ stdout: "", stderr: "warn CustodyCanary7042\n" })).toThrow();
  });

  test("a structural detection case is redacted with no literal supplied for it", async () => {
    const { dir, run } = seededCanary();
    const second = fakeCredential("password", "=", "SecondCanary7043");
    const { invoke } = recorder(
      () => `${second}\n`,
      () => "",
    );
    const context: SecretContext = {
      agent: "tester",
      now: NOW,
      protectToOwner: restrictToOwner,
      invoke,
    };
    const result = await runWithSecret(dir, "canary", ["tool", "echo"], context);
    const expectStructural = (r: { stdout: string; stderr: string }) => {
      expect(r.stdout).toBe("password=***REDACTED***\n");
      expect(r.stderr).toBe("");
      expect(JSON.stringify(r)).not.toContain("SecondCanary7043");
    };
    expectStructural(result);
    expect(() => expectStructural({ stdout: "password=SecondCanary7043\n", stderr: "" })).toThrow();
  });

  test("a denied argv starts nothing and records a scrubbed denial after resolution", async () => {
    const { dir, requests, run } = seededCanary();
    await expect(run(["tool", "run"])).rejects.toThrow(/allowlist/);
    await expect(run(["bash", "-c", "env"])).rejects.toThrow(/allowlist/);
    expect(requests).toEqual([]);
    const records = auditLines(dir).map(
      (l) => JSON.parse(l) as { action: string; ok: boolean; details: { command?: string } },
    );
    expect(records.map((r) => [r.action, r.ok])).toEqual([
      ["secret_set", true],
      ["secret_resolved_for_exec", true],
      ["secret_exec_denied", false],
      ["secret_resolved_for_exec", true],
      ["secret_exec_denied", false],
    ]);
    expect(records[2]!.details.command).toBe("tool run");
    expect(records[4]!.details.command).toBe("bash -c env");
  });

  test("usage, resolution and decision order is kept, and a locked store refuses before the allowlist", async () => {
    const { dir, requests, run } = seededCanary();
    await expect(run([])).rejects.toThrow(/a command is required/);
    await expect(
      runWithSecret(dir, "absent", ["tool", "echo"], {
        agent: "tester",
        now: NOW,
        protectToOwner: restrictToOwner,
        invoke: recorder(
          () => "",
          () => "",
        ).invoke,
      }),
    ).rejects.toThrow(/unknown secret/);
    expect(requests).toEqual([]);
    expect(auditActions(dir)).toEqual(["secret_set"]);
    unlockSecretKeyfile(dir, PASSPHRASE, ctx(), restrictToOwner);
    lockSecretKeyfile(dir, ctx(), restrictToOwner);
    await expect(run(["tool", "echo"])).rejects.toThrow(SecretStoreLockedError);
    expect(requests).toEqual([]);
  });

  test("an absent invocation or owner protection refuses before any record", async () => {
    const { dir, run } = seededCanary();
    const auditBefore = auditLines(dir);
    await expect(
      runWithSecret(dir, "canary", ["tool", "echo"], {
        agent: "tester",
        now: NOW,
        protectToOwner: restrictToOwner,
      } as unknown as SecretContext),
    ).rejects.toThrow(/invocation/);
    await expect(
      runWithSecret(dir, "canary", ["tool", "echo"], {
        agent: "tester",
        now: NOW,
        invoke: recorder(
          () => "",
          () => "",
        ).invoke,
      } as unknown as SecretContext),
    ).rejects.toThrow(/owner protection is required/);
    expect(auditLines(dir)).toEqual(auditBefore);
  });
});

describe("promise 4: bundles", () => {
  const VALUE_A = fakeCredential("sk-bundle-", "alpha-7001");
  const VALUE_B = fakeCredential("tok-bundle-", "beta-7002");

  function source(): string {
    const dir = vault("source");
    setSecret(
      dir,
      {
        name: "alpha-key",
        value: VALUE_A,
        envVar: "ALPHA_KEY",
        allow: ["curl *"],
        agent: "tester",
        now: NOW,
      },
      restrictToOwner,
    );
    setSecret(
      dir,
      { name: "beta-key", value: VALUE_B, allow: ["tool *"], agent: "tester", now: NOW },
      restrictToOwner,
    );
    return dir;
  }

  test("a round trip preserves the authorized entries and their usable values", async () => {
    const dir = source();
    const target = vault("target");
    const bundle = exportSecretBundle(dir, PASSPHRASE, ctx(), restrictToOwner);
    expect(JSON.stringify(bundle)).not.toContain("alpha-7001");
    expect(JSON.stringify(bundle)).not.toContain(PASSPHRASE);
    const result = importSecretBundle(
      target,
      bundle,
      { passphrase: PASSPHRASE, replace: false, confirm: true, agent: "tester", now: LATER },
      restrictToOwner,
    );
    expect(result).toEqual({ imported: ["alpha-key", "beta-key"], replaced: [], refused: [] });
    const restored = listSecrets(target, restrictToOwner);
    expect(restored.map((m) => [m.name, m.env_var, m.allow])).toEqual([
      ["alpha-key", "ALPHA_KEY", ["curl *"]],
      ["beta-key", "BETA_KEY", ["tool *"]],
    ]);
    expect(await stored(target, "alpha-key", ["curl", "example.invalid"])).toBe(VALUE_A);
    expect(await stored(target, "beta-key")).toBe(VALUE_B);
  });

  test("authentication, identifier and collision failures publish no entry", async () => {
    const dir = source();
    const target = vault("target-refused");
    const bundle = exportSecretBundle(dir, PASSPHRASE, ctx(), restrictToOwner);
    const importIt = (b: unknown, passphrase = PASSPHRASE, replace = false) =>
      importSecretBundle(
        target,
        b,
        { passphrase, replace, confirm: true, agent: "tester", now: LATER },
        restrictToOwner,
      );
    expect(() => importIt(bundle, OTHER_PASSPHRASE)).toThrow(/passphrase/);
    const edited = JSON.parse(JSON.stringify(bundle)) as {
      entries: Record<string, { allow: string[] }>;
    };
    edited.entries["alpha-key"]!.allow = ["curl * "];
    expect(() => importIt(edited)).toThrow();
    const renamed = JSON.parse(JSON.stringify(bundle)) as { entries: Record<string, unknown> };
    renamed.entries["Not A Name"] = renamed.entries["alpha-key"];
    delete renamed.entries["alpha-key"];
    expect(() => importIt(renamed)).toThrow(/entry/);
    expect(listSecrets(target, restrictToOwner)).toEqual([]);
    store("beta-key", target, { value: "operator-value-7003" });
    expect(() => importIt(bundle)).toThrow(/already/);
    expect(listSecrets(target, restrictToOwner).map((m) => m.name)).toEqual(["beta-key"]);
    // Nothing of the bundle was published: alpha resolves nowhere, beta is still the operator's.
    await expect(stored(target, "alpha-key")).rejects.toThrow(/unknown secret/);
    expect(await stored(target, "beta-key")).toBe("operator-value-7003");
    const replaced = importIt(bundle, PASSPHRASE, true);
    expect(replaced.replaced).toEqual(["beta-key"]);
    expect(await stored(target, "alpha-key", ["curl", "example.invalid"])).toBe(VALUE_A);
    expect(await stored(target, "beta-key")).toBe(VALUE_B);
  });
});

describe("promise 5: token readers follow publication", () => {
  let config = "";
  beforeEach(() => {
    config = configPath();
  });

  function minted(dir: string, name = "mcp_token_bob") {
    return mintAgentToken(dir, name, "bob", config, restrictToOwner);
  }

  test("only active or still eligible previous material authenticates; the grace boundary is exact", () => {
    const dir = vault("tokens");
    const first = minted(dir);
    const path = tokenStorePath(dir, restrictToOwner);
    let now = Date.parse(NOW.toISOString()) + 60_000;
    const clock = () => now;
    expect(resolveAgentForTokenAt(path, first.tokenMaterial, restrictToOwner, clock)).toEqual({
      agent: "bob",
      name: "mcp_token_bob",
      mayWrite: true,
    });
    expect(
      resolveAgentForTokenAt(path, "nobody-" + first.tokenMaterial, restrictToOwner, clock),
    ).toBeNull();
    expect(resolveAgentForTokenAt(path, "", restrictToOwner, clock)).toBeNull();
    const second = rotateAgentToken(dir, "mcp_token_bob", config, restrictToOwner);
    const rotatedAt = Date.parse(second.record.rotated_at!);
    now = rotatedAt;
    expect(resolveAgentForTokenAt(path, second.tokenMaterial, restrictToOwner, clock)?.agent).toBe(
      "bob",
    );
    expect(resolveAgentForTokenAt(path, first.tokenMaterial, restrictToOwner, clock)?.agent).toBe(
      "bob",
    );
    now = rotatedAt + ROTATION_GRACE_MS - 1;
    expect(resolveAgentForTokenAt(path, first.tokenMaterial, restrictToOwner, clock)?.agent).toBe(
      "bob",
    );
    now = rotatedAt + ROTATION_GRACE_MS;
    expect(resolveAgentForTokenAt(path, first.tokenMaterial, restrictToOwner, clock)).toBeNull();
    expect(resolveAgentForTokenAt(path, second.tokenMaterial, restrictToOwner, clock)?.agent).toBe(
      "bob",
    );
  });

  test("revocation ends both generations, with a warm index", () => {
    const dir = vault("revoke");
    const first = minted(dir);
    const second = rotateAgentToken(dir, "mcp_token_bob", config, restrictToOwner);
    const path = tokenStorePath(dir, restrictToOwner);
    const clock = () => Date.now();
    expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(true);
    expect(revokeAgentToken(dir, "mcp_token_bob", config, restrictToOwner)).toBe(true);
    expect(resolveAgentForTokenAt(path, first.tokenMaterial, restrictToOwner, clock)).toBeNull();
    expect(resolveAgentForTokenAt(path, second.tokenMaterial, restrictToOwner, clock)).toBeNull();
    // The map still counts as holding a token: what requires one keeps requiring it.
    expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(true);
    expect(listAgentTokens(dir, config, restrictToOwner)[0]?.status).toBe("revoked");
  });

  test("a reader follows the writer's map: the vault map unswitched, the device map with no vault", () => {
    const dir = vault("switched");
    const { tokenMaterial } = minted(dir, "mcp_token_carol");
    const device = deviceTokenStorePath(config);
    const vaultMap = tokenStorePath(dir, restrictToOwner);
    // No device map yet: a reader without a vault has no map, the vault's reader its own.
    expect(existsSync(device)).toBe(false);
    expect(tokenMapReadPath(null, config, restrictToOwner)).toBeNull();
    expect(tokenMapReadPath(dir, config, restrictToOwner)).toBe(vaultMap);
    expect(resolveAgentForTokenAt(vaultMap, tokenMaterial, restrictToOwner, Date.now)?.agent).toBe(
      "bob",
    );
    mkdirSync(join(device, ".."), { recursive: true });
    writeFileSync(
      device,
      JSON.stringify({
        version: 1,
        tokens: {
          mcp_token_dan: {
            name: "mcp_token_dan",
            agent: "dan",
            status: "active",
            token_hash: "0".repeat(64),
            token_prefix: "o2bt_dan",
            created_at: NOW.toISOString(),
          },
        },
      }) + "\n",
    );
    // The device map answers for the reader without a vault, and only it:
    // the vault's material does not authenticate there. An unswitched
    // vault keeps reading its own map.
    expect(tokenMapReadPath(null, config, restrictToOwner)).toBe(device);
    expect(tokenMapReadPath(dir, config, restrictToOwner)).toBe(vaultMap);
    expect(resolveAgentForTokenAt(device, tokenMaterial, restrictToOwner, Date.now)).toBeNull();
    expect(hasAnyAgentTokenAt(device, restrictToOwner)).toBe(true);
  });
});

describe("promise 6: Vaults do not affect each other", () => {
  test("two vaults in one process isolate keys, metadata, indexes and decisions through both holders", async () => {
    const config = configPath();
    const left = vault("left");
    const right = vault("right");
    const leftValue = fakeCredential("left-", "value-8001");
    const rightValue = fakeCredential("right-", "value-8002");
    const { requests, invoke } = recorder(
      (value) => `${value}\n`,
      () => "",
    );
    const run = (dir: string, now: Date = NOW) => {
      const context: SecretContext = {
        agent: "tester",
        now,
        protectToOwner: restrictToOwner,
        invoke,
      };
      return runWithSecret(dir, "shared-name", ["tool", "echo"], context);
    };
    // Interleaved: set, unlock, run, rotation.
    setSecret(
      left,
      {
        name: "shared-name",
        value: leftValue,
        envVar: "SHARED",
        allow: ["tool *"],
        agent: "tester",
        now: NOW,
      },
      restrictToOwner,
    );
    setSecret(
      right,
      {
        name: "shared-name",
        value: rightValue,
        envVar: "SHARED",
        allow: ["other *"],
        agent: "tester",
        now: NOW,
      },
      restrictToOwner,
    );
    unlockSecretKeyfile(left, PASSPHRASE, ctx(), restrictToOwner);
    expect(storeLockedForThisProcess(left, restrictToOwner)).toBe(false);
    expect(storeLockedForThisProcess(right, restrictToOwner)).toBe(false);
    expect((await run(left)).stdout).toBe("***REDACTED***\n");
    expect(requests[0]?.value).toBe(leftValue);
    await expect(run(right)).rejects.toThrow(/allowlist/);
    expect(requests).toHaveLength(1);
    const leftToken = mintAgentToken(left, "mcp_token_left", "left", config, restrictToOwner);
    const rightToken = mintAgentToken(right, "mcp_token_left", "right", config, restrictToOwner);
    expect(
      resolveAgentForTokenAt(
        tokenStorePath(left, restrictToOwner),
        leftToken.tokenMaterial,
        restrictToOwner,
        Date.now,
      )?.agent,
    ).toBe("left");
    expect(
      resolveAgentForTokenAt(
        tokenStorePath(right, restrictToOwner),
        rightToken.tokenMaterial,
        restrictToOwner,
        Date.now,
      )?.agent,
    ).toBe("right");
    expect(
      resolveAgentForTokenAt(
        tokenStorePath(right, restrictToOwner),
        leftToken.tokenMaterial,
        restrictToOwner,
        Date.now,
      ),
    ).toBeNull();
    // Locking one store leaves the other usable; each list stays its own.
    lockSecretKeyfile(left, ctx(), restrictToOwner);
    expect(storeLockedForThisProcess(left, restrictToOwner)).toBe(true);
    expect(storeLockedForThisProcess(right, restrictToOwner)).toBe(false);
    expect(listSecrets(left, restrictToOwner).map((m) => m.name)).toEqual(["shared-name"]);
    await expect(
      runWithSecret(left, "shared-name", ["tool", "echo"], {
        agent: "tester",
        now: NOW,
        protectToOwner: restrictToOwner,
        invoke,
      }),
    ).rejects.toThrow(SecretStoreLockedError);
    expect(storeLockedForThisProcess(right, restrictToOwner)).toBe(false);
    expect(auditActions(left)).toContain("secret_set");
    expect(auditActions(right)).toContain("secret_set");
    expect(auditActions(left).filter((a) => a.startsWith("mcp_token"))).toEqual([
      "mcp_token_minted",
    ]);
    // Independent readers of the same files see each other's writes.
    const reader = vault("reader");
    setSecret(
      reader,
      { name: "seen", value: "reader-value-8003", agent: "tester", now: NOW },
      restrictToOwner,
    );
    const secondRead = listSecrets(reader, restrictToOwner);
    setSecret(
      reader,
      { name: "later", value: "reader-value-8004", agent: "tester", now: NOW },
      restrictToOwner,
    );
    expect(listSecrets(reader, restrictToOwner).map((m) => m.name)).toEqual(["later", "seen"]);
    expect(secondRead.map((m) => m.name)).toEqual(["seen"]);
    // Cleanup: both stores end locked, including after the failure above.
    unlockSecretKeyfile(left, PASSPHRASE, ctx(), restrictToOwner);
    unlockSecretKeyfile(right, PASSPHRASE, ctx(), restrictToOwner);
    lockSecretKeyfile(left, ctx(), restrictToOwner);
    lockSecretKeyfile(right, ctx(), restrictToOwner);
    expect([
      storeLockedForThisProcess(left, restrictToOwner),
      storeLockedForThisProcess(right, restrictToOwner),
    ]).toEqual([true, true]);
  });

  test("an offer consumed by one keyfile unlocks no other", async () => {
    const one = vault("offer-one");
    const two = vault("offer-two");
    store("one", one);
    store("one", two);
    unlockSecretKeyfile(one, PASSPHRASE, ctx(), restrictToOwner);
    lockSecretKeyfile(one, ctx(), restrictToOwner);
    unlockSecretKeyfile(two, PASSPHRASE, ctx(), restrictToOwner);
    lockSecretKeyfile(two, ctx(), restrictToOwner);
    // The offer is read once per process: the first key operation on `one` takes it.
    process.env["OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE"] = PASSPHRASE;
    try {
      expect(storeLockedForThisProcess(one, restrictToOwner)).toBe(true);
      // A metadata-only read takes no key and consumes no offer.
      expect(listSecrets(one, restrictToOwner).map((m) => m.name)).toEqual(["one"]);
      expect(process.env["OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE"]).toBe(PASSPHRASE);
      // The first key operation is on `one`: it takes the offer and unlocks `one` alone.
      expect(await stored(one, "one")).toBe(fakeCredential("promise-", "one", "-value-6001"));
      expect(storeLockedForThisProcess(one, restrictToOwner)).toBe(false);
      expect(storeLockedForThisProcess(two, restrictToOwner)).toBe(true);
      expect(() => store("two", two)).toThrow(SecretStoreLockedError);
      expect(process.env["OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE"]).toBeUndefined();
    } finally {
      delete process.env["OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE"];
      lockSecretKeyfile(one, ctx(), restrictToOwner);
      lockSecretKeyfile(two, ctx(), restrictToOwner);
    }
    expect([
      storeLockedForThisProcess(one, restrictToOwner),
      storeLockedForThisProcess(two, restrictToOwner),
    ]).toEqual([true, true]);
  });
});
