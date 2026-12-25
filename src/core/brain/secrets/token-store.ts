/**
 * Named per-agent MCP token store (write-side-trust, Task 3).
 *
 * One operator-minted credential per agent, so an HTTP caller's identity
 * comes from what it PRESENTS rather than from process config. The
 * store is hash-at-rest by design decision (t_85059d6d), not custody
 * ciphertext: `sha256(tokenMaterial)` sits beside a non-secret prefix in
 * `<vault>/.open-second-brain/secrets/mcp-tokens.json` (0600, owner ACL
 * on Windows through the custody targets beside `secrets.json`), and a
 * plaintext-equivalent token never exists after the mint answer returns
 * it exactly once. Verification therefore never needs the passphrase
 * envelope - locking the custody store must not be an authentication
 * outage, which is the property the ciphertext design could not give.
 *
 * Every mint, rotation, limit and revocation appends a no-values record to the
 * secret-custody audit, the same trail `secrets.json` writes. Names are
 * `mcp_token_<slug>` - underscores only - so a `$secret:NAME` reference
 * (whose grammar admits no dashes) can address them. Reads go through an
 * mtime cache, so a rotation or revocation performed by another process
 * (the CLI) takes effect on this one's next resolve without a restart.
 *
 * On a switched machine (design D14 item 15) the token map lives in
 * device config (`mcp-tokens.json` beside the machine config,
 * `device-token-path.ts`), which the MCP transport reads first: minting,
 * rotation and revocation write there (starting from the per-vault map
 * when no device copy exists yet), under a device-local lock; the
 * custody audit goes where the audit writer routes it (the store), so
 * nothing is written into the vault.
 *
 * A record may carry a limit: an access (`read` or `write`) and an end.
 * {@link limitsOf} is the one place that says what the two members mean,
 * for the resolve, for the map of a rollback and for the listing. A map in
 * which any record carries one is written in a newer version of the format,
 * so a release that knows no limits refuses it as a whole instead of
 * reading a limited token as a full one ({@link tokenMapVersion}).
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { renameWithRetry } from "../../fs-atomic.ts";
import { stampKey } from "../../fs/index.ts";
import { normalizeAgentArgument } from "../../paths/index.ts";
import { appendAuditRecord } from "../../reliability/audit.ts";
import { SECRET_CUSTODY_AUDIT_DIR } from "../audit-dirs.ts";
import { brainDirsForWrite } from "../paths.ts";
import { isoSecondAt, requireOwnerProtection } from "../../paths/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";
import type { OwnerProtection } from "../../paths/index.ts";
import { withLocalLock } from "../../store/local-lock.ts";
import { isStoreOnly } from "../../store/store-only.ts";
import { deviceTokenStorePath } from "./device-token-path.ts";
import { tokenStorePath, withSecretsLock } from "./store.ts";

/**
 * Whether the token map of `vault` lives in device config on the machine
 * `configPath` names (entry code resolves the default location and hands
 * it over). Fails
 * closed: a mode check that throws propagates, so a revocation is never
 * written to the per-vault map while the server reads the device copy.
 */
function tokensInDeviceConfig(vault: string, configPath: string): boolean {
  return isStoreOnly({ vault, configPath });
}

/** The token file the writers write: the device-config copy once switched. */
function writePath(vault: string, configPath: string, protectToOwner: OwnerProtection): string {
  return tokensInDeviceConfig(vault, configPath)
    ? deviceTokenStorePath(configPath)
    : tokenStorePath(vault, protectToOwner);
}

/**
 * The token file a reader of `vault` reads, or `null` when there is none:
 * the device-config copy once switched (the per-vault map until a writer
 * first writes the copy), the per-vault map before; with no vault, the
 * device-config copy when it exists. The one rule the writers here and
 * the MCP transport (`core/serving/token-source.ts`) share, so they always name
 * the same file for one machine config.
 */
export function tokenMapReadPath(
  vault: string | null,
  configPath: string,
  protectToOwner: OwnerProtection,
): string | null {
  requireOwnerProtection(protectToOwner);
  const device = deviceTokenStorePath(configPath);
  if (vault === null) return existsSync(device) ? device : null;
  if (!tokensInDeviceConfig(vault, configPath)) return tokenStorePath(vault, protectToOwner);
  return existsSync(device) ? device : tokenStorePath(vault, protectToOwner);
}

