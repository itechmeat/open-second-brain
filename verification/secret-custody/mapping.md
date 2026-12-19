# Mapping of the custody model to the door

How the symbols of the custody model of Open Second Brain translate into calls of
the declared module and its public declarations. The action names are the model's
steps; the calls are the door operations and their function names.

## Translation contract

1. A caller symbol is one caller context. A vault symbol is one resolved vault.
   The model translates symbols and observations only; it supplies no default,
   reorders nothing and leaves out no mapped field.
2. Durable state maps to the published files of a vault: key form to the keyfile
   state read by `unlockKeyfile`, `wrapKeyfile`, `heldKeyOrRefusal` and
   `storeLockedForThisProcess`, entries and stored vectors to `setSecret`,
   `listSecrets` and `removeSecret`, token state to `mintAgentToken`,
   `rotateAgentToken`, `revokeAgentToken`, `listAgentTokensAt` and
   `resolveAgentForTokenAt`, and writer exclusion to the operation lock around
   a write.
3. Process-held authority maps to the held key selected by the resolved keyfile
   path in `unlockKeyfile` and cleared by `lockSecretKeyfile` and
   `unwrapSecretKeyfile`; a crash drops process-held authority only.

## Actions

| Model action | Door call and function names | Observation |
| --- | --- | --- |
| `saveSecret` | `setSecret` and `listSecrets`; a valid key and the writer lock | Entry present; the creation of a missing keyfile is not explored |
| `wrap` | The wrap of the first `unlockSecretKeyfile`: `wrapKeyfile` under `withSecretsLock`, with the required owner-protection input, replacing the raw keyfile in one atomic write | Key form wrapped, pending write marker set |
| `commitWrap` | No call of its own: the second half of the same atomic write, which the model splits | Key form wrapped, pending marker clear; the model clears every held key of the vault here, an unlock between the halves included, which the single atomic write of the code does not do |
| `unlock` | `unlockSecretKeyfile` holding the key after its wrap, `unlockKeyfile` with the passphrase, or `heldKeyOrRefusal` | The caller holds the vault key |
| `rotate` | `rotateAgentToken` at the current time, which publishes the new current generation, the previous generation and its deadline in one atomic `writeTokenStore`; the model splits it | Generation advances, previous generation and deadline unchanged, pending marker set |
| `commitRotate` | No call of its own: the second half of the same atomic write | Previous generation and grace deadline recorded, pending marker clear |
| `revoke` | `revokeAgentToken` | Status revoked |
| `requestInvoke` | `runWithSecret` with the required invocation operation and owner protection, `SecretExecDeniedError` on refusal, and the CLI, MCP tool and stream redaction | An invocation observation with raw key facts, stored vector, name presence, raw kind and protected result kind |
| `requestAuth` | `resolveAgentForTokenAt` and `hasAnyAgentTokenAt` with the required time reader and owner protection | An authentication observation with raw status, generation, previous flag, deadline and time |
| `advance` | The required time reader passed to `resolveAgentForTokenAt` | Time moves before, to and after the grace deadline |
| `crash` | Loss of the process that held the key; the durable files stay whole by the atomic replacement assumption and any pending write marker clears | Held keys cleared, partial durable key or token write remains |
| `takeover` | A rival taking the writer lock after its holder is judged gone; writes still replace atomically | Lock holder changes |

## Fold and observations

The fold of a reader computes the process-held use of a key from the raw form
and the path-keyed holder; a wrapped store without the held key is unusable. An
invocation executes only when the name exists, the key is usable and the
argument vector matches the stored vector; a refusal writes no result. The
protected output removes the synthetic secret from a literal or transformed
echo. A token is valid only with active status, and then for the current
generation, or for a recorded previous generation equal to the current one
minus one presented strictly before the deadline.

## Reproduction

```sh
bun run verify:models --only secret-custody --json
bun tests/verification/secret-custody/traces.ts --check
```
