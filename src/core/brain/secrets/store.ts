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
 *
 * What a secret may start, by its variable, its allowed commands and its
 * value, counts on a machine only where it was set or confirmed there: the
 * store may travel with the vault, the confirmations never do
 * ({@link confirmSecret}).
 */

import {
  chmodSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";

import { atomicWriteFileSync, removeTreeSync, renameWithRetry } from "../../fs-atomic.ts";
import { appendAuditRecord } from "../../reliability/audit.ts";
import { SECRET_CUSTODY_AUDIT_DIR } from "../audit-dirs.ts";
import { brainDirsForWrite } from "../paths.ts";
import { commandForGivenConfig, isoSecondAt, requireOwnerProtection } from "../../paths/index.ts";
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
import {
  machineRecordKey,
  machineRecordPath,
  machineRecordToClear,
  machineStatePath,
  stateFolderBeganHere,
} from "../../state/machine-state.ts";
import { withLocalLock } from "../../store/local-lock.ts";
import { DERIVED_STORE_DIR } from "../path-constants.ts";
import { lockDirSync } from "../../fs-lock.ts";
import { sleepSync } from "../../fs-atomic.ts";

export const SECRETS_SCHEMA_VERSION = 1;

/**
 * The mark of a folder of secrets that holds, or held, one this machine did
 * not write by itself: it was taken over from a vault, or an import that
 * nobody confirmed put entries into it.
 */
const NOT_ALL_OURS_MARK = "not-all-written-here";

/** The record of this machine: which secrets are confirmed here, by place and name. */
const CONFIRMED_FILE = "confirmed-secrets.json";
const CONFIRMED_SCHEMA_VERSION = 1;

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
  /** As the file holds them: one that was edited elsewhere can hold anything in an entry's place. */
  readonly secrets: Record<string, StoredSecret | null>;
}

/** Metadata view - everything except the ciphertext material. */
export interface SecretMetadata {
  readonly name: string;
  readonly env_var: string;
  readonly allow: ReadonlyArray<string>;
  readonly created_at: string;
  readonly last_used_at: string | null;
}

