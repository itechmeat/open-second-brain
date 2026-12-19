# Decisions of the dream owner model

The choices of the dream owner model of Open Second Brain and why they were
made. The rules are those of [the verification rules](../../docs/verification.md);
the design is the change `dream-door`.

## Boundary

Inside the model are three devices 0, 1 and 2, the owner records in the shared
settings stream (claims, forced takes, two distinct request occurrences, a
relinquishment and releases that name a pending request), prefix delivery per
sender, the device-local look state, the pass lock condition, the unreadable
settings state, the live gate ticket and recheck, the replay coverage,
admission and source shard offset a release names, and the crash between the
read and append of a release. The design gives each device two shards; the
model collapses them to one stream per device because no accepted invariant
rests on cross-shard arrival order: the fold orders by the store order, I3
waits for completeness and I4 compares coverage. I1, the candidate
`convergence`, is the property that arrival order would test, and its row
keeps no arrival order (`invariants.md`). The
environment chooses record creation, prefix delivery, forced takes, requests,
looks, reads of an unreadable shard, lock occupancy, device crashes and the
in-flight release read a crash drops. The initial state varies per row: the
look notes, delivered record prefixes, replay coverage and owner status.

## Outside the model

The local trigger claim (device-local, one device), queue leases (their own
protocol behind the gate), the store file layout beyond the per-sender prefix
delivery, the wall clock that orders records of different devices (reachable
through the row variants), the content of an agent run, the model asker and
the rendering of status prose. No credential, key or endpoint value appears
in the model or its traces.

## Model layout

Rule 12 allows one file per invariant, so the protocol uses
`rows/convergence.qnt`, `rows/gate.qnt`, `rows/quiescence.qnt` and
`rows/handover.qnt`, each holding its domain, its compact scalar state, its
`Next` type, `initState`, `apply`, its predicates, its machine, its ordinary
model and its control. The shared constants, record vocabulary and the one
owner fold used by the quiescence row are in `records.qnt`. Every row repeats
the same machine text and the same model and control text apart from the row's
names and the control's rule; `tests/verification/dream-owner/machines.test.ts`
holds the copies identical.

## State and observations

The state is scalar: per-sender shard prefix lengths and written record flags
for device 0, device 1 and the receivers, the local look notes, unreadable
flag, gate tickets, pass lock state, replay coverage, admission and offset,
the release phase, the crash marker and compact observation summaries. A
delivery action copies the next written record of a sender's shard to the
receiver, so every prefix of a shard is reachable without a growing list of
records. The hand-over row keeps the three-device vocabulary and chooses
environment actions from the two devices its routes name; the gate row uses
all three devices.

The gate records each passed gate and start in an observation summary that
keeps only facts violating the invariant if they occur (unreadable, handed
pending request, unsettled claim, wrong owner or ticket). The hand-over row
records the bad window condition, the witnessed wait and whether a crash fell
between the read and append of a release. The handover invariant covers only
`badWindow` and does not read `releaseCrashed`: it states that no replay window
runs before the release's coverage, admission and shard offset arrive and that
a forced take does not continue behind the newest coverage. The crash between
the read and the append of a release is covered by the crash witness
`crashUnreached` and not by the invariant. The quiescence row computes the
shared owner fold over each device's held prefixes and counts granted requests
per ownership period from the folded outcomes, never by setting a grant count
on a branch. A crash between the read and the append of a release clears the
in-flight read and records the crash; no release record is appended.

## Guided export

Each machine is parameterized by `guided`, `INITIAL` and `SCHEDULE`. The
ordinary model and the controls take `guided = false` with an empty schedule,
so every choice explores its whole domain. The trace export takes `guided =
true` with one named schedule, which narrows each choice to the scheduled
value and leaves every guard, rule and state update unchanged. Every use of
`guided` is one of three forms:

1. a choice `nondet <name> = <domain>.filter(c => not(guided) or c == <scheduled choice>).oneOf()`, the whole line;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

The exporter fails a run whose state count differs from its schedule length or
whose step takes another action or choice than the schedule. The trace tool is
the one in the rule-lifecycle test folder.

## Controls and witnesses

`DEVICE_ORDER` folds device 1 and device 2 in the reverse store order while
device 0 uses the store order, so equal record sets name different owners on
different devices. `NO_CLAIM_SETTLE` lets a non-forced claim pass the live gate
and a pass start before an earlier look noted the claim. `GRANT_IMMEDIATE`
grants every request while another device still owns and counts each grant in
the current ownership period from the folded outcomes. `SKIP_WAIT_FOR_SYNC`
runs a replay window through a release before coverage, admission and the
shard offset arrive. It weakens only the release half of `handoverContinuity`:
the forced half holds by construction, because the row's `runWindow` never
runs a window at or behind the newest coverage after a forced take, so no
control makes that half fail. In `quiescentAgreement` the folds of complete
devices are equal by construction, so `GRANT_IMMEDIATE` fails through the
period rule and no control makes the agreement half fail.

Each witness is false exactly when its restricted situation is reached in the
ordinary row: two distinct devices with equal non-empty owner record sets; a
claim gate pass after an earlier look noted the claim; a quiescent state with
a granted request; a release hand-over attempt whose replay wait is unmet; and
`crashUnreached`, which is false exactly when a crash fell between the read
and the append of a release.

## Bounds and assumptions

The table is held to `checks.json` by the protocol's checks. One row per
invariant, the candidate `convergence` included, has its readers, record vocabulary, variants, time choices,
maxSteps and assumptions. Every check uses the bound of ten steps named by the
design; the longest committed schedule has ten steps. The gate row uses three
active devices, while the replay routes and the hand-over row use two active
devices of the shared three-device vocabulary.

| Id | Readers | Records | Variants | Time choices | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- |
| convergence | 3 | C0 C1 F1 R1 R2 L0 | a-first b-first | 0 | 10 | Device 0 and device 1 write fixed record sequences; a delivery copies the next written record of a sender's shard, so every prefix and repeat of a shard is reachable; the owner fold is shared and the control changes the fold order by device |
| localGateSound | 3 | C0 C1 F1 R1 R2 L1 | fresh noted | 0 | 10 | The claim C0 is initial on device 0; device 1 writes a claim, a forced take or a request in its shard order and device 2 writes the second request and receives no delivery; a gate reads the folded owner, notes a claim, lets device 0 release the pending R1 unless its lock is live, folds R2 after every record of device 1 it holds whatever their write order, and a release before a later R2, and records each passed observation; unreadable records and crashes are environment choices |
| quiescentAgreement | 3 | C0 R1 R2 F1 L0 L1 L2 | dirty clean | 0 | 10 | Device 0 writes the relinquishment or release record, device 1 writes the forced take, and the two request records start in device 1's shard; every written record must be delivered to every device, the owner must have looked since, and no request may be pending; period grants are counted from folded outcomes |
| handoverContinuity | 3 vocab, 2 active | C0 F1 R1 R2 L2 | warm cold | 0 | 10 | Device 0 owns with R2 pending and holds the release window's coverage, admission and shard offset in the warm variant or window zero in the cold variant; a release reads the pending request and appends its record in two steps; a crash between them leaves no release record; device 1 waits for coverage, admission and offset after a release and continues past the newest coverage after a forced take |

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts`
pins. The thirteen checks of `checks.json` ran serially in 209 seconds on a
development machine with a warm Apalache; the longest, the invariant
`convergence` at 10 steps, took 31 seconds. The rederivation of the
twenty-four kept traces took 10 seconds on the TypeScript simulator. The sum of
the protocol is 219 seconds, within the 900 seconds rule 13 allows a leg of
30 minutes.