function readPath(vault: string, configPath: string, protectToOwner: OwnerProtection): string {
  return tokenMapReadPath(vault, configPath, protectToOwner)!;
}

/** The write guard and lock of a token write, by where the map lives. */
function withTokenWrite<T>(
  vault: string,
  configPath: string,
  protectToOwner: OwnerProtection,
  fn: () => T,
): T {
  if (!tokensInDeviceConfig(vault, configPath)) {
    assertVaultIdentityForWrite(vault);
    return withSecretsLock(vault, fn, protectToOwner);
  }
  const path = deviceTokenStorePath(configPath);
  mkdirSync(dirname(path), { recursive: true });
  return withLocalLock(path, fn);
}

/** The version of a map in which no record carries a limit. */
export const MCP_TOKENS_SCHEMA_VERSION = 1;

/**
 * The version of a map in which a record carries a limit. Releases without
 * limits refuse every version but the first.
 */
export const MCP_TOKENS_LIMITED_SCHEMA_VERSION = 2;

/** How much of the material the non-secret display prefix keeps. */
export const TOKEN_PREFIX_LENGTH = 12;

/**
 * How long the PREVIOUS material keeps authenticating after a rotation.
 *
 * Rotation replaces the stored hash in place, and the caller that holds
 * the old material learns the new one only when its operator places it -
 * an environment variable, a `$secret:` entry, a hand-edited HTTP client.
 * Killing the old hash at the instant of rotation turned every placement
 * window into an authentication outage on the caller's side, with the
 * new material printed and nowhere safe to put it yet. The hash a
 * rotation replaced therefore stays resolvable for this long after
 * `rotated_at`, then stops resolving on its own - no revoke needed, and
 * a second rotation moves the window to the newest replaced hash.
 * Revocation itself stays immediate: the window is a rotation courtesy
 * for placing new material, never a reprieve for a withdrawn credential.
 */
export const ROTATION_GRACE_MS = 10 * 60 * 1000;

/** The material prefix: short, recognisable in a config, not a secret. */
const MATERIAL_PREFIX = "o2bt_";

/**
 * `mcp_token_<slug>` - underscores only, lowercase, so the name is a
 * legal `$secret:NAME` body (no dashes) and a legal env-var tail.
 */
const TOKEN_NAME_RE = /^mcp_token_[a-z0-9_]+$/;

export type McpTokenStatus = "active" | "revoked";

/** What the holder of a token may do: read alone, or read and write. */
export type McpTokenAccess = "read" | "write";

/**
 * A change of a token's limits. A member left out leaves that limit as it
 * is; the access `write` and the end `null` take it away.
 */
export interface McpTokenLimitChange {
  readonly access?: McpTokenAccess;
  /** An ISO 8601 instant with a zone, or `null` for no end. */
  readonly expiresAt?: string | null;
}

/** The stored view of one token. No member ever carries the material. */
export interface McpTokenRecord {
  name: string;
  agent: string;
  status: McpTokenStatus;
  /** sha256(tokenMaterial), hex - the at-rest form, verified constant-time. */
  token_hash: string;
  /** A non-secret cut of the material front, for listings. */
  token_prefix: string;
  created_at: string;
  rotated_at?: string;
  /**
   * The hash a rotation replaced, kept resolvable beside the current one
   * for {@link ROTATION_GRACE_MS} past `rotated_at`. Optional so the file
   * format stays additive and version-tolerant: a store written before
   * the field existed reads unchanged, and an older build reading a store
   * that carries it simply ignores the unknown member. Never a secret -
   * the same sha256 at-rest form as `token_hash`.
   */
  rotated_from_hash?: string;
  /**
   * What the holder may do; absent means write. Typed as the text the file
   * holds: a value that is not known allows reading only
   * ({@link limitsOf}).
   */
  access?: string;
  /**
   * The instant from which the token authenticates nothing; absent means
   * no end, a value that is no instant that it has passed.
   */
  expires_at?: string;
}

interface TokenStoreFile {
  readonly tokens: Record<string, McpTokenRecord>;
}

/** The two limit members of a record, as a file holds them. */
export interface McpTokenLimitMembers {
  readonly access?: unknown;
  readonly expires_at?: unknown;
}

