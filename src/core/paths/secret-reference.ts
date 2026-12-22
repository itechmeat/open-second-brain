/**
 * The secret-reference grammar and the refusals of a store that cannot be
 * read, for code that must know them without loading custody: the
 * decision model, the ownership statement and the path fields of the
 * runtime. The custody files import them downward and keep their exports,
 * so each class has one identity.
 */

export class SecretReferenceError extends Error {
  readonly nameValue: string;

  constructor(message: string, nameValue: string) {
    super(message);
    this.name = "SecretReferenceError";
    this.nameValue = nameValue;
  }
}

/** The syntax prefix every named-secret reference starts with. */
const REFERENCE_PREFIX = "$secret:";

/**
 * Whether a config value claims to be a reference. `$secret:` with a
 * malformed body is still reference-shaped - it resolves to a
 * `SecretReferenceError`, never to the literal text.
 */
export function isSecretReferenceValue(value: unknown): boolean {
  return typeof value === "string" && value.trimStart().startsWith(REFERENCE_PREFIX);
}

/** A reference as the configuration spells it, and the name it asks for. */
export interface SecretReference {
  readonly raw: string;
  readonly name: string;
}

/**
 * The reference body spells every name the custody store can hold (its
 * slugs are lowercase with `-` and `_`, starting alphanumeric) plus the
 * uppercase env-style names the environment fallback answers with. The
 * body's CASE is preserved: the store leg of a resolution normalizes it
 * ({@link storeSecretName}); the environment leg stays case-sensitive.
 */
const SECRET_REFERENCE_RE = /^\$secret:([A-Za-z0-9_][A-Za-z0-9_-]*)$/;

/**
 * The name a reference resolves through the custody STORE under: the store
 * normalizes names at set time (trim, lowercase - a slug), so the store leg
 * of a lookup normalizes the reference body the same way. Deliberately NOT
 * applied to the environment leg: env lookup is case-sensitive, so
 * `$secret:BRAVE` answers store entry `brave` but environment variable
 * `BRAVE` and nothing else.
 */
export function storeSecretName(name: string): string {
  return name.trim().toLowerCase();
}

export function parseSecretReference(value: unknown): SecretReference | null {
  if (typeof value !== "string") return null;
  const match = SECRET_REFERENCE_RE.exec(value.trim());
  if (!match) return null;
  return Object.freeze({ raw: value.trim(), name: match[1]! });
}

/**
 * The reference body of a reference-SHAPED value the grammar cannot spell
 * (e.g. the spaced `has space` in `$secret:has space`), or null when the
 * value is not reference-shaped at all. This is the name the runtime
 * refusal names, so the inspection surfaces can show the same identifier
 * the operator must fix (rename the store entry, or change the config
 * value to a spellable reference).
 */
export function invalidSecretReferenceBody(value: unknown): string | null {
  if (!isSecretReferenceValue(value)) return null;
  const body = (value as string).trim().slice(REFERENCE_PREFIX.length);
  return body.length > 0 ? body : null;
}

/** Stable code every locked-store refusal carries. */
export const SECRET_STORE_LOCKED_CODE = "secret_store_locked";

/**
 * The environment variable a non-interactive host (the MCP server, a
 * cron-driven CLI) sets to hand the store its passphrase: the FIRST
 * key-bearing operation that meets the wrapped keyfile unwraps with it,
 * holds the DEK for the process, and DELETES the variable, so the
 * passphrase never lingers in the environment nor rides into a child
 * process. The value is consumed once per process whether or not it
 * unwraps.
 */
export const SECRET_STORE_PASSPHRASE_ENV = "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE";

/**
 * A key-bearing operation met a wrapped keyfile and this process holds no
 * unlocked key for it. The remedy is one of: give the passphrase to the
 * key-bearing command itself (`--passphrase-from-env` or stdin - the
 * key-bearing verbs ingest it), set
 * {@link SECRET_STORE_PASSPHRASE_ENV} for a non-interactive host such as
 * the MCP server (read once at the first key operation, then dropped),
 * run the unlock op for this process, or unwrap the store back to a raw
 * keyfile.
 *
 * The MESSAGE is path-free by construction: the prose travels into model
 * context through consumers that surface error text verbatim (a config
 * probe's error list, a search refusal, a CLI catch), and the keyfile
 * path under the vault is exactly what `src/core/runtime/vault-path-field.ts`
 * degrades to keep out. The structured `keyPath` field stays for the
 * callers that legitimately name the file.
 */
export class SecretStoreLockedError extends Error {
  readonly code = SECRET_STORE_LOCKED_CODE;
  readonly keyPath: string;

  constructor(keyPath: string) {
    super(
      `the secret store is locked (the keyfile is passphrase-wrapped): pass the ` +
        `passphrase to this command via --passphrase-from-env or stdin, or set ` +
        `${SECRET_STORE_PASSPHRASE_ENV} for this process (a non-interactive host such ` +
        `as the MCP server reads it once and drops it), or run ` +
        `"o2b brain secret unlock" to unlock this process only - the passphrase is ` +
        `never persisted; "o2b brain secret unwrap" writes the raw keyfile back`,
    );
    this.name = "SecretStoreLockedError";
    this.keyPath = keyPath;
  }
}

/** Stable code every missing-keyfile refusal carries. */
export const SECRET_STORE_KEYFILE_MISSING_CODE = "secret_store_keyfile_missing";

/**
 * A key-bearing read met a store that still holds entries whose keyfile
 * is gone. The sibling state of the locked refusal, and resolved the same
 * way: minting a fresh key over the surviving ciphertext would orphan
 * every stored value silently, with no error naming the mint, so a read
 * refuses by name and only a restored keyfile recovers the store.
 *
 * The MESSAGE is path-free for the same reason the locked refusal's is:
 * the prose travels into model context through consumers that surface
 * error text verbatim (a config probe's error list, a search refusal, a
 * CLI catch). The structured `keyPath` field stays for the callers that
 * legitimately name the file.
 */
export class SecretStoreKeyfileMissingError extends Error {
  readonly code = SECRET_STORE_KEYFILE_MISSING_CODE;
  readonly keyPath: string;

  constructor(keyPath: string) {
    super(
      `the secret store's keyfile is missing while the store still holds entries: ` +
        `refusing to mint a fresh key over them - restore the keyfile to read the stored secrets`,
    );
    this.name = "SecretStoreKeyfileMissingError";
    this.keyPath = keyPath;
  }
}
