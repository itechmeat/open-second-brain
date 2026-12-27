/**
 * The owner-protection interface every custody entry point receives
 * (cut-remaining-cycles group 2): an absent protection refuses by name
 * before any write, and the protection supplied by the caller is the
 * one the custody files invoke, with the directory and file kinds the
 * modes and the Windows ACL both key on.
 *
 * `OwnerProtection` is branded so that production code can only supply
 * the host restriction; the stand-ins below take the brand by a cast,
 * which only tests may do (`owner-protection-census.test.ts`).
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import * as signing from "../../../../src/core/audit/attestation/signing.ts";
import * as bundle from "../../../../src/core/brain/secrets/bundle.ts";
import * as crypto from "../../../../src/core/brain/secrets/crypto.ts";
import * as envelope from "../../../../src/core/brain/secrets/envelope.ts";
import * as exec from "../../../../src/core/brain/secrets/exec.ts";
import * as ownerCopy from "../../../../src/core/brain/secrets/owner-copy.ts";
import { requireOwnerProtection } from "../../../../src/core/paths/index.ts";
import type { OwnerProtection, OwnerRestriction } from "../../../../src/core/paths/index.ts";
import * as store from "../../../../src/core/brain/secrets/store.ts";
import {
  keyPath,
  listSecrets,
  secretsDir,
  setSecret,
} from "../../../../src/core/brain/secrets/store.ts";
import * as syncExposure from "../../../../src/core/brain/secrets/sync-exposure.ts";
import * as tokenStore from "../../../../src/core/brain/secrets/token-store.ts";
import * as config from "../../../../src/core/config.ts";
import * as search from "../../../../src/core/search/search-config.ts";
import * as resolver from "../../../../src/core/brain/secrets/secret-resolver.ts";
import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

const NOW = new Date("2026-06-05T10:00:00Z");
const CTX = { agent: "tester", now: NOW };

/** A stand-in restriction, branded the way only tests may brand one. */
function stand(restriction: OwnerRestriction): OwnerProtection {
  return Object.assign((...args: Parameters<OwnerRestriction>) => restriction(...args), {
    warn: () => {},
  }) as unknown as OwnerProtection;
}

/** A protection that restricts nothing and reports success. */
const allowAll = stand(() => true);

/** The value an entry receives when its caller supplies no protection. */
const ABSENT = undefined as never;

let vault: string;
let xdgRoot: string;
let storeRoot: string;
const savedXdg = new Map<string, string | undefined>();

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-owner-protection-"));
  xdgRoot = mkdtempSync(join(tmpdir(), "o2b-owner-protection-xdg-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  // The three per-user roots an entry reaches through the running process,
  // private to each test: the snapshot below compares them entry by entry,
  // and a whole-suite run fills the shared roots of the preload with the
  // files of earlier files, a walk that outgrew the time budget of the test.
  // Every entry resolves them when it runs, so a write lands in these roots.
  for (const key of ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
    savedXdg.set(key, process.env[key]);
    const dir = join(xdgRoot, key.toLowerCase());
    mkdirSync(dir);
    process.env[key] = dir;
  }
  // The store root is the one root an entry could create in that no
  // per-user variable names: the preload points it at a folder that does
  // not exist, beside the per-user roots rather than below one of them.
  const root = process.env[STORE_ROOT_ENV];
  if (root === undefined) throw new Error("the preload names no store root");
  storeRoot = root;
});

afterEach(() => {
  for (const [key, value] of savedXdg) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedXdg.clear();
  rmSync(vault, { recursive: true, force: true });
  rmSync(xdgRoot, { recursive: true, force: true });
});

