# Module `core/brain/secrets`

The domain module of Open Second Brain that holds the custody of credentials: it keeps the encrypted store of a vault, decides who may use a stored value, hands a value to one allowlisted command through a host invocation, scrubs what that command returns, and reads and writes the per-name MCP token map. It is used through its door, `src/core/brain/secrets/index.ts`; the promises below are tested through that door in `tests/contract/secret-custody-promises.test.ts`, one numbered group per promise.

The door exports `copyOwnerOnly` and `ensureOwnerOnlyRoot` of `owner-copy.ts`, the owner-only copies a composer of the store migration hands to it. No file of the migration imports the door for them.

## State

The module owns, per vault, the secret custody directory in the device-local state of the vault: the ciphertext store `secrets.json`, its keyfile (raw, or passphrase-wrapped as an envelope), the MCP token map `mcp-tokens.json` and the git-exclusion marker of that directory. It owns the per-vault attestation key paths that the sync exposure check reads beside the store. On a switched machine the token map lives beside the machine configuration file. It owns the no-values custody audit trail under the log folder of the vault, and the staging folder of a legacy adoption, which exists only while the adoption runs. Two process-wide holders serve this process only and depend on no vault: the unlocked key per resolved keyfile path and the token index per token map path. Every other value it computes is returned to the caller. The module starts no process and reads no environment besides the passphrase offer and the carried reads of the two reference files; the caller supplies owner protection, the secret invocation, the clock and every path.

## Promises

1. Owner-protected writes preserve identity checks, locking, legacy adoption and metadata-only listing. Read-only lookup preserves reference precedence and never stamps use or audits an execution.
2. First unlock wraps and verifies. Lock, wrong offers, missing keys and unwrap preserve their distinct effects and refusals. A held key serves the read-only resolve, so literal redaction keeps working after unlock.
3. Only an allowed argv runs. Both streams, persisted commands and outward diagnostics keep their exact detection and redaction behaviour. Resolution, usage and decision audit ordering are preserved even on denial.
4. A bundle round trip preserves authorized entries. Scan and reseal metadata on export. Authentication, identifier and collision failures are rejected before publishing entries.
5. Token readers follow the writer's map, including the switch and no-vault cases. Only active or still eligible previous material authenticates, and only before the end of its token. Revocation ends both. A token may carry an access and an end, set through `limitAgentToken`; a value nobody defined gives no more than reading, or no access at all where the end cannot be read. A map with a limited record is written in the newer format `tokenMapVersion` names, which a release without limits refuses as a whole. `hasLimitedAgentTokenAt` says whether a map holds a limit, and `narrowerTokenLimits` joins two limits to the narrower one for the rollback of the store migration.
6. Vaults do not affect each other. Interleaved operations on two temporary vaults with separate stores in one process isolate keys, metadata, indexes and decisions through the path-keyed holders; locking one store leaves the other usable, an offer consumed by one keyfile unlocks no other, and both stores end locked, including on failure. Independent readers of the same files see each other's writes.

## Exceptions

- S1 the held keys (`HELD_KEYS` in `envelope.ts`, keyed by resolved keyfile path): until `openSecretKeys(context)` holds the value
- S2 the process-wide holder of the keys: until `openSecretKeys(context)` is a handle with `close()` and the resolver, attestation signing and the token source take the door through it
- S1 the token indexes (`cacheByPath` in `token-store.ts`, keyed by token map path): until `openTokenIndex(context)` holds the value
- S2 the process-wide holder of the indexes: until `openTokenIndex(context)` is a handle with `close()` that composition opens per process and per resolved path