const INSTANT_RE = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The epoch milliseconds of an ISO 8601 instant that names its zone, or null.
 * `Date.parse` alone reads far more: a bare year, a day, a time in the zone
 * of whoever reads it, and a day the calendar does not have.
 */
export function instantMs(value: unknown): number | null {
  const day = typeof value === "string" ? INSTANT_RE.exec(value)?.[1] : undefined;
  if (day === undefined) return null;
  const midnight = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(midnight) || !new Date(midnight).toISOString().startsWith(day)) return null;
  const ms = Date.parse(value as string);
  return Number.isNaN(ms) ? null : ms;
}

/** Whether a record carries a limit, whatever its value and its status. */
export function carriesTokenLimit(record: McpTokenLimitMembers): boolean {
  return record.access !== undefined || record.expires_at !== undefined;
}

/**
 * What the stored members of a record allow. Absent members are the token of
 * before: it may write and has no end. Every access but `write` may only
 * read, and an end that is no instant has passed, so a value nobody defined
 * never gives more.
 */
export function limitsOf(record: McpTokenLimitMembers): { mayWrite: boolean; endsAtMs: number } {
  return {
    mayWrite: record.access === undefined || record.access === "write",
    endsAtMs:
      record.expires_at === undefined
        ? Number.POSITIVE_INFINITY
        : (instantMs(record.expires_at) ?? Number.NEGATIVE_INFINITY),
  };
}

/**
 * The narrower of two records' limits, member by member: reading over
 * writing and the earlier end. For a map that takes over what another map
 * says about the same token.
 */
export function narrowerTokenLimits(
  a: McpTokenLimitMembers,
  b: McpTokenLimitMembers,
): McpTokenLimitMembers {
  const [left, right] = [limitsOf(a), limitsOf(b)];
  const access = left.mayWrite && !right.mayWrite ? b.access : a.access;
  const end = right.endsAtMs < left.endsAtMs ? b.expires_at : a.expires_at;
  return {
    ...(access === undefined ? {} : { access }),
    ...(end === undefined ? {} : { expires_at: end }),
  };
}

/** The version a map of these records is written in. */
export function tokenMapVersion(tokens: Readonly<Record<string, McpTokenLimitMembers>>): number {
  return Object.values(tokens).some(carriesTokenLimit)
    ? MCP_TOKENS_LIMITED_SCHEMA_VERSION
    : MCP_TOKENS_SCHEMA_VERSION;
}

export class McpTokenStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpTokenStoreError";
  }
}

/**
 * A mint refused for the agent it named: a blank or placeholder name, one
 * the identity layer treats as absent ({@link isPlaceholderAgentName}). A
 * credential under such a name would give its holder an identity no log
 * can tell from any other holder of the same name, so the mint is where
 * it stops. The surfaces that mint present it as a usage refusal: the
 * operator names another agent.
 */
export class McpTokenPlaceholderAgentError extends McpTokenStoreError {
  constructor(message: string) {
    super(message);
    this.name = "McpTokenPlaceholderAgentError";
  }
}

/**
 * Whether `agent` names no one: blank, or one of the placeholder names
 * the identity layer drops from a caller's own `agent` argument. A token
 * minted before the mint refused such a name still authenticates; the
 * token listing and the doctor are what flag it.
 */
export function isPlaceholderAgentName(agent: string): boolean {
  return normalizeAgentArgument(agent) === null;
}

const EMPTY_STORE: TokenStoreFile = Object.freeze({
  tokens: Object.freeze({}),
});

/** The name rule every writer enforces. */
export function isValidMcpTokenName(name: string): boolean {
  return TOKEN_NAME_RE.test(name);
}

// ----- Writers ---------------------------------------------------------------

/**
 * Mint one named token for `agent`. The material rides the RETURN VALUE
 * exactly once - print it, or lose it - and only the hash is persisted.
 * An existing name (active or revoked) refuses with a message naming
 * rotate: a second mint over a live name would silently orphan a
 * credential some agent still holds. A placeholder agent name refuses
 * with {@link McpTokenPlaceholderAgentError}: every writer would record
 * the credential's calls under a name that is nobody in particular.
 * `limits` are the limits the token is born with, so it never exists
 * without them.
 */