describe("requireOwnerProtection", () => {
  test("an absent protection refuses by name", () => {
    expect(() => requireOwnerProtection(undefined)).toThrow(/owner protection is required/);
  });

  test("a plain function without the warning channel neither type-checks nor passes", () => {
    const plain: OwnerRestriction = () => true;
    // @ts-expect-error a plain function carries no brand
    expect(() => requireOwnerProtection(plain)).toThrow(/owner protection is required/);
  });

  test("a warning channel without the brand is refused by the types alone", () => {
    // @ts-expect-error a warning channel alone is no brand
    const unbranded: OwnerProtection = Object.assign(() => true, { warn: () => {} });
    // The brand has no run-time value, so the check sees the channel only.
    expect(requireOwnerProtection(unbranded)).toBe(unbranded);
  });

  test("a supplied protection is returned as itself", () => {
    expect(requireOwnerProtection(allowAll)).toBe(allowAll);
  });
});

/**
 * `dir` itself, then every path below it, relative to it; empty when `dir`
 * does not exist, so a root an entry creates empty differs from one absent.
 */
function treeOf(dir: string | undefined): string[] {
  if (dir === undefined || !existsSync(dir)) return [];
  return [".", ...(readdirSync(dir, { recursive: true }) as string[]).map(String).toSorted()];
}

/**
 * The trees a custody entry could write to: the vault (the config path
 * handed to the entries lies inside it), the three per-user roots and the
 * store root. No entry derives a path below any other root.
 */
function writableTrees(): Record<string, string[]> {
  return {
    vault: treeOf(vault),
    state: treeOf(process.env["XDG_STATE_HOME"]),
    config: treeOf(process.env["XDG_CONFIG_HOME"]),
    data: treeOf(process.env["XDG_DATA_HOME"]),
    store: treeOf(storeRoot),
  };
}

type Entry = readonly [name: string, run: (vault: string, configPath: string) => unknown];

/**
 * Every exported custody entry that takes the protection, each called
 * with it absent. The completeness test below holds this table to the
 * entries that call `requireOwnerProtection`, directly or through an
 * entry of the same module that does.
 */
