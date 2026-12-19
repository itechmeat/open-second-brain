# Invariants of the dream owner

The three accepted invariants, the candidate `convergence` and the one deferred
property of the dream owner model of Open Second Brain. Each row has one sentence, its sources in
`source-packet.md`, a pair of hand-worked inputs that differ in one fact with
both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the invariant check, its control and its witness in `checks.json`.

## Statuses

Three rows are **accepted** and `convergence` is a **candidate** (below): each
has a source, a pair, a negative control
that reports `FAIL` at the same bound and a reachable witness that reports
`FAIL` at the same bound. Its traces are derived from the row machine and kept
under `traces/`. The hand-over row has a second witness, `crashUnreached` in
the check `handoverContinuity-crash`, which is false exactly when a crash fell
between the read and the append of a release; every check uses the ten-step
bound. Conformance through the door and seeded faults belong to the change
that declares the module.

The exclusive live pass is **deferred**. Its reason is S5: the protocol allows
two devices to pass the live gate at the same moment after a forced take, after
a claim race that outlasts one look, and in a request race whose second request
is still in transit. Its three witness traces are kept:
`traces/gate-exclusive-forced.json`, `traces/gate-exclusive-claim-race.json`
and `traces/gate-exclusive-request-race.json`. The follow-up change
`dream-owner-exclusive-pass` changes the protocol model-first.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `convergence` | Two devices whose folded owner-record sets are equal name the same owner, pending request and request outcomes. | S1, S7 | candidate | `DEVICE_ORDER` | `convergenceUnreached` |
| `localGateSound` | A device passes the live gate only if its own fold names it owner, the look handed no pending request over, a non-forced claim waited one look, forced and unbound roles pass at once, and unreadable owner records refuse. | S2, S7 | accepted | `NO_CLAIM_SETTLE` | `localGateUnreached` |
| `quiescentAgreement` | Once every owner record has arrived, every device the fold names owner has looked since and no request is pending, every device names the same owner and outcome, and one ownership period grants at most one request. | S1, S3, S7 | accepted | `GRANT_IMMEDIATE` | `quiescentUnreached` |
| `handoverContinuity` | A device that became owner through a release runs no replay window until it holds the coverage the release names and the admission's shard offset; after a forced take it continues from the newest coverage it holds. | S4, S7 | accepted | `SKIP_WAIT_FOR_SYNC` | `handoverUnreached` |

| Deferred property | Sentence | Sources | Status | Witnesses | Follow-up |
| --- | --- | --- | --- | --- | --- |
| exclusiveLivePass | No two devices pass the live gate at the same moment. | S5 | deferred | `gate-exclusive-forced`, `gate-exclusive-claim-race`, `gate-exclusive-request-race` | `dream-owner-exclusive-pass` |

`convergence` stays a candidate. The row folds the held prefixes of every
device in one fixed order, so the order in which records arrived never enters
the fold and the property holds by construction; `DEVICE_ORDER` replaces the
fold function of two devices instead of weakening the store's ordering rule,
and its witness is already reached at `init`. Rule 4 needs a row that keeps each device's
arrival order and sorts it by the store's rule, which the declaring change
`dream-door` brings. In the accepted rows, the forced half of
`handoverContinuity` and the agreement half of `quiescentAgreement` hold by
construction and have no control of their own (`decisions.md`, "Controls and witnesses").

## Pairs worked by hand

1. `convergence`. Left: device a claims first and device b claims second, and
   both claims are delivered to both devices. Right: the same two claims with
   the **second claim carrying a lower clock and device order** so the fold
   names b first. S1 resolves both by record order. Left: both name a. Right:
   both name b. In both sides the pending request is none and the outcomes
   agree.
2. `localGateSound`. Left: a device takes the role by its own non-forced claim
   and runs its first live gate. Right: the same role taken by a **forced
   claim**, or after **an earlier look** noted the claim. S2 makes the fresh
   non-forced claim wait one look and the forced or noted role pass at once.
   Left: the first gate refuses as unsettled and notes the claim. Right: the
   gate passes and the recheck under the pass lock still names the device.
3. `quiescentAgreement`. Left: two requests are recorded while another device
   owns, both arrive, and the owner looks and releases to the pending request.
   Right: the same two requests where **a second request replaces the first and
   a relinquishment ends the period**. S3 makes the replaced request lost,
   grants only the pending request named by a release, and gives the
   relinquishment no owner. Left: every device names the same successor owner
   and the first request lost, the second granted. Right: every device names no
   owner and both requests lost.
4. `handoverContinuity`. Left: a device becomes owner through a release and
   holds the named coverage, its admission and the admission's shard offset.
   Right: it holds the release and the coverage **but not yet** the shard
   offset the admission names. S4 allows a window only in the left state. Left:
   one replay window runs. Right: no window runs and the device reports that it
   waits for sync.