export function mintAgentToken(
  vault: string,
  name: string,
  agent: string,
  configPath: string,
  protectToOwner: OwnerProtection,
  limits: McpTokenLimitChange = {},
): { tokenMaterial: string; record: McpTokenRecord } {
  requireOwnerProtection(protectToOwner);
  const cleanName = validatedName(name);
  const cleanAgent = validatedAgent(cleanName, agent);
  const tokenMaterial = mintMaterial();
  const record = withLimits(
    {
      name: cleanName,
      agent: cleanAgent,
      status: "active",
      token_hash: hashOf(tokenMaterial),
      token_prefix: tokenMaterial.slice(0, TOKEN_PREFIX_LENGTH),
      created_at: isoSecondAt({ nowMs: Date.now() }),
    },
    limits,
  );
  withTokenWrite(vault, configPath, protectToOwner, () => {
    const file = readTokenStore(vault, configPath, protectToOwner);
    if (file.tokens[cleanName] !== undefined) {
      throw new McpTokenStoreError(
        `token ${JSON.stringify(cleanName)} already exists; use rotate to replace its material`,
      );
    }
    writeTokenStore(vault, configPath, protectToOwner, {
      tokens: { ...file.tokens, [cleanName]: record },
    });
  });
  auditToken(vault, "mcp_token_minted", cleanName, {
    agent: cleanAgent,
    ...(carriesTokenLimit(record) ? auditedLimits(record) : {}),
  });
  return { tokenMaterial, record };
}

/**
 * Re-mint the material under an existing name: new hash, new prefix,
 * `rotated_at` stamped, `created_at` kept. The PREVIOUS hash stays
 * resolvable beside the new one for {@link ROTATION_GRACE_MS} (recorded
 * as `rotated_from_hash`), so the caller still holding the old material
 * authenticates while the new one is being placed and dies when the
 * window closes - the next resolve picks all of this up with no server
 * restart (the mtime cache re-reads). The limits of the record stay, for
 * the new material and for the replaced one in its window. A revoked record
 * refuses - revocation is terminal; mint a new name to start over.
 */
export function rotateAgentToken(
  vault: string,
  name: string,
  configPath: string,
  protectToOwner: OwnerProtection,
): { tokenMaterial: string; record: McpTokenRecord } {
  requireOwnerProtection(protectToOwner);
  const cleanName = validatedName(name);
  const tokenMaterial = mintMaterial();
  let agent = "";
  withTokenWrite(vault, configPath, protectToOwner, () => {
    const file = readTokenStore(vault, configPath, protectToOwner);
    const existing = file.tokens[cleanName];
    if (existing === undefined) {
      throw new McpTokenStoreError(`unknown token: ${JSON.stringify(cleanName)}`);
    }
    if (existing.status === "revoked") {
      throw new McpTokenStoreError(
        `token ${JSON.stringify(cleanName)} is revoked; mint a new name instead of rotating it`,
      );
    }
    agent = existing.agent;
    writeTokenStore(vault, configPath, protectToOwner, {
      tokens: {
        ...file.tokens,
        [cleanName]: {
          ...existing,
          token_hash: hashOf(tokenMaterial),
          token_prefix: tokenMaterial.slice(0, TOKEN_PREFIX_LENGTH),
          rotated_at: isoSecondAt({ nowMs: Date.now() }),
          rotated_from_hash: existing.token_hash,
        },
      },
    });
  });
  auditToken(vault, "mcp_token_rotated", cleanName, { agent, replaced: true });
  return {
    tokenMaterial,
    record: readTokenStore(vault, configPath, protectToOwner).tokens[cleanName]!,
  };
}

/**
 * Change the limits of one token that is not revoked; every other record
 * stays as it is, and the next resolve holds the holder to the change. A
 * limit that `change` takes away leaves the record without its member, so a
 * map without limits is again one that every release reads. A token past its
 * end can be given another one: ending is no revocation.
 */