const ENTRIES: ReadonlyArray<Entry> = [
  ["store.secretsDir", (v) => store.secretsDir(v, ABSENT)],
  ["store.keyPath", (v) => store.keyPath(v, ABSENT)],
  ["store.tokenStorePath", (v) => store.tokenStorePath(v, ABSENT)],
  ["store.withSecretsLock", (v) => store.withSecretsLock(v, () => 0, ABSENT)],
  ["store.setSecret", (v) => store.setSecret(v, { name: "embed-key", value: "v", ...CTX }, ABSENT)],
  ["store.listSecrets", (v) => store.listSecrets(v, ABSENT)],
  ["store.listSecretsHere", (v) => store.listSecretsHere(v, ABSENT)],
  ["store.confirmSecret", (v) => store.confirmSecret(v, "embed-key", CTX, ABSENT)],
  [
    "store.storeConfirmed",
    (v) => store.storeConfirmed(v, { version: 1, secrets: {} } as never, [], CTX.now, ABSENT),
  ],
  ["store.admitUnconfirmed", (v) => store.admitUnconfirmed(v, CTX.now, ABSENT)],
  ["store.removeSecret", (v) => store.removeSecret(v, "embed-key", CTX, ABSENT)],
  ["store.startableSecret", (v) => store.startableSecret(v, "embed-key", CTX, ABSENT)],
  ["store.resolveSecretForExec", (v) => store.resolveSecretForExec(v, "embed-key", CTX, ABSENT)],
  ["store.resolveSecretReadOnly", (v) => store.resolveSecretReadOnly(v, "embed-key", ABSENT)],
  ["store.unlockSecretKeyfile", (v) => store.unlockSecretKeyfile(v, "pass", CTX, ABSENT)],
  ["store.lockSecretKeyfile", (v) => store.lockSecretKeyfile(v, CTX, ABSENT)],
  ["store.storeLockedForThisProcess", (v) => store.storeLockedForThisProcess(v, ABSENT)],
  ["store.unwrapSecretKeyfile", (v) => store.unwrapSecretKeyfile(v, "pass", CTX, ABSENT)],
  ["store.custodyTargets", (v) => store.custodyTargets(v, ABSENT)],
  ["store.readStore", (v) => store.readStore(v, ABSENT)],
  ["store.writeStore", (v) => store.writeStore(v, { version: 1, secrets: {} } as never, ABSENT)],
  ["crypto.loadOrCreateKey", (v) => crypto.loadOrCreateKey(join(v, "keys", "secret.key"), ABSENT)],
  [
    "envelope.wrapKeyfile",
    (v) => envelope.wrapKeyfile(join(v, "keys", "secret.key"), "pass", Buffer.alloc(32), ABSENT),
  ],
  [
    "exec.requireStartableSecret",
    (v) =>
      exec.requireStartableSecret(v, "embed-key", ["true"], { ...CTX, protectToOwner: ABSENT }),
  ],
  [
    "exec.runWithSecret",
    (v) =>
      exec.runWithSecret(v, "embed-key", ["true"], {
        ...CTX,
        protectToOwner: ABSENT,
        invoke: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
      }),
  ],
  ["bundle.exportSecretBundle", (v) => bundle.exportSecretBundle(v, "pass", CTX, ABSENT)],
  [
    "bundle.importSecretBundle",
    (v) => bundle.importSecretBundle(v, {}, { passphrase: "pass", replace: false, ...CTX }, ABSENT),
  ],
  ["tokenStore.tokenMapReadPath", (v, c) => tokenStore.tokenMapReadPath(v, c, ABSENT)],
  ["tokenStore.mintAgentToken", (v, c) => tokenStore.mintAgentToken(v, "t", "tester", c, ABSENT)],
  ["tokenStore.rotateAgentToken", (v, c) => tokenStore.rotateAgentToken(v, "t", c, ABSENT)],
  ["tokenStore.limitAgentToken", (v, c) => tokenStore.limitAgentToken(v, "t", {}, c, ABSENT)],
  [
    "tokenStore.hasLimitedAgentTokenAt",
    (v) => tokenStore.hasLimitedAgentTokenAt(join(v, "t.json"), ABSENT),
  ],
  ["tokenStore.revokeAgentToken", (v, c) => tokenStore.revokeAgentToken(v, "t", c, ABSENT)],
  ["tokenStore.listAgentTokens", (v, c) => tokenStore.listAgentTokens(v, c, ABSENT)],
  ["tokenStore.listAgentTokensAt", (v) => tokenStore.listAgentTokensAt(join(v, "t.json"), ABSENT)],
  ["tokenStore.hasAnyAgentToken", (v, c) => tokenStore.hasAnyAgentToken(v, c, ABSENT)],
  [
    "tokenStore.hasAnyAgentTokenAt",
    (v) => tokenStore.hasAnyAgentTokenAt(join(v, "t.json"), ABSENT),
  ],
  [
    "tokenStore.resolveAgentForToken",
    (v, c) => tokenStore.resolveAgentForToken(v, "x", c, ABSENT, Date.now),
  ],
  [
    "tokenStore.resolveAgentForTokenAt",
    (v) => tokenStore.resolveAgentForTokenAt(join(v, "t.json"), "x", ABSENT, Date.now),
  ],
  ["syncExposure.secretsSyncExposure", (v) => syncExposure.secretsSyncExposure(v, ABSENT)],
  ["ownerCopy.ensureOwnerOnlyRoot", (v) => ownerCopy.ensureOwnerOnlyRoot(join(v, "copy"), ABSENT)],
  [
    "ownerCopy.copyOwnerOnly",
    (v) =>
      ownerCopy.copyOwnerOnly(join(v, "source"), join(v, "copy", "file"), join(v, "copy"), ABSENT),
  ],
  [
    "signing.generateAttestationKeypair",
    (v) => signing.generateAttestationKeypair(v, { protectToOwner: ABSENT }),
  ],
  [
    "signing.signAttestationRecord",
    (v) => signing.signAttestationRecord({} as never, v, { protectToOwner: ABSENT }),
  ],
  ["resolver.secretProvider", (v) => resolver.secretProvider(v, ABSENT)],
  [
    "resolver.resolveNamedSecret",
    (v) => resolver.resolveNamedSecret(v, "$secret:embed-key", ABSENT),
  ],
  ["resolver.resolveMergedValue", (v) => resolver.resolveMergedValue(v, {}, "KEY", ABSENT)],
  ["resolver.namedSecretAvailable", (v) => resolver.namedSecretAvailable(v, "embed-key", ABSENT)],
  [
    "resolver.listNamedSecretAvailability",
    (v) => resolver.listNamedSecretAvailability(v, {}, ABSENT),
  ],
  ["resolver.resolvedSecretLiterals", (v) => resolver.resolvedSecretLiterals(v, {}, ABSENT)],
  ["config.resolveInstallationSecret", (v, c) => config.resolveInstallationSecret(c, v, ABSENT)],
  ["config.resolveTelegramBotToken", (v, c) => config.resolveTelegramBotToken(c, v, ABSENT)],
  ["config.vaultStoreReference", (v, c) => config.vaultStoreReference(v, c, ABSENT)],
  [
    "search.resolveSearchConfig",
    (v, c) =>
      search.resolveSearchConfig({
        searchOperations,
        vault: v,
        configPath: c,
        protectToOwner: ABSENT,
        platformDirsEnv: {} as never,
      }),
  ],
];

