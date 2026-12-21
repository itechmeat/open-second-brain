# Module `core/brain/policy`

The policy module of Open Second Brain: who may write what, which settings are in force, the freeze actions, the protection targets, vault scope, write binding and the decision ledger, used through its door `src/core/brain/policy/index.ts`. The promises below are tested through that door in `tests/contract/policy-promises.test.ts`, one numbered group per promise, with further cases of promises 4, 5 and 7 in `tests/contract/policy-promise-cases.test.ts`.

The handle groups carry five members that `core/claims` takes from its callers, stated as contract additions so that no claims file reaches an inner policy file: `governCallerNamedWritePath` in the binding group (the caller-named write check of labels and attributes), and `loadBrainConfig`, `loadGuardrailsConfigSafe`, `writeSharedSettingEntries` and `DEFAULT_BRAIN_CONFIG` in the settings group (the schema report read, the ambient guardrails read, the batch write of the schema pack and the default of the unconfirmed window). Each loads with its group at the demand point, so importing the door loads only its pinned closure.

The handle also carries the members `core/rules` takes from its callers, stated as contract additions so that no rule file reaches an inner policy file: the method `rulePolicy`, which loads the settings, permissions and ledger groups and returns the operations the type `RulePolicyPort` names; the settings members `loadBrainConfigDetailedAt`, `loadIntegrityConfigSafe`, `loadIntegrityConfigForWrite`, `getBrainSettingAt`, `carryOverBrainSetting`, `resolveLessonsPromotionScopes` and `resolveWriteApprovalLane`; `loadPermissionsDocumentForAt` in the permissions group; and `appendDecisionLedgerAt` in the ledger group. Each takes its vault and configuration path as arguments. The door adds the types `RulePolicyPort`, `PermissionDecision` and `LessonsPromotionScopesResolution` and no value; the pure facts the rule lifecycle reads lie in the kernel doors, so its pinned closure does not grow.

## State

The module owns no vault-dependent state and no value at module scope: the stance primitives, with the bounded cache of the letters a marker set covers, belong to the `core/paths` kernel, and the untrusted-source fence and intake facts, the schema token grammar, the setting key and the collision command to `core/text`, which policy imports like every other consumer. A handle created by `openPolicy` from an explicit context owns one run memo for the settings fold and the write binding, emptied on close; the memo is reused only by a caller that passes it. A direct entry point kept for an unmigrated caller reads what it needs on every call and keeps no answer between calls. A lent store stays with its owner and is never closed by the handle. The vault owns its permissions document, its settings file and its decision ledger; policy only decides and reports on them, and publication belongs to storage.

## Promises

1. Only a shared document whose winning record has human authority takes precedence. Only an unswitched vault may fall back to its file. Absence, malformed content, lost shards and unavailable shared storage stay distinct answers.
2. Canonical targets match before blanket entries, then deny, ask, allow and document order at equal scope, before the agent override, the assigned role and the default. Equivalent path spellings and credential routes preserve the entire decision.
3. Ledger append reports failure with an audit reason. Queries filter inclusive bounds in deterministic order before limiting, and a dry run appends no row.
4. Settings respect source, validation and authority: legacy edits, device overrides, store-only reads, no-op writes, operator-only keys, stronger list entries and a change between read and append each keep their result.
5. Freezing twice preserves the first marker. Lifting twice records only one removal. An unreadable marker blocks content. A named path must satisfy the applicable scope and binding checks.
6. Cancellation beats expiry at a safeguard checkpoint. A zero timeout disables only the deadline. The exact deadline holds at a supplied clock.
7. Vaults do not affect each other.
