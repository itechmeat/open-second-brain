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
token generations with their status, previous generation and grace deadline,
the access (`read` or `write`) and the end of each token, a
pending-write marker for the keyfile replacement and the token rotation, the
writer lock holder of each vault, the observation log and the clock instants
-1, 0 and 1, with the grace deadline one unit after the rotation instant. The environment
chooses callers, vaults, argument vectors from the stored allowlist domains,
token generations, the access a request wants and the one it claims, the
limits the owner sets, repeated and reordered requests, time steps, writer lock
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
grammar, bundle expedience, the confirmation of a secret on a machine (every
entry of the model is set where it is used, which confirms it; a refusal for
want of it only takes behaviour away and is tested in
`tests/core/brain/secrets/confirmed.test.ts`), MCP transports, network peers and the text of real
credential values. Which tool call reads and which writes is decided by the MCP
layer and tested there; the model takes the wanted access as given. A stored
access or end that nobody defined lies outside the two sets of the model: the
generated properties write such values into the file. The model uses symbolic secrets and symbolic stream results;
it never holds a credential or an endpoint value.

## State and observations

Durable state is the key form of each vault, whether the stored name exists,
the stored argument vector, the token status, current and previous generation,
previous-generation presence and grace deadline, the token's access and end,
the pending write marker and
its rotation instant, and the writer lock holder. Process-held authority is the
set of vaults each caller unlocked. Each action computes its observation from
those state facts through the mechanism of the code: an invocation checks the
stored name, the stored argument vector and the usable key and records the raw
facts (key form, held key, requested and stored vector, name presence, raw
output kind and protected result kind); an authentication request reads the
published token facts and the clock and records the raw token snapshot and the
decision. The redaction mechanism selects the literal redaction, the
transformed path or a clean result; the token mechanism reads the active
status, the end of the token and the current generation or the previous
generation before its deadline, and lets the request act by the access it
stored. The observation keeps the stored access, the access the request wants
and the one it claims apart, so an act decided by the claim shows.
Invariants read the raw observation facts against their specification, never a
flag, with one exception: `protectionClean` reads the protected result kind the
redaction step yields and checks it against the raw fact of a secret in the
output.

## Guided export

Each machine is parameterized by `guided`, `INITIAL` and `SCHEDULE`. The
ordinary model and the controls take `guided = false` with an empty schedule, so
every choice explores its whole domain. The trace export takes `guided = true`
with one named schedule, which narrows each choice to the scheduled value and
leaves every guard, rule and observation unchanged. A scheduled step has one
number: `requestAuth` reads the wanted access (`wantOf`) and the claimed one
(`claimOf`) from it, `limit` its end. The declaration
`const guided: bool` and the instance bindings `guided = false` and
`guided = true` name the parameter; every use of it is one of three forms,
which `tests/verification/secret-custody/guided.ts` checks:

1. a choice `nondet <name> = <domain>.filter(c => not(guided) or c == <scheduled choice>).oneOf()`, the whole line;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

The trace tool is the one in the rule-lifecycle test folder.

## Model layout

`model.qnt` holds the pure definitions and the one machine with its observation
and invariant definitions; `controls.qnt` holds the four negative controls,
each instantiating the same machine with one weakened rule:
`SKIP_INVOCATION_GUARD` lets the invocation transition execute without the key
and vector check; `DROP_LITERAL_REDACTION` leaves a literal synthetic secret in
the protected result; `INCLUSIVE_GRACE` accepts the previous token generation
at the end of grace; `ACCESS_FROM_CLAIM` lets a request write because it claims
that it may.

## Failure reading

A control failure names its invariant; the difference from the ordinary model is
the weakened rule and not an unrelated guard. A witness failure shows the
restricted situation is reached in the ordinary model: an invalid invocation
attempt, raw output that carried a synthetic secret before protection, a
presentation of a revoked or expired generation, a presentation of an active,
current generation that nothing but the end of its token refuses, or a valid
request of a read token that wants to write and claims that it may.

