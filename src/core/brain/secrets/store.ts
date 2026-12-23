/**
 * Capability-gated secret custody store (write-time-integrity-
 * governance, t_0b134404). Secrets live as per-value AES-256-GCM
 * ciphertext in `<vault>/.open-second-brain/secrets/secrets.json`
 * (0600) beside a 0600 keyfile - the vault-local state dir, kept out
 * of git by a marker file and out of a Syncthing folder only by the
 * operator's `.stignore` (see `./sync-exposure.ts`). The public surface never returns
 * plaintext: `setSecret` ingests, `listSecrets` exposes metadata
 * only, `resolveSecretForExec` exists for the exec path alone (env
 * injection into an allowlisted subprocess - exec.ts), and every
 * operation appends a no-values record to
 * `Brain/log/secret-custody/` so custody is auditable from inside
 * the vault.
 */

import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

import { removeTreeSync, renameWithRetry } from "../../fs-atomic.ts";
import { appendAuditRecord } from "../../reliability/audit.ts";
import { SECRET_CUSTODY_AUDIT_DIR } from "../audit-dirs.ts";
import { brainDirsForWrite } from "../paths.ts";
import { isoSecondAt, requireOwnerProtection } from "../../paths/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import { decryptValue, encryptValue, type EncryptedValue } from "./value-cipher.ts";
import { loadOrCreateKey } from "./crypto.ts";
import {
  clearHeldKey,
  heldUnlockedKey,
  isEnvelopeFile,
  unlockKeyfile as unlockKeyfileAtPath,
  unwrapKeyfileToRaw,
  wrapKeyfile as wrapKeyfileAtPath,
} from "./envelope.ts";
import { SecretStoreKeyfileMissingError } from "../../paths/index.ts";
import type { OwnerProtection } from "../../paths/index.ts";
import { copyOwnerOnly, ensureOwnerOnlyRoot } from "./owner-copy.ts";
import { machineStatePath } from "../../state/machine-state.ts";
import { DERIVED_STORE_DIR } from "../path-constants.ts";
import { lockDirSync } from "../../fs-lock.ts";
import { sleepSync } from "../../fs-atomic.ts";

export const SECRETS_SCHEMA_VERSION = 1;

const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const ENV_VAR_RE = /^[A-Z_][A-Z0-9_]*$/;

interface StoredSecret extends EncryptedValue {
  readonly env_var: string;
  /** Exec allowlist: glob patterns the joined command must match. */
  readonly allow: ReadonlyArray<string>;
  readonly created_at: string;
  readonly last_used_at: string | null;
}

interface SecretsFile {
  readonly version: number;
  readonly secrets: Record<string, StoredSecret>;
}

/** Metadata view - everything except the ciphertext material. */
export interface SecretMetadata {
  readonly name: string;
  readonly env_var: string;
  readonly allow: ReadonlyArray<string>;
  readonly created_at: string;
  readonly last_used_at: string | null;
}

export interface SetSecretInput {
  readonly name: string;
  /** The secret material. Never logged, never returned. */
  readonly value: string;
  /** Env var the exec path injects; defaults to the name upcased. */
  readonly envVar?: string;
  /** Exec allowlist patterns; empty means exec is denied entirely. */
  readonly allow?: ReadonlyArray<string>;
  readonly agent: string;
  readonly now: Date;
}

export interface SecretAuditContext {
  readonly agent: string;
  readonly now: Date;
}

export function secretsDir(vault: string, protectToOwner: OwnerProtection): string {
  requireOwnerProtection(protectToOwner);
  const dir = machineStatePath(vault, DERIVED_STORE_DIR, "secrets");
  adoptVaultSecrets(join(vault, DERIVED_STORE_DIR, "secrets"), dir, protectToOwner);
  return dir;
}

/**
 * Bring the secrets a vault kept before its state moved (a vault with no
 * `Brain/` tree that set secrets or minted MCP tokens before the move)
 * into the relocated folder, once: only while that folder does not exist
 * yet, owner-only, and never deleting the vault copy. Without it the next
 * write would mint a fresh keyfile beside the old one, leaving every
 * encrypted secret unreadable and every minted token gone. A switched
 * machine's migration backs these files up and restores them itself.
 *
 * The folder's existence is the "done" mark, so it appears whole or not
 * at all: the files are copied into a staging sibling owned by this
 * process and renamed into place. A rival that renamed first wins (its
 * copy is the same files) and this staging copy is dropped; a copy that
 * fails throws, leaving no folder, so no key is minted over the vault's
 * and the next read adopts again.
 */
