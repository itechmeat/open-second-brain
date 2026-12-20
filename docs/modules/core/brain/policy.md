# Module `core/brain/policy`

The policy module of Open Second Brain: who may write what, which settings are in force, the freeze actions, the protection targets, vault scope, write binding and the decision ledger, used through its door `src/core/brain/policy/index.ts`. The promises below are tested through that door in `tests/contract/policy-promises.test.ts`, one numbered group per promise, with further cases of promises 4, 5 and 7 in `tests/contract/policy-promise-cases.test.ts`.

## State

The module owns no vault-dependent state at module scope; the one module-scope value left is a bounded cache of the letters a marker set covers, which depends on no vault. A handle created by `openPolicy` from an explicit context owns one run memo for the settings fold and the write binding, emptied on close; the memo is reused only by a caller that passes it. A direct entry point kept for an unmigrated caller reads what it needs on every call and keeps no answer between calls. A lent store stays with its owner and is never closed by the handle. The vault owns its permissions document, its settings file and its decision ledger; policy only decides and reports on them, and publication belongs to storage.

## Promises

1. Only a shared document whose winning record has human authority takes precedence. Only an unswitched vault may fall back to its file. Absence, malformed content, lost shards and unavailable shared storage stay distinct answers.
2. Canonical targets match before blanket entries, then deny, ask, allow and document order at equal scope, before the agent override, the assigned role and the default. Equivalent path spellings and credential routes preserve the entire decision.
3. Ledger append reports failure with an audit reason. Queries filter inclusive bounds in deterministic order before limiting, and a dry run appends no row.
4. Settings respect source, validation and authority: legacy edits, device overrides, store-only reads, no-op writes, operator-only keys, stronger list entries and a change between read and append each keep their result.
5. Freezing twice preserves the first marker. Lifting twice records only one removal. An unreadable marker blocks content. A named path must satisfy the applicable scope and binding checks.
6. Cancellation beats expiry at a safeguard checkpoint. A zero timeout disables only the deadline. The exact deadline holds at a supplied clock.
7. Vaults do not affect each other.
