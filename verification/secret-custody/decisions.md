# Decisions of the custody model

The choices of the custody model of Open Second Brain and why they were made.
The rules are those of [the verification rules](../../docs/verification.md); the
design is the change `secret-custody-door`.

## Boundary

Inside the model are two callers c1 and c2, two vaults v1 and v2 with one stored
name in each, the durable key form (`raw` or `wrapped`; the model names a `missing` form that
no initial state or action reaches, so the creation of a missing keyfile by
`setSecret` lies outside the explored states), the entries,
the stored argument vector of each name, the held keys of each caller, two
token generations with their status, previous generation and grace deadline, a
pending-write marker for the keyfile replacement and the token rotation, the
writer lock holder of each vault, the observation log and the clock instants
-1, 0 and 1, with the grace deadline one unit after the rotation instant. The environment
chooses callers, vaults, argument vectors from the stored allowlist domains,
token generations, repeated and reordered requests, time steps, writer lock
takeovers and crashes, and the initial state is fresh, wrapped or missing the
stored name. Atomic file replacement and authenticated encryption are
primitives. The model splits the keyfile replacement and the token rotation
into two steps each, so a crash between the halves has a state in every row.
The code writes each in one atomic replacement (`wrapKeyfile`, and
`rotateAgentToken` through `writeTokenStore`), so the split over-approximates
it: every state of the code is a state of the model, and the states between
the halves have no counterpart in the code.

## Outside the model

Ciphertext bytes, passphrase derivation, filesystem permissions, the host child
process and its environment list, audit file encoding, the secret reference
grammar, bundle expedience, MCP transports, network peers and the text of real
credential values. The model uses symbolic secrets and symbolic stream results;
it never holds a credential or an endpoint value.

## State and observations

Durable state is the key form of each vault, whether the stored name exists,
the stored argument vector, the token status, current and previous generation,
previous-generation presence and grace deadline, the pending write marker and
its rotation instant, and the writer lock holder. Process-held authority is the
set of vaults each caller unlocked. Each action computes its observation from
those state facts through the mechanism of the code: an invocation checks the
stored name, the stored argument vector and the usable key and records the raw
facts (key form, held key, requested and stored vector, name presence, raw
output kind and protected result kind); an authentication request reads the
published token facts and the clock and records the raw token snapshot and the
decision. The redaction mechanism selects the literal redaction, the
transformed path or a clean result; the token mechanism reads the active
status, the current generation or the previous generation before its deadline.
Invariants read the raw observation facts against their specification, never a
flag, with one exception: `protectionClean` reads the protected result kind the
redaction step yields and checks it against the raw fact of a secret in the
output.

## Guided export

Each machine is parameterized by `guided`, `INITIAL` and `SCHEDULE`. The
ordinary model and the controls take `guided = false` with an empty schedule, so
every choice explores its whole domain. The trace export takes `guided = true`
with one named schedule, which narrows each choice to the scheduled value and
leaves every guard, rule and observation unchanged. The declaration
`const guided: bool` and the instance bindings `guided = false` and
`guided = true` name the parameter; every use of it is one of three forms,
which `tests/verification/secret-custody/guided.ts` checks:

1. a choice `nondet <name> = <domain>.filter(c => not(guided) or c == <scheduled choice>).oneOf()`, the whole line;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

The trace tool is the one in the rule-lifecycle test folder.

## Model layout

`model.qnt` holds the pure definitions and the one machine with its observation
and invariant definitions; `controls.qnt` holds the three negative controls,
each instantiating the same machine with one weakened rule:
`SKIP_INVOCATION_GUARD` lets the invocation transition execute without the key
and vector check; `DROP_LITERAL_REDACTION` leaves a literal synthetic secret in
the protected result; `INCLUSIVE_GRACE` accepts the previous token generation
at the end of grace.

## Failure reading

A control failure names its invariant; the difference from the ordinary model is
the weakened rule and not an unrelated guard. A witness failure shows the
restricted situation is reached in the ordinary model: an invalid invocation
attempt, raw output that carried a synthetic secret before protection, or a
presentation of a revoked or expired generation.

## Bounds and assumptions

The table is held to `checks.json` by the protocol's checks: one row per
invariant id with that id's `maxSteps`. Time choices are absolute clock
instants; a rotation at instant t sets the grace deadline at t + 1, so before,
at and after the deadline are all reached only after a rotation at -1. The limit of two generations is the current and
the previous one. The store holds one stored argument vector per vault and a
request chooses its vector from `echo` and `cat`.

| Id | Callers | Vaults | Names | Requests | Generations | Time choices | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| invocationAuthority | 2 | 2 | 1 each | 2 distinct calls | 2 | -1 0 1 | 8 | A raw key is usable; a wrapped key is usable only after its held key survives; the stored vector matches only the equal vector; requests may repeat and be reordered |
| protectionClean | 2 | 2 | 1 each | 2 distinct calls | 2 | -1 0 1 | 8 | A clean raw line carries no secret; a literal or transformed echo carries one |
| credentialAuthority | 2 | 2 | 1 each | 2 distinct requests | 2 | -1 0 1 | 8 | Token status is active or revoked; only the previous generation has a grace deadline; requests may repeat and be reordered |

A step is one of `saveSecret`, `wrap`, `commitWrap`, `unlock`, `rotate`,
`commitRotate`, `revoke`, `requestInvoke`, `requestAuth`, `advance`, `crash`
or `takeover`. A crash between `wrap` and `commitWrap` or between `rotate` and
`commitRotate` leaves the durable partial state and clears the pending write
marker. The bound of eight steps is the bound of the design.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts`
pins. The nine checks of `checks.json` ran serially in 87 seconds on a
development machine with a warm Apalache; the longest, the invariant
`credentialAuthority` at 8 steps, took 14 seconds. The rederivation of the
seventeen kept traces took 14 seconds on the TypeScript simulator. The sum of
the protocol is 101 seconds, within the 900 seconds rule 13 allows a leg of
30 minutes.
