# Source packet of secret custody

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
custody model of Open Second Brain. Every invariant of `invariants.md` is written
from the clauses quoted here and from the public type declarations named at the
end, never from the implementation or its tests. Each clause is cited by its
document and heading.

## S1. Authorized invocation

Document: `openspec/changes/secret-custody-door/specs/secret-custody-module/spec.md`,
requirement "Authorized invocation".

> An invocation SHALL require a usable key and a matching argument vector. The module SHALL pass the exact vector it matched to the host invocation operation, which SHALL capture only the caller directory. Only the existing minimal child environment and declared injection SHALL be supplied.

> When the command does not match ... no invocation occurs and the existing refusal and scrubbed denial record are produced.

## S2. Protected persistence and read-only resolution

Document: the same specification, requirement "Protected persistence and read-only resolution".

> The module SHALL preserve identity checks, writer exclusion, owner protection, encrypted bytes and metadata semantics. Availability and listing SHALL reveal no value.

## S3. Key authority follows the keyfile

Document: the same specification, requirement "Key authority follows the keyfile".

> The first unlock SHALL serialize wrapping and verify before holding the key. The host offer SHALL be consumed at most once per process on demand. Lock and successful unwrap SHALL clear the held material. Refusals SHALL preserve the prior durable key.

> When a caller locks a wrapped store and attempts key use without another valid unlock ... the store refuses use while metadata remains listable.

## S4. Unchanged redaction

Document: the same specification, requirement "Unchanged redaction".

> Detection and redaction SHALL preserve the existing results for the same inputs and options, including known literals, token patterns, structured values, private regions and scan truncation. A protected result SHALL contain no supplied synthetic secret. Usage and audit records SHALL retain their current order, fields and scrubbing.

> When an allowed invocation echoes the stored synthetic value `CustodyCanary7042` in both streams beside harmless text ... each returned stream contains `***REDACTED***` in its place and retains the harmless text ... and the exit status is preserved and neither the CLI, MCP response nor persisted custody audit contains the value.

## S5. Token readers follow publication

Document: the same specification, requirement "Token readers follow publication".

> Token readers SHALL follow the existing vault and device selection rule and observe changes without restart. Only active material or its immediately previous generation within the rotation grace period SHALL authenticate. Revoked or expired material SHALL confer no authority.

> When the previous token is presented immediately before and exactly at the end of grace ... it authenticates only before the deadline and the current active token still authenticates.

## S6. Independent custody in one process

Document: the same specification, requirement "Independent custody in one process".

> Vaults SHALL NOT affect each other: the module SHALL isolate independent vaults and keyfiles, including through the process-wide holders under their recorded exceptions, while preserving visibility of published changes to readers of the same store.

## S7. Tier 2 evidence is enforceable

Document: the same specification, requirement "Tier 2 evidence is enforceable".

> The custody model SHALL check invocation authority, protected results and token authority with controls and reachable witnesses at the stated bound.

Document: `openspec/changes/secret-custody-door/design.md`, heading "Contract and tests".

> Model two callers, two vaults, one name in each, two distinct requests, two token generations, time before and at expiry, and eight steps. Assume atomic replacement and authenticated encryption as primitives.

## S8. Public declarations

The public types and results the model reads, as declarations only:
`SecretContext` and `SecretInvocation` from the custody context, `RunWithSecretResult`
with its `exitCode`, `stdout` and `stderr`, `SecretMetadata` with name, environment
variable and allowlist, `McpTokenRecord` with status, hash, prefix and rotation fields
and the optional `access` and `expires_at`, `McpTokenLimitChange` with an access and an end,
and the errors `SecretStoreLockedError`, `SecretStoreKeyfileMissingError`,
`SecretExecDeniedError`, `McpTokenStoreError` and `EnvelopeRefusalCode`.

## S9. The access and the end of a token

Document: `openspec/changes/shared-server-lifecycle-scoped-tokens/specs/mcp-token-limits/spec.md`,
requirement "A token carries its access and its end".

> A token record MAY carry an access (`read` or `write`) and an end. A token without them SHALL behave as before: it may write and has no end. An access value that is not known SHALL allow reading only, and an end that cannot be read SHALL count as passed. A request that presents a token past its end SHALL get the same answer as one that presents an unknown token.

> When a token ends at an instant, and is presented immediately before it and exactly at it ... the first request is answered and the second gets the answer of an unknown token.

The same document, requirement "A request acts inside the access of its token".

> The access SHALL be read from the stored record of the presented token, never from the request or the configuration of the caller.

The same document, requirement "Only the command line changes a limit, for one token, at the next request".

> A change SHALL hold at the next request without a restart, also on a connection that is already open, and SHALL leave every other token as it was.

> When a read token is rotated ... its new material may read and not write.