export function limitAgentToken(
  vault: string,
  name: string,
  change: McpTokenLimitChange,
  configPath: string,
  protectToOwner: OwnerProtection,
): McpTokenRecord {
  requireOwnerProtection(protectToOwner);
  const cleanName = validatedName(name);
  let limited: McpTokenRecord | undefined;
  withTokenWrite(vault, configPath, protectToOwner, () => {
    const file = readTokenStore(vault, configPath, protectToOwner);
    const existing = file.tokens[cleanName];
    if (existing === undefined) {
      throw new McpTokenStoreError(`unknown token: ${JSON.stringify(cleanName)}`);
    }
    if (existing.status === "revoked") {
      throw new McpTokenStoreError(
        `token ${JSON.stringify(cleanName)} is revoked; a revoked token authenticates nothing, ` +
          "whatever its limits",
      );
    }
    limited = withLimits(existing, change);
    writeTokenStore(vault, configPath, protectToOwner, {
      tokens: { ...file.tokens, [cleanName]: limited },
    });
  });
  auditToken(vault, "mcp_token_limited", cleanName, {
    agent: limited!.agent,
    ...auditedLimits(limited!),
  });
  return limited!;
}

/**
 * Revoke one token: the record stays (history), the material stops
 * resolving. Unlike a mint or a rotation it goes through when the new map
 * cannot be restricted to its owner, with the protection's own warning: the
 * map holds hashes, and a refusal would leave a withdrawn token live.
 */
export function revokeAgentToken(
  vault: string,
  name: string,
  configPath: string,
  protectToOwner: OwnerProtection,
): boolean {
  requireOwnerProtection(protectToOwner);
  const cleanName = validatedName(name);
  let revoked = false;
  let agent = "";
  withTokenWrite(vault, configPath, protectToOwner, () => {
    const file = readTokenStore(vault, configPath, protectToOwner);
    const existing = file.tokens[cleanName];
    if (existing === undefined || existing.status === "revoked") return;
    agent = existing.agent;
    writeTokenStore(
      vault,
      configPath,
      protectToOwner,
      { tokens: { ...file.tokens, [cleanName]: { ...existing, status: "revoked" } } },
      "warn",
    );
    revoked = true;
  });
  if (revoked) auditToken(vault, "mcp_token_revoked", cleanName, { agent });
  return revoked;
}

// ----- Readers ---------------------------------------------------------------

/** Every record, sorted by name. Metadata only - never the material. */
export function listAgentTokens(
  vault: string,
  configPath: string,
  protectToOwner: OwnerProtection,
): McpTokenRecord[] {
  requireOwnerProtection(protectToOwner);
  return listAgentTokensAt(readPath(vault, configPath, protectToOwner), protectToOwner);
}

/**
 * {@link listAgentTokens} for the token file at `path`: the per-vault
 * file, or the device-config copy a machine with no vault serves
 * ({@link tokenMapReadPath}).
 */
export function listAgentTokensAt(path: string, protectToOwner: OwnerProtection): McpTokenRecord[] {
  requireOwnerProtection(protectToOwner);
  return Object.values(readTokenStoreAt(path, protectToOwner).tokens).toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
}

/**
 * Whether the map holds tokens - the non-empty-map half of the
 * transport's `mcp_tokens_required` enforcement and of the non-loopback
 * bind rule. A record of any status counts, a revoked or an ended one
 * included: a server that requires tokens keeps requiring one after the
 * last token is revoked. Read behind the same mtime cache as
 * {@link resolveAgentForToken}, so minting the first token tightens a
 * running server without a restart.
 */
export function hasAnyAgentToken(
  vault: string,
  configPath: string,
  protectToOwner: OwnerProtection,
): boolean {
  requireOwnerProtection(protectToOwner);
  return hasAnyAgentTokenAt(readPath(vault, configPath, protectToOwner), protectToOwner);
}

/**
 * {@link hasAnyAgentToken} for the token file at `path`: the per-vault
 * file, or the device-config copy a server with no vault reads (design
 * D14 item 15, `src/core/serving/token-source.ts`).
 */
export function hasAnyAgentTokenAt(path: string, protectToOwner: OwnerProtection): boolean {
  requireOwnerProtection(protectToOwner);
  return tokenIndex(path, protectToOwner).holdsTokens;
}

/**
 * Whether a token that is not revoked carries a limit, an ended one
 * included. The server asks at its start: without the credential
 * requirement such a limit binds nobody who leaves the credential out.
 */
export function hasLimitedAgentTokenAt(path: string, protectToOwner: OwnerProtection): boolean {
  requireOwnerProtection(protectToOwner);
  return tokenIndex(path, protectToOwner).holdsLimitedToken;
}