## Bounds and assumptions

The table is held to `checks.json` by the protocol's checks: one row per
invariant id with that id's `maxSteps`. Time choices are absolute clock
instants; a rotation at instant t sets the grace deadline at t + 1, so before,
at and after the deadline are all reached only after a rotation at -1. An end is
0, 1 or none, so before, at and after it are reached. The limit of two generations is the current and
the previous one. The store holds one stored argument vector per vault and a
request chooses its vector from `echo` and `cat`.

| Id | Callers | Vaults | Names | Requests | Generations | Time choices | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| invocationAuthority | 2 | 2 | 1 each | 2 distinct calls | 2 | -1 0 1 | 8 | A raw key is usable; a wrapped key is usable only after its held key survives; the stored vector matches only the equal vector; requests may repeat and be reordered |
| protectionClean | 2 | 2 | 1 each | 2 distinct calls | 2 | -1 0 1 | 8 | A clean raw line carries no secret; a literal or transformed echo carries one |
| credentialAuthority | 2 | 2 | 1 each | 2 distinct requests | 2 | -1 0 1 | 8 | Token status is active or revoked; only the previous generation has a grace deadline; an end is 0, 1 or none; requests may repeat and be reordered |
| credentialScope | 2 | 2 | 1 each | 2 distinct requests | 2 | -1 0 1 | 8 | A stored access is read or write; the owner changes it at any step; the wanted and the claimed access are free choices of the request |

A step is one of `saveSecret`, `wrap`, `commitWrap`, `unlock`, `lock`,
`rotate`, `commitRotate`, `revoke`, `limit`, `requestInvoke`, `requestAuth`,
`advance`, `crash` or `takeover`. A crash between `wrap` and `commitWrap` or
between `rotate` and `commitRotate` leaves the durable partial state and
clears the pending write marker. `saveSecret`, `wrap`, `rotate`, `revoke` and
`limit` need a usable key of the caller, as the writer lock of the code loads the
vault key before any write. The bound of eight steps is the bound of the
design.

## Changes made with the declaring change

The change that declares `core/brain/secrets` replays this model against the
code and changes it in two ways, each stated as a contract change under rule
7 with what prompted it:

1. The action `lock` was added (S3: lock clears the held material). The
   model had no step that ends a held key short of a crash, so a lock that
   keeps the key held reached no check. With the action and the kept traces
   `invocation-locked` and `custody-two-keys`, that fault fails the replay.
   An added environment action widens the explored states; no check is
   weakened.
2. `rotate` and `revoke` require a usable key of the caller. The first
   generated histories drove a rotation on a wrapped, locked vault, which
   the model allowed and the code refused with `SecretStoreLockedError`,
   since every token write takes the writer lock that loads the vault key.
   Read under rule 8, this is a wrong model, not a defect of the code: the
   code refuses more, and no invariant reads the refused step. The guard
   restricts an environment action, which rule 7 lists as a contract change.

## Changes made with the token limits

The change `shared-server-lifecycle-scoped-tokens` gives a token an access and
an end. Each point is a contract change under rule 7; no bound, threshold,
control or invariant is weakened:

1. The action `limit` and the durable facts `tokenAccess` and `tokenEnd` were
   added. A token starts with `write` and no end, which is the token of
   before, so every earlier state and history stays explored.
2. `credentialAuthority` also requires that the time of the request lies before
   the end, and it judges a request that acted as well as one that was
   authorized. Both make it stricter. Its control and its witness are
   unchanged, and the second witness `tokenEndUnreached` shows that a
   presentation which only the end refuses is reached.
3. The row `credentialScope` with its control and its witness is new.
4. The adapter's time line is one fixed instant per session in place of the
   time of the last rotation, since an end and a grace deadline have to stand
   on one line.

## Conformance, properties and seeded faults