function adoptVaultSecrets(legacy: string, dir: string, protectToOwner: OwnerProtection): void {
  if (legacy === dir || existsSync(dir) || !existsSync(legacy)) return;
  const names = readdirSync(legacy).filter((name) => statSync(join(legacy, name)).isFile());
  if (names.length === 0) return;
  const staging = `${dir}.adopt-${randomBytes(8).toString("hex")}`;
  removeTreeSync(staging);
  let failure: unknown;
  try {
    ensureOwnerOnlyRoot(staging, protectToOwner);
    for (const name of names)
      copyOwnerOnly(join(legacy, name), join(staging, name), staging, protectToOwner);
    try {
      renameSync(staging, dir);
    } catch (err) {
      if (!existsSync(dir)) throw err;
    }
  } catch (err) {
    failure = err;
    throw err;
  } finally {
    removeTreeSync(staging, { after: failure });
  }
}

function storePath(vault: string, protectToOwner: OwnerProtection): string {
  return join(secretsDir(vault, protectToOwner), "secrets.json");
}

/** The keyfile path - exported for `./bundle.ts`'s wrap and import paths. */
export function keyPath(vault: string, protectToOwner: OwnerProtection): string {
  return join(secretsDir(vault, protectToOwner), "keyfile");
}

/**
 * The MCP token store path (write-side-trust, Task 3). Declared here so
 * the custody targets below cover it with the same owner-only ACL sweep
 * `setSecret` performs, and so `./token-store.ts` - which owns everything
 * else about that file - shares one spelling of its location without
 * this module importing back.
 */
export function tokenStorePath(vault: string, protectToOwner: OwnerProtection): string {
  return join(secretsDir(vault, protectToOwner), "mcp-tokens.json");
}

/** The name rule `set` enforces, shared with the bundle importer. */
export function isValidSecretName(name: string): boolean {
  return NAME_RE.test(name);
}

/** The env-var rule `set` enforces, shared with the bundle importer. */
export function isValidSecretEnvVar(envVar: string): boolean {
  return ENV_VAR_RE.test(envVar);
}

/**
 * The allow-pattern rule `set` enforces: every pattern trims, and an
 * empty one refuses. Shared with the bundle importer, so an imported
 * entry can never carry an allowlist the store's own writer would have
 * refused - a crafted bundle cannot broaden exec capability into a state
 * `secret set` cannot have produced.
 */
export function normalizeAllowPatterns(patterns: ReadonlyArray<string>): string[] {
  return patterns.map((pattern) => {
    const trimmed = pattern.trim();
    if (trimmed.length === 0) throw new Error("allow pattern must not be empty");
    return trimmed;
  });
}

/**
 * Serialise every read-modify-write of `secrets.json` across
 * processes (CLI + MCP). proper-lockfile with retries, matching the
 * search store's writer-lock discipline; the keyfile creation also
 * creates the directory the lock anchors on. Exported for
 * `./bundle.ts`, whose import path holds the same lock around its own
 * read-collision-write sequence.
 */
export function withSecretsLock<T>(vault: string, fn: () => T, protectToOwner: OwnerProtection): T {
  requireOwnerProtection(protectToOwner);
  loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  // The sync lockfile API has no retry option; spin briefly the same
  // way the search store's writer lock does.
  const maxAttempts = 20;
  let release: (() => void) | null = null;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts && release === null; attempt++) {
    try {
      release = lockDirSync(secretsDir(vault, protectToOwner), { stale: 10_000 });
    } catch (exc) {
      if ((exc as NodeJS.ErrnoException).code !== "ELOCKED") throw exc;
      lastError = exc;
      if (attempt < maxAttempts - 1) sleepSync(25);
    }
  }
  if (release === null) {
    const msg = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`another writer holds the secrets store lock: ${msg}`);
  }
  try {
    return fn();
  } finally {
    void release();
  }
}