/** A presented credential's agent and token, and whether the stored access lets it write. */
export interface ResolvedAgentToken {
  readonly agent: string;
  readonly name: string;
  readonly mayWrite: boolean;
}

/**
 * Resolve a presented credential to its agent, or null when nothing
 * active matches. The presented material is hashed and compared against
 * every stored hash with timingSafeEqual (fixed 32-byte digests), so no
 * byte of a wrong answer leaks through early exit. The store is read
 * behind an mtime cache, which is what lets a CLI-side rotation take
 * effect here on the next request without a restart; a hash carried over
 * from a rotation resolves beside the current one until its
 * {@link ROTATION_GRACE_MS} window closes and is skipped once it has. A
 * token past its end answers like an unknown one, both materials included.
 */
export function resolveAgentForToken(
  vault: string,
  presented: string,
  configPath: string,
  protectToOwner: OwnerProtection,
  nowMs: () => number,
): ResolvedAgentToken | null {
  requireOwnerProtection(protectToOwner);
  return resolveAgentForTokenAt(
    readPath(vault, configPath, protectToOwner),
    presented,
    protectToOwner,
    nowMs,
  );
}

/**
 * {@link resolveAgentForToken} for the token file at `path` (see
 * {@link hasAnyAgentTokenAt}). `nowMs` is the caller's clock: read once
 * when the index is observed and once again at the checks of the end and the
 * grace, so both are judged at the instant of the request.
 */
export function resolveAgentForTokenAt(
  path: string,
  presented: string,
  protectToOwner: OwnerProtection,
  nowMs: () => number,
): ResolvedAgentToken | null {
  requireOwnerProtection(protectToOwner);
  if (typeof presented !== "string" || presented.length === 0) return null;
  const { active } = tokenIndex(path, protectToOwner, nowMs());
  const digest = hashOf(presented);
  const now = nowMs();
  for (const [storedHash, entry] of active) {
    if (now >= entry.endsAtMs) continue;
    // A grace-window entry past its window answers exactly like an
    // unknown hash - the material is dead, not erroring.
    if (entry.graceUntil !== undefined && now >= entry.graceUntil) continue;
    if (timingSafeEqual(Buffer.from(storedHash, "hex"), Buffer.from(digest, "hex"))) {
      return { agent: entry.agent, name: entry.name, mayWrite: entry.mayWrite };
    }
  }
  return null;
}

// ----- Store file ------------------------------------------------------------

function validatedName(name: string): string {
  const trimmed = name.trim();
  if (!TOKEN_NAME_RE.test(trimmed)) {
    throw new McpTokenStoreError(
      `token name must be mcp_token_<slug> (lowercase [a-z0-9_]): ${JSON.stringify(name)}`,
    );
  }
  return trimmed;
}

function validatedAgent(name: string, agent: string): string {
  const trimmed = agent.trim();
  // A blank name is one the identity layer treats as absent too: the
  // same refusal, so every command answers it as the operator's flag.
  if (trimmed.length === 0) {
    throw new McpTokenPlaceholderAgentError(
      `minting ${name} requires a real agent identity: the agent name is empty. ` +
        "Re-run with --agent <name>.",
    );
  }
  if (isPlaceholderAgentName(trimmed)) {
    throw new McpTokenPlaceholderAgentError(
      `minting ${name} requires a real agent identity: ${JSON.stringify(trimmed)} is a ` +
        "placeholder name the identity layer treats as absent. Re-run with --agent <name>.",
    );
  }
  return trimmed;
}

/** `record` with `change` applied; a limit taken away leaves no member behind. */
function withLimits(record: McpTokenRecord, change: McpTokenLimitChange): McpTokenRecord {
  const next = { ...record };
  if (change.access !== undefined) {
    if (change.access !== "read" && change.access !== "write") {
      throw new McpTokenStoreError(
        `a token's access is read or write, got: ${JSON.stringify(change.access)}`,
      );
    }
    if (change.access === "write") delete next.access;
    else next.access = change.access;
  }
  if (change.expiresAt === null) {
    delete next.expires_at;
  } else if (change.expiresAt !== undefined) {
    if (instantMs(change.expiresAt) === null) {
      throw new McpTokenStoreError(
        "a token's end is an ISO 8601 instant with a zone, got: " +
          JSON.stringify(change.expiresAt),
      );
    }
    next.expires_at = change.expiresAt;
  }
  return next;
}