/** {@link SecretMetadata}, and whether the secret may start its commands on this machine. */
export interface SecretMetadataHere extends SecretMetadata {
  readonly confirmed: boolean;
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
    // These may have come with the vault, and stay so when its folder goes.
    writeFileSync(join(staging, NOT_ALL_OURS_MARK), "", { mode: 0o600 });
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
 * Variables that decide what a shell, a loader, a runtime or a build tool
 * loads or starts, by their beginning, their end or their whole name. A
 * beginning takes in more than that, so the ending of a credential passes
 * it. The list cannot be complete, a program may read one of its own, so the
 * confirmation shows the variable too.
 */
const STEERING_PREFIXES = [
  ..."BASH_ BUN_ CARGO_BUILD_ CARGO_TARGET_ COR_PROFILER CORECLR_ DYLD_ GIT_ LD_ LUA_INIT".split(
    " ",
  ),
  ..."NPM_CONFIG_ PERL5 PYTHON XDG_".split(" "),
];
const CREDENTIAL_SUFFIXES = ["_TOKEN", "_PASSWORD", "_KEY", "_SECRET"];
const STEERING_SUFFIXES = "_ASKPASS _CMD _COMMAND _PAGER _EDITOR _BROWSER".split(" ");
const STEERING_NAMES: ReadonlySet<string> = new Set([
  // Shells, and what a system looks up by itself.
  ..."PATH PATHEXT IFS CDPATH ENV SHELL SHELLOPTS BASHOPTS PS4 ZDOTDIR FPATH INPUTRC".split(" "),
  ..."COMSPEC SYSTEMROOT WINDIR PSMODULEPATH PSEXECUTIONPOLICYPREFERENCE".split(" "),
  ..."HOME USERPROFILE APPDATA LOCALAPPDATA PROGRAMDATA".split(" "),
  ..."GLIBC_TUNABLES GCONV_PATH LOCPATH HOSTALIASES".split(" "),
  ..."OPENSSL_CONF OPENSSL_MODULES OPENSSL_ENGINES".split(" "),
  // Programs started for a person to see or edit something, and remote shells.
  ..."EDITOR VISUAL PAGER MANPAGER BROWSER LESS LESSOPEN LESSCLOSE".split(" "),
  ..."VIMINIT EXINIT RSYNC_RSH CVS_RSH SVN_SSH".split(" "),
  // Runtimes.
  ..."NODE_OPTIONS NODE_PATH NODE_EXTRA_CA_CERTS NODE_REPL_EXTERNAL_MODULE".split(" "),
  ..."ELECTRON_RUN_AS_NODE YARN_YARN_PATH YARN_RC_FILENAME YARN_PLUGINS".split(" "),
  ..."PERLLIB RUBYOPT RUBYLIB RUBYSHELL GEM_HOME GEM_PATH BUNDLE_GEMFILE".split(" "),
  ..."PHPRC PHP_INI_SCAN_DIR LUA_PATH LUA_CPATH TCLLIBPATH UV_PYTHON".split(" "),
  ..."CLASSPATH JAVA_TOOL_OPTIONS _JAVA_OPTIONS JDK_JAVA_OPTIONS JAVA_OPTS JAVA_HOME".split(" "),
  ..."MAVEN_OPTS GRADLE_OPTS DOTNET_STARTUP_HOOKS COR_ENABLE_PROFILING".split(" "),
  ..."R_PROFILE R_PROFILE_USER R_ENVIRON R_ENVIRON_USER JULIA_LOAD_PATH".split(" "),
  ..."ERL_AFLAGS ERL_FLAGS ERL_ZFLAGS ERL_LIBS".split(" "),
  // Build tools, and tools that read a file of theirs at every start.
  ..."CC CXX CPP LD AR GCC_EXEC_PREFIX COMPILER_PATH".split(" "),
  ..."MAKEFLAGS GNUMAKEFLAGS MFLAGS MAKEFILES GOFLAGS GOROOT TAR_OPTIONS".split(" "),
  ..."CARGO_HOME RUSTC RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER RUSTFLAGS".split(" "),
  ..."CURL_HOME WGETRC OPEN_SECOND_BRAIN_CONFIG".split(" "),
]);

/** Whether a variable steers what a program loads or starts; its case does not count. */
export function steersPrograms(envVar: string): boolean {
  const name = envVar.toUpperCase();
  const endsIn = (suffixes: ReadonlyArray<string>): boolean =>
    suffixes.some((suffix) => name.endsWith(suffix));
  return (
    STEERING_NAMES.has(name) ||
    endsIn(STEERING_SUFFIXES) ||
    (!endsIn(CREDENTIAL_SUFFIXES) && STEERING_PREFIXES.some((prefix) => name.startsWith(prefix)))
  );
}

/** The sentence every refusal of such a variable begins with. */
const steeringVariableText = (envVar: string): string =>
  `the variable ${envVar} decides what programs load or start, so no secret is handed over in it; ` +
  "store the secret under another variable";

/** A call for the owner to type, with the config this command line was given. */
const typed = (words: string, vaultFlag: string): string =>
  `\`${commandForGivenConfig(`o2b brain secret ${words}${vaultFlag}`)}\``;

/**
 * A stored secret that may not start a command on this machine. Its message
 * names calls for the owner to type. They act on the configured vault, so a
 * caller that works on another one shows {@link messageFor}.
 */
export class SecretRefusedError extends Error {
  constructor(
    readonly secret: string,
    readonly reason: "steering-variable" | "not-confirmed",
    private readonly text: (vaultFlag: string) => string,
  ) {
    super(text(""));
    this.name = "SecretRefusedError";
  }