export function setSecret(
  vault: string,
  input: SetSecretInput,
  protectToOwner: OwnerProtection,
): SecretMetadata {
  requireOwnerProtection(protectToOwner);
  // Vault-identity write guard (context-integrity-gates, Unit J), AHEAD
  // of `loadOrCreateKey`: that call mints a keyfile and creates the 0700
  // state directory, so a guard sitting on the trailing audit append
  // would have already put key material in the wrong vault.
  assertVaultIdentityForWrite(vault);
  const name = input.name.trim().toLowerCase();
  if (!NAME_RE.test(name)) {
    throw new Error(
      `secret name must be a lowercase slug ([a-z0-9_-], starting alphanumeric): ${JSON.stringify(input.name)}`,
    );
  }
  if (input.value.trim().length === 0) {
    throw new Error("secret value must not be empty");
  }
  const envVar = input.envVar ?? name.toUpperCase().replace(/-/g, "_");
  if (!ENV_VAR_RE.test(envVar)) {
    throw new Error(`secret env var must match ${ENV_VAR_RE}: ${JSON.stringify(envVar)}`);
  }
  const allow = normalizeAllowPatterns(input.allow ?? []);

  const key = loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  // Custody is a precondition, not a stderr line: on Windows, a keyfile
  // whose ACL restriction failed (a share or FAT volume `icacls` cannot
  // serve, a broken whoami) would hold ciphertext readable by every
  // authenticated account on the volume, and `secret stored` with exit 0
  // would tell the operator the opposite of the truth. `set` refuses and
  // names the repair; `run`/`list` keep their warn-and-continue because
  // the material is already there and the warning is on stderr.
  if (process.platform === "win32") {
    // Every target is asked (no short-circuit) so each failure is named
    // on stderr before the refusal.
    const results = custodyTargets(vault, protectToOwner).map(([path, kind]) =>
      protectToOwner(path, kind),
    );
    if (results.includes(false)) {
      throw new Error(
        `refusing to store the secret: the secrets directory could not be restricted to the ` +
          `current user (${secretsDir(vault, protectToOwner)}); resolve the icacls warning above and retry`,
      );
    }
  }
  const { next, existing } = withSecretsLock(
    vault,
    () => {
      const file = readStore(vault, protectToOwner);
      const current = file.secrets[name];
      const updated: SecretsFile = {
        version: SECRETS_SCHEMA_VERSION,
        secrets: {
          ...file.secrets,
          [name]: {
            ...encryptValue(key, input.value),
            env_var: envVar,
            allow,
            created_at: current?.created_at ?? isoSecondAt({ nowMs: input.now.getTime() }),
            last_used_at: current?.last_used_at ?? null,
          },
        },
      };
      writeStore(vault, updated, protectToOwner);
      return { next: updated, existing: current };
    },
    protectToOwner,
  );
  audit(vault, input, "secret_set", name, {
    env_var: envVar,
    allow,
    replaced: existing !== undefined,
  });
  return toMetadata(name, next.secrets[name]!);
}