/** The limits of a record as an audit row states them, an absent one by what it means. */
function auditedLimits(record: McpTokenRecord): Record<string, unknown> {
  // Only an absent access means writing; any other value that is not known only reads.
  const access = record.access === undefined ? "write" : record.access;
  return { access, expires_at: record.expires_at ?? null };
}

function mintMaterial(): string {
  return `${MATERIAL_PREFIX}${randomBytes(32).toString("base64url")}`;
}

function hashOf(material: string): string {
  return createHash("sha256").update(material).digest("hex");
}

function readTokenStore(
  vault: string,
  configPath: string,
  protectToOwner: OwnerProtection,
): TokenStoreFile {
  return readTokenStoreAt(readPath(vault, configPath, protectToOwner), protectToOwner);
}

function readTokenStoreAt(path: string, protectToOwner: OwnerProtection): TokenStoreFile {
  if (!existsSync(path)) return EMPTY_STORE;
  // Same custody posture as `secrets.json`: a store that arrived by copy
  // keeps whatever ACL it came with, and the read re-applies owner-only.
  if (process.platform === "win32") protectToOwner(path, "file");
  const text = readFileSync(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new McpTokenStoreError(`MCP token store is corrupt: ${path}`);
  }
  const version =
    parsed === null || typeof parsed !== "object"
      ? undefined
      : (parsed as { version?: unknown }).version;
  if (version !== MCP_TOKENS_SCHEMA_VERSION && version !== MCP_TOKENS_LIMITED_SCHEMA_VERSION) {
    throw new McpTokenStoreError(`MCP token store is corrupt or from a newer version: ${path}`);
  }
  const tokens = (parsed as { tokens?: unknown }).tokens;
  if (tokens === null || typeof tokens !== "object" || Array.isArray(tokens)) {
    throw new McpTokenStoreError(`MCP token store is corrupt: ${path}`);
  }
  const records: Record<string, McpTokenRecord> = {};
  for (const [key, value] of Object.entries(tokens as Record<string, unknown>)) {
    const record = value as Partial<McpTokenRecord> | null;
    if (
      record === null ||
      typeof record !== "object" ||
      typeof record.name !== "string" ||
      typeof record.agent !== "string" ||
      (record.status !== "active" && record.status !== "revoked") ||
      typeof record.token_hash !== "string" ||
      !/^[0-9a-f]{64}$/.test(record.token_hash) ||
      (record.rotated_from_hash !== undefined &&
        !/^[0-9a-f]{64}$/.test(record.rotated_from_hash)) ||
      (record.rotated_at !== undefined &&
        (typeof record.rotated_at !== "string" || Number.isNaN(Date.parse(record.rotated_at))))
    ) {
      throw new McpTokenStoreError(
        `MCP token store entry ${JSON.stringify(key)} is corrupt: ${path}`,
      );
    }
    // The limit members are not checked here: a value nobody defined narrows
    // its own token (`limitsOf`) and costs no other holder its access.
    records[key] = record as McpTokenRecord;
  }
  return { tokens: records };
}

function writeTokenStore(
  vault: string,
  configPath: string,
  protectToOwner: OwnerProtection,
  file: TokenStoreFile,
  unrestricted: "refuse" | "warn" = "refuse",
): void {
  const path = writePath(vault, configPath, protectToOwner);
  const tmp = `${path}.tmp`;
  // Restricted while it is empty: the folder of the machine config is not
  // the secrets folder. Asked for anew each time, since a restriction is
  // remembered by path and this is another file.
  writeFileSync(tmp, "", { mode: 0o600 });
  if (!protectToOwner(tmp, "file", process.platform, true) && unrestricted === "refuse") {
    rmSync(tmp, { force: true });
    throw new McpTokenStoreError(
      `the MCP token map was not written: ${tmp} could not be restricted to the current user. ` +
        "Resolve the icacls warning above and run the command again",
    );
  }
  const map = { version: tokenMapVersion(file.tokens), tokens: file.tokens };
  writeFileSync(tmp, JSON.stringify(map, null, 2) + "\n");
  renameWithRetry(tmp, path);
  // The writer is the one reader whose cache must not survive its own
  // write: dropping the entry makes the next resolve re-stat, so an
  // in-process rotation takes effect even where the filesystem's mtime
  // granularity would have shown the old entry as fresh.
  cacheByPath.delete(path);
}