  /** The message with `vaultFlag`, ` --vault <word>` or nothing, behind each call. */
  messageFor(vaultFlag: string): string {
    return this.text(vaultFlag);
  }
}

/** Who confirms a secret, and with which call. */
export const confirmCall = (name: string, vaultFlag: string): string =>
  `the owner confirms it with ${typed(`confirm ${name}`, vaultFlag)}`;

/** The refusal of an entry whose variable steers a program. */
export function steeringRefusal(name: string, envVar: string): SecretRefusedError {
  // A store that was edited can hold any text there.
  const shown = isValidSecretEnvVar(envVar) ? envVar : JSON.stringify(envVar);
  return new SecretRefusedError(name, "steering-variable", (vaultFlag) => {
    const refused = `secret ${JSON.stringify(name)}: ${steeringVariableText(shown)}`;
    if (!isValidSecretName(name)) return refused;
    const call = typed(`set ${name} --env-var <OTHER>`, vaultFlag);
    return `${refused} with ${call}; its value and its allowed commands are given again`;
  });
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
  return holdSecretsLock(vault, fn, protectToOwner);
}

/** {@link withSecretsLock} over a folder of secrets that is there, without the key. */
function holdSecretsLock<T>(vault: string, fn: () => T, protectToOwner: OwnerProtection): T {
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
  if (steersPrograms(envVar)) throw new Error(`${steeringVariableText(envVar)} (--env-var)`);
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
      const entry: StoredSecret = {
        ...encryptValue(key, input.value),
        env_var: envVar,
        allow,
        created_at: current?.created_at ?? isoSecondAt({ nowMs: input.now.getTime() }),
        last_used_at: current?.last_used_at ?? null,
      };
      const updated: SecretsFile = {
        version: SECRETS_SCHEMA_VERSION,
        secrets: { ...file.secrets, [name]: entry },
      };
      storeConfirmed(vault, updated, [[name, entry]], input.now, protectToOwner);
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

/** {@link listSecrets}, each with whether it may start its commands on this machine. */
export function listSecretsHere(
  vault: string,
  protectToOwner: OwnerProtection,
): SecretMetadataHere[] {
  requireOwnerProtection(protectToOwner);
  // The entries first: an import marks the store before it writes, so what is read here is judged by its mark.
  const { secrets } = readStore(vault, protectToOwner);
  const isConfirmed = confirmationsOf(vault, protectToOwner);
  return Object.entries(secrets)
    .map(([name, stored]) => ({
      ...toMetadata(name, stored),
      confirmed:
        hasStoredForm(stored) && !steersPrograms(stored.env_var) && isConfirmed(name, stored),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/**
 * Confirm on this machine what a stored secret may start: its variable and
 * its allowed commands as they stand now, which are returned to be shown.
 * Another variable, another list or another value that was written elsewhere
 * asks again. The owner's call; the store itself is not changed.
 */
export function confirmSecret(
  vault: string,
  name: string,
  ctx: SecretAuditContext,
  protectToOwner: OwnerProtection,
): SecretMetadata {
  requireOwnerProtection(protectToOwner);
  assertVaultIdentityForWrite(vault);
  const normalized = name.trim().toLowerCase();
  const read = (): StoredSecret | null => {
    const found = readStore(vault, protectToOwner).secrets[normalized];
    if (found === undefined) throw new Error(`unknown secret "${normalized}"`);
    return found;
  };
  // An unknown name takes no lock: there may be no folder to take it in.
  read();
  // What is recorded is what stands: no writer replaces or removes the entry in between.
  const stored = holdSecretsLock(
    vault,
    () => {
      const entry = read();
      const steers = hasStoredForm(entry) && steersPrograms(entry.env_var);
      if (steers) throw steeringRefusal(normalized, entry.env_var);
      if (
        !isValidSecretName(normalized) ||
        !hasStoredForm(entry) ||
        !isValidSecretEnvVar(entry.env_var)
      ) {
        throw new Error(notStoredBySet(normalized));
      }
      normalizeAllowPatterns(entry.allow);
      const blocked = confirmationBlocked(vault);
      if (blocked !== null) throw new Error(blocked);
      recordConfirmed(vault, [[normalized, entry]], ctx.now, protectToOwner);
      return entry;
    },
    protectToOwner,
  );
  const { env_var, allow } = stored;
  audit(vault, ctx, "secret_confirmed", normalized, { env_var, allow });
  return toMetadata(normalized, stored);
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
      forgetConfirmed(vault, normalized, protectToOwner);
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
 * A secret under a steering variable, or one that is not confirmed on this
 * machine, is refused before the key is read: {@link SecretRefusedError},
 * audited as `secret_exec_denied` with the `command` it was asked for.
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
  ctx: SecretAuditContext & { readonly command?: string },
  protectToOwner: OwnerProtection,
): ResolvedSecret {
  const { name: normalized, stored } = startableSecret(vault, name, ctx, protectToOwner);
  const key = loadOrCreateKey(keyPath(vault, protectToOwner), protectToOwner);
  const value = decryptValue(key, stored);
  touchLastUsed(vault, normalized, ctx.now, protectToOwner);
  audit(vault, ctx, "secret_resolved_for_exec", normalized, { env_var: stored.env_var });
  return { name: normalized, env_var: stored.env_var, allow: stored.allow, value };
}

/**
 * The stored secret `name` when it may start a command on this machine, or
 * the audited refusal {@link resolveSecretForExec} describes. No key is read.
 */
export function startableSecret(
  vault: string,
  name: string,
  ctx: SecretAuditContext & { readonly command?: string },
  protectToOwner: OwnerProtection,
): { readonly name: string; readonly stored: StoredSecret } {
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
  const refused = refusalHere(vault, normalized, stored, protectToOwner);
  if (refused !== null) {
    const { reason } = refused;
    audit(vault, ctx, "secret_exec_denied", normalized, { command: ctx.command, reason }, false);
    throw refused;
  }
  // Only an entry in the form `set` stores is not refused.
  return { name: normalized, stored: stored as StoredSecret };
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
  if (!holdsValue(stored)) throw new Error(notStoredBySet(normalized));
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

// ----- Confirmations of this machine -----------------------------------------

/**
 * What of an entry decides what starts here. The value belongs to it, as it
 * is stored: a program may take what its variable holds as options or as a
 * command, and no list names every such variable.
 */
type StartsWith = Pick<StoredSecret, "env_var" | "allow" | keyof EncryptedValue>;

/**
 * The record: under each place the names confirmed there. A place is the
 * vault or the folder of its secrets, by the digest of the real path, and an
 * entry under either counts, so it stands when the state moves. Each names
 * the vault it was confirmed for, so a removal finds it under any folder.
 */
interface ConfirmedFile {
  readonly version: number;
  readonly places: ConfirmedPlaces;
}
type ConfirmedNames = Record<string, { digest: string; confirmed_at: string; vault: string }>;
type ConfirmedPlaces = Record<string, ConfirmedNames>;

const NOT_STORED_BY_SET = 'not in a form that "secret set" stores; set it again';
/** The refusal of an entry that is there and holds no secret `set` could have stored. */
export const notStoredBySet = (name: string): string =>
  `secret ${JSON.stringify(name)} is ${NOT_STORED_BY_SET}`;
const STATE_IN_BRAIN =
  "the state folder of this machine lies inside the vault or the brain store, or the configured " +
  "place of that store is refused, so nothing can be confirmed here; move the folder out of there " +
  "(XDG_STATE_HOME, or LOCALAPPDATA on Windows), or correct store_root or " +
  "OPEN_SECOND_BRAIN_STORE_ROOT";

/** Why nothing can be confirmed on this machine for `vault`; `null` when it can. */
export function confirmationBlocked(vault: string): string | null {
  return machineRecordPath(vault, CONFIRMED_FILE) === null ? STATE_IN_BRAIN : null;
}

/** Whether an entry holds an encrypted value; a store that was edited elsewhere can hold any entry. */
function holdsValue<T extends EncryptedValue>(entry: T | null): entry is T {
  return [entry?.ciphertext, entry?.iv, entry?.tag].every((part) => typeof part === "string");
}

/** Whether an entry has the form `set` stores. */
export function hasStoredForm<T extends StartsWith>(entry: T | null): entry is T {
  return (
    holdsValue(entry) &&
    typeof entry.env_var === "string" &&
    Array.isArray(entry.allow) &&
    entry.allow.every((pattern) => typeof pattern === "string")
  );
}

function digestOf(name: string, { env_var, allow, ciphertext, iv, tag }: StartsWith): string {
  return createHash("sha256")
    .update(JSON.stringify([name, env_var, allow, ciphertext, iv, tag]))
    .digest("hex");
}

/**
 * A record that cannot be parsed confirms nothing, and neither does a place
 * in it that is damaged, which stands in the way of no other one; a record
 * of a newer format is refused by name.
 */
function readConfirmed(path: string): ConfirmedFile {
  const none: ConfirmedFile = { version: CONFIRMED_SCHEMA_VERSION, places: {} };
  if (!existsSync(path)) return none;
  const text = readFileSync(path, "utf8");
  let parsed: Partial<ConfirmedFile> | null;
  try {
    parsed = JSON.parse(text) as Partial<ConfirmedFile> | null;
  } catch {
    return none;
  }
  if (typeof parsed?.version === "number" && parsed.version > CONFIRMED_SCHEMA_VERSION) {
    throw new Error(`the confirmed secrets of this machine are from a newer version: ${path}`);
  }
  const holdsNames = (value: unknown): boolean =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const places = parsed?.places;
  if (parsed?.version !== CONFIRMED_SCHEMA_VERSION || !places || !holdsNames(places)) return none;
  const whole = Object.entries(places).filter(([, names]) => holdsNames(names));
  return { ...none, places: Object.fromEntries(whole) };
}

function confirmedPlaces(vault: string, protectToOwner: OwnerProtection): string[] {
  return [vault, secretsDir(vault, protectToOwner)].map(machineRecordKey);
}

/** Whether only this machine can have written the folder of the secrets, so it needs no record. */
function allWrittenHere(vault: string, protectToOwner: OwnerProtection): boolean {
  return (
    stateFolderBeganHere(vault, "secrets") &&
    !existsSync(join(secretsDir(vault, protectToOwner), NOT_ALL_OURS_MARK))
  );
}

/**
 * Before entries nobody confirmed are written: where the store counts as
 * this machine's own, record the ones that count so far. Then mark it, so
 * the new ones do not count with them. The mark is set also where the store
 * does not count as such now: it can look so later, when the state or a
 * folder of the vault was moved. The caller holds the secrets lock.
 */
export function admitUnconfirmed(vault: string, now: Date, protectToOwner: OwnerProtection): void {
  requireOwnerProtection(protectToOwner);
  if (confirmationBlocked(vault) === null && allWrittenHere(vault, protectToOwner)) {
    const { secrets } = readStore(vault, protectToOwner);
    const formed = Object.entries(secrets).filter((entry): entry is [string, StoredSecret] =>
      hasStoredForm(entry[1]),
    );
    recordConfirmed(vault, formed, now, protectToOwner);
  }
  const mark = join(secretsDir(vault, protectToOwner), NOT_ALL_OURS_MARK);
  // The folder can lie in a synced vault: a link in the place of the mark is replaced, not followed.
  atomicWriteFileSync(mark, "", { mode: 0o600 });
}

/** Whether an entry as it stands is confirmed on this machine, with the record read once. */
function confirmationsOf(
  vault: string,
  protectToOwner: OwnerProtection,
): (name: string, entry: StartsWith) => boolean {
  const path = machineRecordPath(vault, CONFIRMED_FILE);
  if (path === null) return () => false;
  const places = confirmedPlaces(vault, protectToOwner);
  if (allWrittenHere(vault, protectToOwner)) return () => true;
  const { places: recorded } = readConfirmed(path);
  return (name, entry) => {
    const digest = digestOf(name, entry);
    return places.some((place) => {
      const names = recorded[place];
      return names !== undefined && Object.hasOwn(names, name) && names[name]?.digest === digest;
    });
  };
}

/** Why the entry may not start a command on this machine; `null` when it may. */
function refusalHere(
  vault: string,
  name: string,
  entry: StoredSecret | null,
  protectToOwner: OwnerProtection,
): SecretRefusedError | null {
  const formed = hasStoredForm(entry);
  if (formed && steersPrograms(entry.env_var)) return steeringRefusal(name, entry.env_var);
  if (formed && confirmationsOf(vault, protectToOwner)(name, entry)) return null;
  const blocked = confirmationBlocked(vault);
  return new SecretRefusedError(name, "not-confirmed", (vaultFlag) => {
    // The owner types the call as it stands, so only a name `set` takes goes into it.
    const remedy =
      !formed || !isValidSecretName(name)
        ? `it is ${NOT_STORED_BY_SET}`
        : (blocked ??
          `look at its variable and its commands with ${typed("list", vaultFlag)}; ` +
            confirmCall(name, vaultFlag));
    return `what secret ${JSON.stringify(name)} may start is not confirmed on this machine; ${remedy}`;
  });
}

/** Change the record under its lock; nothing is written where `change` says it changed nothing. */
function changeConfirmed(path: string, change: (places: ConfirmedPlaces) => boolean): void {
  withLocalLock(path, () => {
    const places = { ...readConfirmed(path).places };
    if (!change(places)) return;
    const next: ConfirmedFile = { version: CONFIRMED_SCHEMA_VERSION, places };
    atomicWriteFileSync(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  });
}

/**
 * Record the entries as confirmed here: set on this machine, or confirmed or
 * imported by the owner. The answer takes that back: each name has the
 * confirmation it had before, or none, where this one still stands.
 */
function recordConfirmed(
  vault: string,
  entries: ReadonlyArray<readonly [string, StoredSecret]>,
  now: Date,
  protectToOwner: OwnerProtection,
): () => void {
  const path = machineRecordPath(vault, CONFIRMED_FILE);
  if (path === null || entries.length === 0) return () => {};
  const said = {
    confirmed_at: isoSecondAt({ nowMs: now.getTime() }),
    vault: machineRecordKey(vault),
  };
  const added = Object.fromEntries(
    entries.map(([name, entry]) => [name, { digest: digestOf(name, entry), ...said }]),
  );
  const here = confirmedPlaces(vault, protectToOwner);
  let former: ConfirmedPlaces = {};
  changeConfirmed(path, (places) => {
    former = { ...places };
    for (const place of here) places[place] = { ...places[place], ...added };
    return true;
  });
  return () =>
    changeConfirmed(path, (places) => {
      for (const place of here) {
        const names = new Map(Object.entries(places[place] ?? {}));
        const had = new Map(Object.entries(former[place] ?? {}));
        for (const [name, { digest }] of Object.entries(added)) {
          if (names.get(name)?.digest !== digest) continue;
          const before = had.get(name);
          if (before === undefined) names.delete(name);
          else names.set(name, before);
        }
        places[place] = Object.fromEntries(names);
      }
      return true;
    });
}

/**
 * Write the store with `entries`, which the owner set or imported here, as
 * confirmed. The record comes first: one that cannot be written leaves
 * nothing stored, and a stop between the two leaves a secret that asks for a
 * confirmation, never one that counts without it. A store that cannot be
 * written keeps its secrets, so they get their former confirmations back.
 */
export function storeConfirmed(
  vault: string,
  file: SecretsFile,
  entries: ReadonlyArray<readonly [string, StoredSecret]>,
  now: Date,
  protectToOwner: OwnerProtection,
): void {
  requireOwnerProtection(protectToOwner);
  const takeBack = recordConfirmed(vault, entries, now, protectToOwner);
  try {
    writeStore(vault, file, protectToOwner);
  } catch (error) {
    try {
      takeBack();
    } catch {
      // As after a stop: the secret asks for a confirmation, and its refusal names the call.
    }
    throw error;
  }
}

/**
 * Drop the confirmation of a removed secret. Afterwards nothing recorded for
 * this vault confirms the name: under no folder, since the state can move
 * back, and also where the record does not count now, since it can count
 * again. Where that cannot be reached it throws, and the secret stays; so a
 * record that cannot be looked at is not taken for one that is not there.
 */
function forgetConfirmed(vault: string, name: string, protectToOwner: OwnerProtection): void {
  const path = machineRecordToClear(vault, CONFIRMED_FILE);
  if (path === null || lstatSync(path, { throwIfNoEntry: false }) === undefined) return;
  const here = confirmedPlaces(vault, protectToOwner);
  const own = machineRecordKey(vault);
  changeConfirmed(path, (places) => {
    let changed = false;
    for (const [place, names] of Object.entries(places)) {
      if (!Object.hasOwn(names, name)) continue;
      if (!here.includes(place) && names[name]?.vault !== own) continue;
      const { [name]: _removed, ...left } = names;
      places[place] = left;
      changed = true;
    }
    return changed;
  });
}

// ----- Internals -------------------------------------------------------------

function toMetadata(name: string, entry: StoredSecret | null): SecretMetadata {
  // A store that was edited elsewhere can hold no object there; it is listed, not hidden.
  const stored = (entry ?? {}) as StoredSecret;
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
    secrets: { ...(secrets as SecretsFile["secrets"]) },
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
      if (stored === undefined || stored === null) return;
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
  ok = true,
): void {
  appendAuditRecord(
    join(brainDirsForWrite(vault).log, SECRET_CUSTODY_AUDIT_DIR),
    {
      timestamp: ctx.now.toISOString(),
      actor: ctx.agent,
      action,
      target: name,
      ok,
      details,
    },
    vault,
  );
}