export function listSecrets(vault: string, protectToOwner: OwnerProtection): SecretMetadata[] {
  requireOwnerProtection(protectToOwner);
  const file = readStore(vault, protectToOwner);
  return Object.entries(file.secrets)
    .map(([name, stored]) => toMetadata(name, stored))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

export function removeSecret(
  vault: string,
  name: string,
  ctx: SecretAuditContext,
  protectToOwner: OwnerProtection,
): boolean {
  requireOwnerProtection(protectToOwner);
  // Vault-identity write guard (context-integrity-gates, Unit J).
  assertVaultIdentityForWrite(vault);
  const normalized = name.trim().toLowerCase();
  const removed = withSecretsLock(
    vault,
    () => {
      const file = readStore(vault, protectToOwner);
      if (file.secrets[normalized] === undefined) return false;
      const secrets = { ...file.secrets };
      delete secrets[normalized];
      writeStore(vault, { version: SECRETS_SCHEMA_VERSION, secrets }, protectToOwner);
      return true;
    },
    protectToOwner,
  );
  if (removed) audit(vault, ctx, "secret_removed", normalized, {});
  return removed;
}

export interface ResolvedSecret {
  readonly name: string;
  readonly env_var: string;
  readonly allow: ReadonlyArray<string>;
  /** The decrypted material - exec-path use only, never log it. */
  readonly value: string;
}

/**
 * Decrypt one secret for the exec path. THE ONLY reader of secret
 * material; everything it returns must go straight into a subprocess
 * env and nowhere else. Audited as `secret_resolved_for_exec`.
 *
 * READ-SHAPED BUT A WRITER. It stamps `last_used_at` through
 * {@link touchLastUsed} and appends a custody record, so it carries the
 * vault-identity guard like any other writer. The guard is at the top,
 * ahead of `loadOrCreateKey`, which would otherwise mint a keyfile in
 * the wrong store before the refusal.
 */
export function resolveSecretForExec(
  vault: string,
  name: string,
  ctx: SecretAuditContext,
  protectToOwner: OwnerProtection,
): ResolvedSecret {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const file = readStore(vault, protectToOwner);
  const normalized = name.trim().toLowerCase();
  const stored = file.secrets[normalized];
  if (stored === undefined) {
    // No enumeration on this path: `list` is the discovery surface and it
    // returns metadata only by design. An error that names the stored
    // set would hand the same metadata to every caller that can spell a
    // wrong name, including ones a narrow allowlist was meant to keep
    // out of the inventory.
    throw new Error(`unknown secret "${normalized}"`);
  }
  const key = loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  const value = decryptValue(key, stored);
  touchLastUsed(vault, normalized, ctx.now, protectToOwner);
  audit(vault, ctx, "secret_resolved_for_exec", normalized, { env_var: stored.env_var });
  return { name: normalized, env_var: stored.env_var, allow: stored.allow, value };
}

/**
 * Decrypt one secret WITHOUT the exec path's write half: no `last_used_at`
 * stamp, no custody audit record, no vault-identity guard (it writes
 * nothing). The read-only resolve the config-side secret resolver composes
 * with (t_e5807974): a config read must not take the write path, and it
 * must not look like an exec. Same shape as the exec resolve's answer, so
 * a consumer sees one secret record either way.
 *
 * A name the store holds under a locked envelope surfaces the named
 * locked-store refusal, and a store whose keyfile is MISSING while entries
 * survive surfaces the named missing-keyfile refusal - never a silent
 * fallback in either case, which would hide the store's real state from
 * the caller. The missing-keyfile refusal is also what keeps this resolve
 * read-only in fact and not just in name: `loadOrCreateKey` would mint a
 * fresh key over the surviving ciphertext, silently orphaning every
 * stored value. An unknown name fails with the same no-enumeration error
 * the exec resolve uses.
 */
export function resolveSecretReadOnly(
  vault: string,
  name: string,
  protectToOwner: OwnerProtection,
): ResolvedSecret {
  requireOwnerProtection(protectToOwner);
  const file = readStore(vault, protectToOwner);
  const normalized = name.trim().toLowerCase();
  const stored = file.secrets[normalized];
  if (stored === undefined) {
    // Same discipline as {@link resolveSecretForExec}: `list` is the
    // discovery surface, so a wrong name learns nothing.
    throw new Error(`unknown secret "${normalized}"`);
  }
  const kp = keyPath(vault, protectToOwner);
  if (!existsSync(kp)) throw new SecretStoreKeyfileMissingError(kp);
  const key = loadOrCreateKey(kp, protectToOwner);
  return {
    name: normalized,
    env_var: stored.env_var,
    allow: stored.allow,
    value: decryptValue(key, stored),
  };
}

/**
 * Unlock the store's wrapped keyfile for THIS PROCESS: verify the
 * passphrase, hold the DEK in the envelope module's memory-only holder,
 * and land the no-values custody record. On a store whose keyfile is
 * still raw, this IS the opt-in: the raw 32 bytes are wrapped under the
 * passphrase on first unlock, so unlocking is what creates the envelope.
 *
 * The passphrase is never persisted, logged, or audited, and a lost
 * passphrase is unrecoverable - the verb's help says so in plain terms.
 */
export function unlockSecretKeyfile(
  vault: string,
  passphrase: string,
  ctx: SecretAuditContext,
  protectToOwner: OwnerProtection,
): void {
  requireOwnerProtection(protectToOwner);
  // Guard ahead of the first byte: the wrap below replaces the keyfile.
  assertVaultIdentityForWrite(vault);
  const kp = keyPath(vault, protectToOwner);
  const wrapped = isEnvelopeFile(kp);
  if (wrapped) {
    unlockKeyfileAtPath(kp, passphrase);
  } else {
    // The wrap replaces the only copy of the DEK, so it serialises
    // through the same writer lock every other read-modify-write of the
    // custody directory takes: two concurrent first-unlocks must not
    // interleave on the tmp path the swap writes. The shape check runs
    // again UNDER the lock, so the loser of the race finds the envelope
    // the winner just wrote and takes the unlock path instead of minting
    // over it.
    withSecretsLock(
      vault,
      () => {
        if (!isEnvelopeFile(kp)) {
          wrapKeyfileAtPath(kp, passphrase, loadOrCreateKey(kp, protectToOwner), protectToOwner);
        }
      },
      protectToOwner,
    );
    // The wrap wrote the envelope but held nothing: verify-and-hold the
    // key here, so the first unlock leaves THIS process unlocked - an
    // unlock that left the process locked would fail the very remedy the
    // locked-store refusal names.
    unlockKeyfileAtPath(kp, passphrase);
  }
  audit(vault, ctx, "secret_unlocked", "keyfile", { keyfile_was_wrapped: wrapped });
}

/**
 * Lock: clear this process's held key and land the no-values custody
 * record. Strictly process-local - there is no daemon, so every other
 * CLI invocation and the MCP server were already locked. A store whose
 * keyfile was never wrapped has nothing to lock, and saying `secret
 * locked` there would record a protection that does not exist, so it
 * refuses by name.
 */
export function lockSecretKeyfile(
  vault: string,
  ctx: SecretAuditContext,
  protectToOwner: OwnerProtection,
): void {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const kp = keyPath(vault, protectToOwner);
  if (!isEnvelopeFile(kp)) {
    throw new Error(`secret lock: the keyfile is not passphrase-wrapped, nothing to lock: ${kp}`);
  }
  clearHeldKey(kp);
  audit(vault, ctx, "secret_locked", "keyfile", {});
}

/**
 * Whether a key-bearing operation over this vault would refuse as
 * locked in THIS process: the keyfile is an envelope and the holder is
 * empty. The CLI's key-bearing verbs consult it to decide whether the
 * passphrase they are about to ingest is needed as the store unlock
 * (and not, say, only the bundle passphrase).
 */
export function storeLockedForThisProcess(vault: string, protectToOwner: OwnerProtection): boolean {
  requireOwnerProtection(protectToOwner);
  const kp = keyPath(vault, protectToOwner);
  return isEnvelopeFile(kp) && heldUnlockedKey(kp) === null;
}

/**
 * Unwrap: replace the passphrase-wrapped keyfile with the raw 32-byte
 * DEK it holds, the way back from a wrapped store. The passphrase is
 * verified against the envelope BEFORE the swap, so a wrong passphrase
 * leaves the wrap intact; a torn write is impossible (fsync'd atomic
 * rename) and the raw bytes land at mode 0600.
 *
 * Refuses a store that was never wrapped - unwrapping there would mint
 * nothing and say something false. This write puts key material back on
 * disk in the clear; the verb that calls it says so on stderr, and the
 * custody record below marks the state change.
 */
export function unwrapSecretKeyfile(
  vault: string,
  passphrase: string,
  ctx: SecretAuditContext,
  protectToOwner: OwnerProtection,
): void {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const kp = keyPath(vault, protectToOwner);
  if (!isEnvelopeFile(kp)) {
    throw new Error(
      `secret unwrap: the keyfile is not passphrase-wrapped, nothing to unwrap: ${kp}`,
    );
  }
  unwrapKeyfileToRaw(kp, passphrase);
  // The holder is cleared with the wrap: this process reverts to plain
  // raw-keyfile behavior, where the file itself is the key.
  clearHeldKey(kp);
  audit(vault, ctx, "secret_unwrapped", "keyfile", { keyfile_was_wrapped: true });
}

/**
 * The paths whose owner-only protection `set` requires before it stores
 * material: the directory and the keyfile, which `loadOrCreateKey` has
 * just ensured exist, and the ciphertext store ONLY when it already
 * exists. On a fresh vault the store is created by the write that
 * follows and inherits the directory's owner-only entry; asking `icacls`
 * to reset a file that is not there fails, which made the first `secret
 * set` in every fresh vault refuse on Windows.
 */
export function custodyTargets(
  vault: string,
  protectToOwner: OwnerProtection,
): ReadonlyArray<readonly [string, "file" | "directory"]> {
  requireOwnerProtection(protectToOwner);
  const targets: Array<readonly [string, "file" | "directory"]> = [
    [secretsDir(vault, protectToOwner), "directory"],
    [keyPath(vault, protectToOwner), "file"],
  ];
  if (existsSync(storePath(vault, protectToOwner))) {
    targets.push([storePath(vault, protectToOwner), "file"]);
  }
  // Same rule as the ciphertext store: absent until the first mint, and
  // a target from then on, so every later custody write re-applies the
  // owner-only ACL to both files.
  if (existsSync(tokenStorePath(vault, protectToOwner))) {
    targets.push([tokenStorePath(vault, protectToOwner), "file"]);
  }
  return targets;
}

// ----- Internals -------------------------------------------------------------

function toMetadata(name: string, stored: StoredSecret): SecretMetadata {
  return {
    name,
    env_var: stored.env_var,
    allow: stored.allow,
    created_at: stored.created_at,
    last_used_at: stored.last_used_at,
  };
}

export function readStore(vault: string, protectToOwner: OwnerProtection): SecretsFile {
  requireOwnerProtection(protectToOwner);
  const path = storePath(vault, protectToOwner);
  if (!existsSync(path)) return { version: SECRETS_SCHEMA_VERSION, secrets: {} };
  // Windows: a store that came in with a copied vault may carry an ACL
  // of its own; the ones this module writes inherit the directory's.
  protectToOwner(path, "file");
  // The POSIX mirror (audit M8): mode bits are set only when this module
  // writes the store, so one restored by a copy or a tar keeps whatever
  // mode it arrived with. Warn-and-continue, like the keyfile beside it.
  if (process.platform !== "win32") {
    try {
      if ((statSync(path).mode & 0o777) !== 0o600) chmodSync(path, 0o600);
    } catch (err) {
      protectToOwner.warn(
        `warning: could not re-apply owner-only mode to the secrets store: ` +
          `${path}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  }
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    (parsed as { version?: unknown }).version !== SECRETS_SCHEMA_VERSION
  ) {
    throw new Error(`secrets store is corrupt or from a newer version: ${path}`);
  }
  const secrets = (parsed as { secrets?: unknown }).secrets;
  if (secrets === null || typeof secrets !== "object" || Array.isArray(secrets)) {
    throw new Error(`secrets store is corrupt: ${path}`);
  }
  return {
    version: SECRETS_SCHEMA_VERSION,
    secrets: { ...(secrets as Record<string, StoredSecret>) },
  };
}

export function writeStore(
  vault: string,
  file: SecretsFile,
  protectToOwner: OwnerProtection,
): void {
  requireOwnerProtection(protectToOwner);
  // Key creation also creates the 0700 directory.
  loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  const path = storePath(vault, protectToOwner);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(file, null, 2) + "\n", { mode: 0o600 });
  renameWithRetry(tmp, path);
}

/**
 * Stamp `last_used_at`. Private, and reached only from
 * {@link resolveSecretForExec}, which carries the vault-identity guard
 * at its entry point - the assertion is not repeated here so there stays
 * exactly one guard per public entry point.
 */
function touchLastUsed(
  vault: string,
  name: string,
  now: Date,
  protectToOwner: OwnerProtection,
): void {
  // Re-read under the lock: the snapshot the resolver decrypted from
  // may be stale by the time the usage stamp lands.
  withSecretsLock(
    vault,
    () => {
      const file = readStore(vault, protectToOwner);
      const stored = file.secrets[name];
      if (stored === undefined) return;
      writeStore(
        vault,
        {
          version: SECRETS_SCHEMA_VERSION,
          secrets: {
            ...file.secrets,
            [name]: { ...stored, last_used_at: isoSecondAt({ nowMs: now.getTime() }) },
          },
        },
        protectToOwner,
      );
    },
    protectToOwner,
  );
}

function audit(
  vault: string,
  ctx: SecretAuditContext,
  action: string,
  name: string,
  details: Record<string, unknown>,
): void {
  appendAuditRecord(
    join(brainDirsForWrite(vault).log, SECRET_CUSTODY_AUDIT_DIR),
    {
      timestamp: ctx.now.toISOString(),
      actor: ctx.agent,
      action,
      target: name,
      ok: true,
      details,
    },
    vault,
  );
}
