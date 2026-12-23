# Invariants of the dream owner

The accepted invariants, the two candidates and the one deferred property of
the dream owner model of Open Second Brain. Each row has one sentence, its sources in
`source-packet.md`, a pair of hand-worked inputs that differ in one fact with
both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the invariant check, its control and its witness in `checks.json`.

## Statuses

Four rows are **accepted**; `convergence` and `convergenceArrival` are
**candidates** (below). Each row has a source, a pair, a negative control
that reports `FAIL` at the same bound and a reachable witness that reports
`FAIL` at the same bound. Its traces are derived from the row machine and kept
under `traces/`. Some rows have a second control or further witnesses in
`checks.json`, each named after the row it guards (`decisions.md`, "Controls
and witnesses"); every check uses the ten-step bound.

Convergence has two rows, and in both it holds by construction.
`convergence` folds the held prefixes of every device in one fixed order, so
the order in which records arrived never enters the fold. `convergenceArrival`
keeps the place at which each record reached a device, repeats included, but
under the ordinary rule its fold reads only which records are held and takes
them in the written order of the store. Two devices with one set therefore give
the fold the same arguments, and a fold that acts wrongly on a record passes as
well. The two controls replace the order of the fold and do not weaken the
store's ordering rule. Rule 4 needs a row that computes the store's order from
the arrivals; the checker does not finish one within the time of rule 13
(`decisions.md`, "The order of arrival"). That the code gives one answer
whatever the order of arrival is shown by the replay, by the generated
histories, which compare the device a step acts on with a fold of its records
and require all three devices to agree once everything has arrived,
and by the faults `fold-order` and `fold-superseded`.

Conformance is shown by the replay of every kept trace through the door of
`core/dream` and by generated histories with a fixed seed
(`tests/verification/dream-owner/`). The seeded faults under `faults/` are
each reported by one named trace. `releaseSound` is held by the replay alone:
no generated history lets a record arrive between the two reads of a release or
makes its coverage unreadable.

The exclusive live pass is **deferred**. Its reason is S5: the protocol allows
two devices to pass the live gate at the same moment after a forced take, after
a claim race that outlasts one look, and in a request race whose second request
is still in transit. Its three witness traces are kept:
`traces/gate-exclusive-forced.json`, `traces/gate-exclusive-claim-race.json`
and `traces/gate-exclusive-request-race.json`. The follow-up change
`dream-owner-exclusive-pass` changes the protocol model-first.

## The rows

| Definition           | Sentence                                                                                                                                                                                                                    | Sources    | Status   | Control rule         | Witness                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------- | -------------------- | ---------------------- |
| `convergence`        | Two devices whose folded owner-record sets are equal name the same owner, pending request and request outcomes.                                                                                                             | S1, S7     | candidate | `DEVICE_ORDER`       | `convergenceUnreached` |
| `localGateSound`     | A device passes the live gate only if its own fold names it owner, the look handed no pending request over, a non-forced claim waited one look, forced and unbound roles pass at once, and unreadable owner records refuse. | S2, S7     | accepted | `NO_CLAIM_SETTLE`    | `localGateUnreached`   |
| `quiescentAgreement` | Once every owner record has arrived, every device the fold names owner has looked since and no request is pending, every device names the same owner and outcome, and one ownership period grants at most one request.      | S1, S3, S7 | accepted | `GRANT_IMMEDIATE`    | `quiescentUnreached`   |
| `handoverContinuity` | A device that became owner through a release runs no replay window until it holds the coverage the release names and the admission's shard offset; after a forced take it continues from the newest coverage it holds.      | S4, S7     | accepted | `SKIP_WAIT_FOR_SYNC` | `handoverUnreached`    |
| `convergenceArrival` | Two devices that hold the same set of owner records name the same owner, pending request and request outcomes, whatever the order in which the records reached them and whichever of them arrived twice.                    | S1, S7     | candidate | `ARRIVAL_ORDER`      | `arrivalUnreached`     |
| `releaseSound`       | A device appends a release only if its fold under the pass lock still names it owner with that request pending, and only while it can read the coverage the release names.                                                  | S3, S4     | accepted | `SKIP_SECOND_READ`   | `releaseNoneUnreached` |

| Deferred property | Sentence                                              | Sources | Status   | Witnesses                                                                           | Follow-up                    |
| ----------------- | ----------------------------------------------------- | ------- | -------- | ----------------------------------------------------------------------------------- | ---------------------------- |
| exclusiveLivePass | No two devices pass the live gate at the same moment. | S5      | deferred | `gate-exclusive-forced`, `gate-exclusive-claim-race`, `gate-exclusive-request-race` | `dream-owner-exclusive-pass` |

In `handoverContinuity` the forced half and in `quiescentAgreement` the
agreement half hold by construction and have no control of their own
(`decisions.md`, "Controls and witnesses"). In `releaseSound` the row explores
no newer request between the two reads, so the words "with that request
pending" are not exercised by it.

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
5. `convergenceArrival`. Left: devices a and b both claimed; b holds its own
   claim first and a's second, and a third device holds a's first and b's
   second. Right: the same arrivals with **the claim of b carrying the lower
   clock**. S1 orders by clock, device and id and says nothing of arrival.
   Left: both name a. Right: both name b. A claim that reaches a device twice
   changes neither side.
6. `releaseSound`. Left: the owner reads a pending request, takes the pass lock
   and reads the same fold again. Right: **a forced claim arrives** between the
   two reads. S3 lets the device the fold names owner write the release. Left:
   one release that names the request and the last covered window. Right: no
   release. With the coverage unreadable at the second read there is no release
   either, because S4 has it name that window, and the request stays pending.