`mapping.md`, "Conformance", gives the adapter, the mapped and unmapped
variables and the three fields left out where the model holds a state with
no code counterpart.

1. Replay: `tests/verification/secret-custody/replay.test.ts` replays the
   twenty-four kept traces that a run of the code can follow, state by state,
   through the door; `credential-rotate-crash` is checked on the model only,
   and its replay must differ at the crash. A changed intermediate state
   fails at that state though the final state agrees.
2. Generated properties: `properties.ts` checks each invariant on the code
   with the same facts the model's definition reads. A history is a
   situation template of the invariant with up to two random actions before
   it and random actions after it, a random initial state, callers, vaults,
   raw kinds and token kinds, at most eight steps; an action whose model
   precondition does not hold on the observed state is skipped. Beyond the
   model's two vectors, a request draws a vector that matches a stored
   pattern with a spaced element, a prefix of it, a permutation, one with an
   extra argument or the empty vector, and both stored names take one
   allowlist pattern per history, `tool echo` or `tool *`. Whether a vector
   matches is the model's `echo` or `cat`, decided by the published rule of
   element-wise patterns (`docs/updating.md`), not by the code. Sixteen
   histories per template are drawn with the seed 20261220 (plus the
   template's index). The counted situations, each required in at least ten
   histories: for `invocationAuthority` an execution with a raw key, with a
   held key and under the trailing wildcard, a denial of an unmatched
   vector, of a prefix, of a permutation, of an extra argument and of the
   empty vector, a refusal of a locked key and a refusal of a missing name;
   for `protectionClean` an executed clean, literal and transformed echo;
   for `credentialAuthority` a granted current generation, a previous
   generation before its deadline, a previous generation at or after it, a
   revoked token, a grant before the end of a token, a refusal by the end alone
   and one by an end that is no instant; for `credentialScope` a write with
   write access, a read with read access, and a write that a read token claims
   and one that a token with an unknown stored access wants. The unknown access
   and the unreadable end are written into the file beside the door, as an
   edit by hand would.
3. Seeded faults, one patch per invariant under `faults/`, each named for the
   invariant it breaks and applied to a disposable staged copy:
   `invocationAuthority.patch` drops the allowlist match in `exec.ts` and
   the property reports `invocation-without-authority`;
   `protectionClean.patch` drops the stored literal from the stream
   redaction and the property reports `secret-in-protected-result`;
   `credentialAuthority.patch` makes the grace check inclusive in
   `token-store.ts` and the property reports `invalid-credential-authorized`;
   `credentialScope.patch` lets every stored access but `read` write and the
   property reports `act-beyond-stored-access`.
   The unpatched staged copy passes every property and replays every kept
   trace.
4. Protocol checks over temporary files (`protocol.test.ts`): a crash and a
   retry, two competing writer processes, an aged writer lock that no
   operation holds taken over by the next writer while the other caller's
   process lives (the code holds the lock only inside one synchronous
   operation, so a holder inside its critical section is not driven), a crash between a temporary file and its rename,
   a crash between a store write and its audit record, a value across the
   redaction scan window, and key protection failures.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts`
pins. With the `lock` action and the key guard of the token writes, the nine
checks of `checks.json` ran serially in 89.6 and 89.9 seconds in two warm
runs on a development machine; the longest, the invariant
`invocationAuthority` at 8 steps, took 18.9 seconds. The rederivation of the
nineteen kept traces took 6.0 seconds on the TypeScript simulator, 96 seconds
in sum.

With the access and the end of a token, `checks.json` holds thirteen checks
and `traces/` twenty-five traces. The model before and the model after ran in
turn on the same development machine under a load of about twice its cores:
the nine checks before took 188.8 and 206.5 seconds, the thirteen after 308.0
seconds, the longest again `invocationAuthority` with 60.3 seconds. The sum
stays within the 900 seconds rule 13 allows a leg of 30 minutes.
