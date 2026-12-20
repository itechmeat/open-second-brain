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
| `lock` | `lockSecretKeyfile` in the caller's process | The caller no longer holds the vault key; the keyfile stays wrapped |
| `rotate` | `rotateAgentToken` at the current time, under the writer lock that loads the vault key, so the caller needs a usable key, which publishes the new current generation, the previous generation and its deadline in one atomic `writeTokenStore`; the model splits it | Generation advances, previous generation and deadline unchanged, pending marker set |
| `commitRotate` | No call of its own: the second half of the same atomic write | Previous generation and grace deadline recorded, pending marker clear |
| `revoke` | `revokeAgentToken`, under the same writer lock, so the caller needs a usable key | Status revoked |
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

## Conformance

`tests/verification/secret-custody/conformance.ts` drives the code through
the door with one process per caller (`door-worker.ts`), so the keys a
process holds are that caller's held keys. Two temporary vaults stand for v1
and v2, each with the stored name `canary`, the allowlist `tool echo` and one
minted token; the initial variants are made through the door: `wrapped`
wraps and locks v1, `missing-name` removes the name from v1 and keeps its raw
keyfile.

| Model action | What the adapter does |
| --- | --- |
| `saveSecret` | `setSecret` in the caller's process |
| `wrap` | `unlockSecretKeyfile` then `lockSecretKeyfile` in the caller's process: the code wraps on the first unlock and holds the key, the model's wrap publishes the wrapped keyfile without holding it |
| `commitWrap`, `commitRotate`, `takeover` | No call: the code writes each split write at its first half, and its writer lock is held only inside one operation |
| `unlock`, `lock`, `rotate`, `revoke` | The door call of the table above, in the caller's process |
| `requestInvoke` | `runWithSecret` with the argument vector `tool <a>` and a recording invocation that writes the raw kind in both streams: a clean line, the stored value, or its base64 form |
| `requestAuth` | `resolveAgentForTokenAt` with the current material, the previous material, or one never minted when no previous generation exists, at the code time that stands for the model clock |
| `advance` | The model clock moves; the code time of clock `t` for a rotated vault is its `rotated_at` plus `t - r` grace windows, `r` being the clock of its rotation |
| `crash` | Every caller's process ends; the next command starts a fresh one over the same files |

The replay compares, after every step, the mapped variables `clock`,
`keyForm`, `entries`, `allowArgv`, `held`, `tokenStatus`, `tokenCurrent`,
`tokenPrev`, `hasPrev`, `prevDeadline`, `observations` and `seq`. `pending`,
`rotateAt` and `lockHolder` are the model's own and have no code counterpart.
The projections: `keyForm` from `isEnvelopeBytes` of the keyfile; `entries`
and `allowArgv` from `listSecrets` (the pattern `tool echo` reads as `echo`);
`held` from `storeLockedForThisProcess` in each caller's process;
`tokenStatus` from `listAgentTokensAt`; `tokenCurrent` as the position of the
minted or rotated material whose prefix the record shows; `hasPrev` from the
presence of `rotated_from_hash`, `tokenPrev` as the current generation less
one when it is present, and `prevDeadline` as the rotation clock plus one
window. An invocation observation reads the key form, the caller's held key,
the stored vector and the name's presence in the caller's process before the
call; `executed` is whether the invocation operation was called, whatever
the run returned or threw after it; the protected kind is `leaked` when
either returned stream holds the stored value or its base64 form.

Three fields are left out of one comparison, each where the model holds a
state the code has none for: the token fields of a vault whose rotation is
half written (`pending` is `rotate`), the stored vector of a vault whose name
is absent, and the stored vector of an invocation observation whose name is
absent. The kept trace `credential-rotate-crash` is checked on the model
only: a crash between `rotate` and `commitRotate` leaves a half-published
rotation that the atomic write of the code never shows, and its replay
differs at the crash, which `replay.test.ts` asserts.

## Reproduction

```sh
bun run verify:models --only secret-custody --json
bun tests/verification/secret-custody/traces.ts --check
bun test tests/verification/secret-custody
```
