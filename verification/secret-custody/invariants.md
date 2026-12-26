# Invariants of secret custody

The four definitions of the custody model of Open Second Brain. Each has one
sentence, its sources in `source-packet.md`, a pair of hand-worked inputs that
differ in one fact with both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the invariant check, its control and its witness in `checks.json`.

The symbols (callers c1 and c2, vaults v1 and v2, authorities, time) are those of
`decisions.md` and `mapping.md`.

## Statuses

Every row is **conformant** and **gated**: it has a source, a pair, a negative
control that reports `FAIL` at the same bound and a reachable witness that
reports `FAIL` at the same bound; its kept traces in `traces/` are derived from
the model and replay against the code through the door of `core/brain/secrets`
(`tests/verification/secret-custody/replay.test.ts`); its generated property
holds on the code and reaches every counted situation
(`properties.test.ts`); and its seeded fault under `faults/` makes that
property report the row's named wrong result (`fault-proofs-<row>.test.ts`).
`decisions.md`, "Conformance, properties and seeded faults", gives the
details.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `invocationAuthority` | An invocation executes only with a usable key and a matching argument vector for the stored name. | S1, S3 | conformant, gated | `SKIP_INVOCATION_GUARD` | `invocationGuardUnreached` |
| `protectionClean` | A protected result returns no supplied synthetic secret. | S4 | conformant, gated | `DROP_LITERAL_REDACTION` | `protectionUnreached` |
| `credentialAuthority` | A revoked or expired credential, one past the end of its token included, authorizes no request. | S5, S9 | conformant, gated | `INCLUSIVE_GRACE` | `credentialUnreached`, `tokenEndUnreached` |
| `credentialScope` | An authenticated request acts only inside the access stored with its token. | S9 | conformant, gated | `ACCESS_FROM_CLAIM` | `scopeUnreached` |

## Pairs worked by hand

Each pair is read at time -1 unless stated. "Left" and "right" are the two
inputs; the fact in **bold** is the only difference. Both expected results come
from the quoted sources, not from the model.

1. `invocationAuthority`. Left: caller c1 invokes the stored name in vault v1
   with a usable raw key and the **matching** argument vector. Right: the same
   call with a **mismatched** vector. S1 requires a matching vector. Left: the
   invocation executes and the usable key and match are both true. Right: no
   invocation occurs.
2. `protectionClean`. Left: an allowed invocation's child writes a **clean**
   line. Right: it writes the stored synthetic secret as a **literal**. S4
   redacts known literals. Left: the result has no secret before or after
   redaction. Right: the raw output carried the secret, the protected result
   carries no synthetic secret, and the streams show redaction.
3. `credentialAuthority`. Left: the token at vault v1 is rotated at time -1,
   making its previous generation valid until time 0, and the previous
   generation is presented **before** expiry at time -1. Right: the same
   presentation at time **0**, the end of grace. S5 authenticates only before
   the deadline. Left: the request is authorized. Right: the request is
   refused. A revoked active generation is refused as well.
4. `credentialAuthority`, the end of the token. Left: the token at vault v1
   ends at time 0 and its current generation is presented **before** the end at
   time -1. Right: the same presentation **at** time 0. S9 answers the first
   and gives the second the answer of an unknown token. Left: the request is
   authorized. Right: the request is refused.
5. `credentialScope`. Left: a request with the current generation wants to
   write and claims that it may, and the access stored with its token is
   **write**. Right: the same request with the stored access **read**. S9 reads
   the access from the stored record and never from the request. Left: the
   request is authorized and acts. Right: the request is authorized and does
   not act.

## Additional cases

1. `invocationAuthority`: a wrapped store without an unlock, and after a crash
   that forgets the held key, refuses an invocation and records the attempt as
   not executed. After a valid unlock the same call executes.
2. `protectionClean`: a transformed echo of the secret is also reduced to a
   protected result without the secret.
3. `credentialAuthority`: after a revocation the current generation is refused
   even at time -1; after time advances past expiry the previous generation is
   refused at time 1.
   A rotation keeps the end: a previous generation still inside its grace is
   refused once its token ended.
4. Independent vaults: wrapping keyfile v1 leaves vault v2's raw key usable, and
   an invocation in v2 executes while v1 is wrapped.
5. Split writes: a crash between `wrap` and `commitWrap` clears the held
   key and leaves the wrapped keyfile, so an invocation refuses until an
   unlock; a crash between `rotate` and `commitRotate` leaves the new current
   generation published without the new previous generation, so the previous
   generation refuses. The code writes each in one atomic replacement, so these
   states over-approximate it (`decisions.md`, Boundary).
6. Lock: after an unlock and an invocation that executes, a lock by the same
   caller makes the next invocation refuse while the keyfile stays wrapped
   (S3).
7. `credentialScope`: a token limited to reading between two requests acts for
   the first and not for the second, reads on as before, and the token of the
   other vault keeps writing. A token rotated after it was limited may read
   and not write, with its new and with its previous material. A request that
   claims to read only and wants to write is judged by the stored access too.