// ----- stat cache ------------------------------------------------------------

interface CacheEntry {
  /**
   * The store file's stamp, taken before the read (`fs-stamp.ts`): a
   * rotation in another process that lands in the same tick of the
   * volume's clock at the same size would otherwise keep a rotated-out
   * hash resolving as current here.
   */
  readonly stamp: string;
  readonly index: TokenIndex;
}

/** What the readers of a request ask of one token map. */
interface TokenIndex {
  /** The hashes that resolve while their token has not ended. */
  readonly active: ReadonlyMap<string, HashIndexEntry>;
  /** {@link hasAnyAgentTokenAt}. */
  readonly holdsTokens: boolean;
  /** {@link hasLimitedAgentTokenAt}. */
  readonly holdsLimitedToken: boolean;
}

/** One resolvable hash: the live credential, or a rotation's grace entry. */
interface HashIndexEntry {
  readonly agent: string;
  readonly name: string;
  readonly mayWrite: boolean;
  /** Epoch ms from which the token answers nothing, for both its hashes. */
  readonly endsAtMs: number;
  /** Epoch ms when a grace-window entry dies; absent for the current hash. */
  readonly graceUntil?: number;
}

/** The token index per store path, refreshed when the file changes. */
const cacheByPath = new Map<string, CacheEntry>();

const EMPTY_INDEX: TokenIndex = {
  active: new Map(),
  holdsTokens: false,
  holdsLimitedToken: false,
};

function tokenIndex(
  path: string,
  protectToOwner: OwnerProtection,
  observedAtMs?: number,
): TokenIndex {
  if (!existsSync(path)) {
    cacheByPath.delete(path);
    return EMPTY_INDEX;
  }
  // The stamp is observed at the caller's instant where the caller names
  // one (the resolve, whose grace check the same clock answers) and at
  // the wall clock for the metadata-only readers.
  const stamp = stampKey(statSync(path, { bigint: true }), observedAtMs ?? Date.now());
  const cached = cacheByPath.get(path);
  if (cached !== undefined && cached.stamp === stamp) {
    return cached.index;
  }
  const records = Object.values(readTokenStoreAt(path, protectToOwner).tokens);
  const active = new Map<string, HashIndexEntry>();
  for (const record of records) {
    if (record.status !== "active") continue;
    const entry: HashIndexEntry = {
      agent: record.agent,
      name: record.name,
      ...limitsOf(record),
    };
    active.set(record.token_hash, entry);
    // The rotation grace: the hash this record replaced resolves beside
    // the current one until its window closes. A second rotation
    // overwrites the carried hash, so only the PREVIOUS material is ever
    // kept; skipping a self-equal value keeps a corrupt record from
    // demoting the live hash to a windowed one.
    if (
      record.rotated_from_hash !== undefined &&
      record.rotated_from_hash !== record.token_hash &&
      record.rotated_at !== undefined
    ) {
      const rotatedAt = Date.parse(record.rotated_at);
      if (Number.isFinite(rotatedAt)) {
        active.set(record.rotated_from_hash, {
          ...entry,
          graceUntil: rotatedAt + ROTATION_GRACE_MS,
        });
      }
    }
  }
  const index: TokenIndex = {
    active,
    holdsTokens: records.length > 0,
    holdsLimitedToken: records.some((r) => r.status === "active" && carriesTokenLimit(r)),
  };
  cacheByPath.set(path, { stamp, index });
  return index;
}

// ----- Audit -----------------------------------------------------------------

function auditToken(
  vault: string,
  action: "mcp_token_minted" | "mcp_token_rotated" | "mcp_token_limited" | "mcp_token_revoked",
  name: string,
  details: Record<string, unknown>,
): void {
  appendAuditRecord(
    join(brainDirsForWrite(vault).log, SECRET_CUSTODY_AUDIT_DIR),
    {
      timestamp: new Date().toISOString(),
      actor: "cli",
      action,
      target: name,
      ok: true,
      details,
    },
    vault,
  );
}