/** What `run` threw or rejected with, or `null` when it completed. */
async function refusalOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
}

describe("custody entries without a protection", () => {
  test("every entry refuses by name and creates no file or directory", async () => {
    const configPath = join(vault, "absent-config.json");
    const failures: string[] = [];
    for (const [name, run] of ENTRIES) {
      const before = writableTrees();
      // oxlint-disable-next-line no-await-in-loop -- each entry is measured against the trees the previous one left
      const error = await refusalOf(() => run(vault, configPath));
      const message = error instanceof Error ? error.message : String(error);
      if (!/owner protection is required/.test(message)) {
        failures.push(`${name}: ${error === null ? "completed" : message}`);
      }
      const after = writableTrees();
      if (JSON.stringify(after) !== JSON.stringify(before)) failures.push(`${name}: wrote a path`);
    }
    expect(failures).toEqual([]);
  });

  test("the table names every exported entry that refuses an absent protection", () => {
    const modules: Record<string, Record<string, unknown>> = {
      store,
      crypto,
      envelope,
      exec,
      bundle,
      tokenStore,
      syncExposure,
      ownerCopy,
      signing,
      resolver,
      config,
      search,
    };
    const listed = new Set(ENTRIES.map(([name]) => name));
    const missing: string[] = [];
    for (const [module, exports] of Object.entries(modules)) {
      const functions = Object.entries(exports).filter(
        (entry): entry is [string, (...args: never[]) => unknown] => typeof entry[1] === "function",
      );
      // An entry refuses when it calls the check itself or forwards to an
      // entry of the same module that refuses (a fixed point over calls).
      const refusing = new Set<string>();
      let grew = true;
      while (grew) {
        grew = false;
        for (const [name, value] of functions) {
          if (refusing.has(name)) continue;
          const text = String(value);
          const forwards = [...refusing].some((callee) =>
            new RegExp(`(?<![\\w.$])${callee}\\(`).test(text),
          );
          if (text.includes("requireOwnerProtection(") || forwards) {
            refusing.add(name);
            grew = true;
          }
        }
      }
      for (const name of refusing) {
        if (!listed.has(`${module}.${name}`)) missing.push(`${module}.${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("the supplied protection is the one invoked", () => {
  test("a recording protection sees the directory call for a fresh vault", () => {
    const calls: Array<{ path: string; kind: string }> = [];
    const recorder = stand((path, kind) => {
      calls.push({ path, kind });
      return true;
    });
    setSecret(vault, { name: "embed-key", value: "v", agent: "tester", now: NOW }, recorder);
    expect(calls.some((call) => call.kind === "directory")).toBe(true);
    expect(calls.some((call) => call.kind === "file")).toBe(true);
  });
});

/**
 * The Windows path through the supplied interface: `set` asks every
 * custody target and refuses when one cannot be restricted, while `list`
 * keeps running on a failed restriction (the host protection has already
 * warned on stderr). Windows only, like the ACL tests in `owner-acl.test.ts`:
 * the branch keys on the real platform.
 */
describe.skipIf(!IS_WINDOWS)("the Windows protection path through the supplied interface", () => {
  test("set asks every custody target and refuses when one cannot be restricted", () => {
    const asked: Array<{ path: string; kind: string }> = [];
    const failing = stand((path, kind) => {
      asked.push({ path, kind });
      return kind !== "directory";
    });
    expect(() =>
      setSecret(vault, { name: "embed-key", value: "v", agent: "tester", now: NOW }, failing),
    ).toThrow(/could not be restricted to the current user .*resolve the icacls warning above/);
    expect(asked).toContainEqual({ path: secretsDir(vault, failing), kind: "directory" });
    expect(asked).toContainEqual({ path: keyPath(vault, failing), kind: "file" });
    expect(listSecrets(vault, allowAll)).toEqual([]);
  });

  test("list keeps running when a restriction fails", () => {
    setSecret(vault, { name: "embed-key", value: "v", agent: "tester", now: NOW }, allowAll);
    expect(
      listSecrets(
        vault,
        stand(() => false),
      ).map((meta) => meta.name),
    ).toEqual(["embed-key"]);
  });
});

describe("a new token map that cannot be restricted", () => {
  const configPath = (): string => join(xdgRoot, "config.yaml");
  /** Restricts all but the new token map. */
  const failing = stand((path) => !basename(path).startsWith("mcp-tokens.json."));
  const material = (name: string): string =>
    tokenStore.mintAgentToken(vault, name, "agent-a", configPath(), allowAll).tokenMaterial;
  const resolves = (token: string): boolean =>
    tokenStore.resolveAgentForToken(vault, token, configPath(), allowAll, Date.now) !== null;

  test("stops a mint and a rotation, and the map stays as it was", () => {
    const token = material("mcp_token_one");
    const map = store.tokenStorePath(vault, allowAll);
    const before = readFileSync(map, "utf8");
    for (const write of [
      () => tokenStore.mintAgentToken(vault, "mcp_token_two", "agent-b", configPath(), failing),
      () => tokenStore.rotateAgentToken(vault, "mcp_token_one", configPath(), failing),
    ]) {
      expect(write).toThrow(/could not be restricted/);
    }
    expect(readFileSync(map, "utf8")).toBe(before);
    expect(existsSync(`${map}.tmp`)).toBe(false);
    expect(resolves(token)).toBe(true);
  });

  test("does not stop a revocation", () => {
    const token = material("mcp_token_one");
    expect(tokenStore.revokeAgentToken(vault, "mcp_token_one", configPath(), failing)).toBe(true);
    expect(resolves(token)).toBe(false);
  });
});

test("each new token map is restricted while it is empty, not after it has its name", () => {
  const seen: string[] = [];
  const protection = stand((path, kind, _platform, force) => {
    if (basename(path).startsWith("mcp-tokens.json.")) {
      seen.push(`${kind} ${statSync(path).size} ${force === true}`);
    }
    return true;
  });
  for (const name of ["mcp_token_one", "mcp_token_two"]) {
    tokenStore.mintAgentToken(vault, name, "agent-a", join(xdgRoot, "config.yaml"), protection);
  }
  // A restriction is remembered by path, so the second file asks for its own.
  expect(seen).toEqual(["file 0 true", "file 0 true"]);
});
