# Decisions of the store append model

The choices of the model of the append protocol of the store engine of
Open Second Brain and why they were made. The rules are those of
[the verification rules](../../docs/verification.md); the design is
decision 6 of the change `store-door`.

## Boundary

Inside the model are the steps of one device's append: admission of a
batch against the partitions the device holds, the clock reservation
under the device's clock lock (the read of the clock file, the receive
rule over the floor of what the writer's process read, one send per
input, the new clock renamed into place and the release), the directory
flush of the clock entry after the release, the publication of blobs
before any reference to them, the shard append under the shard lock, the
acknowledgement, a crash of the device and a later send, and reads of the
lines that are there. A peer device's records and their delivery by sync
are inside too, as the environment of the local device. Identity
formation, the sync transport itself, the interpretation of record kinds
by features, the envelope's fields beyond its stamp, device and body
reference, and the lock implementation are environment: the model takes
what the engine chooses (the lock targets and the order of read and
replacement inside the clock lock) and assumes what `local-lock.ts`
provides (exclusive directory creation, the stale rule), as stated under
"Clock-lock assumption".

There is no progress or fairness assumption: every property is a safety
property, reported as no violation up to the bound.

## Durable and volatile facts

`disk` holds what survives a crash of the device: the partitions held,
the lines and blobs of the device's shards, the clock file as currently
named (`visible`) and the entry a directory flush made durable
(`durable`), the lock directories of the clock and of each shard, the
peer's own lines and blobs and those sync has delivered here. `ws`
holds the volatile facts of each writer process: its phase, the clock
value it read, its receive floor and the stamps it read, its reserved
stamps, the wall clock at its reservation, the next input to append,
and two observations: whether it waited for the clock behind another
writer, and whether its shard lock was taken over while it held it.
`env` holds the wall clock and the number of crashes. `hist` holds what
the properties read: every acknowledgement with its writer, run and
stamp, the refused batches, the inputs that published a blob, the
writers that resumed after a takeover, and every view a read handed on.
`last` records the action and the writer of the last step; the kept
traces also carry the action and the choices Quint records.

Occurrences stay distinct: an input is identified by its writer and its
position, never by its payload, and two writers with equal payloads are
two occurrences with two lines. Blobs are content addressed, as on disk,
so equal payloads share one blob; whether an input published a blob is
therefore kept apart, in `hist.blobWrites`.

## Actions

`step` is one choice among thirteen named actions. Writer actions:
`peek` (only under `EARLY_READ`), `acquire` (admission, then the clock
lock and the read under it), `replace` (the reservation, the rename and
the release), `publish` (the flush, then the blobs; under `LATE_CHECK`
the membership check follows), `enter` (the flush when the writer did
not publish, then the shard lock of the next input), `appendLine` (one
line, the release of the shard lock, and after the last input the
acknowledgement). Environment actions: `crash`, `peerWrite`,
`deliverLine`, `deliverBlob`, `observe` (a writer's process reads a
delivered peer line before its append starts and raises its volatile
floor; an append is one synchronous call, so no read of the same process
falls inside it), `read` (a read of every line here) and `moveWall` (the
wall clock moves, backwards included).

The writers of the device are separate processes, each with its own
resource object, so each has its own floor. A writer exists from the
start in phase `new` and may begin at any step; whether it waited for
the clock is observed when another writer takes the clock lock while it
is still `new`.

A lock held by a writer that died in a crash is stale and may be taken
over by the next writer. A shard lock held by a live writer may also be
taken over, by a wrong suspicion; the original holder cannot tell and
resumes, appending its line and releasing nothing it no longer holds.

## Where atomicity is assumed

- The read of the clock under the clock lock is one step with the
  acquisition: no other writer can replace the clock between them while
  the lock is held (see the clock-lock assumption).
- The replacement of the clock (write, flush and rename of the file) and
  the release are one step. A crash between the rename and the release
  leaves a stale lock that the next writer may take over, which the model
  reaches by a crash right after `replace`.
- The directory flush follows the release as the first part of the
  writer's next step, so another writer's whole reservation and a crash
  can fall between the release and the flush. A crash before the flush
  reverts the clock file to its durable entry; the writer has not been
  acknowledged.
- The blobs of one batch are published in one step. A crash between two
  blob files leaves an extra blob, which nothing references; no property
  reads blob counts.
- A line append is one step. A crash during an append can leave a torn
  line, which a reader never accepts as a record (S6) and which the
  device's next append closes; for these properties a torn line of an
  unacknowledged input is equivalent to no line, so it is not modelled.
- A batch whose inputs go to two shards appends shard by shard, one
  `appendLine` step each; no property asserts that the shards of one
  batch appear together.
- Delivery by sync is partial: a line and its blob arrive separately, in
  either order, possibly repeated.

## Clock-lock assumption

For the uniqueness properties (`concurrentStamps`, and through it the
stamps `restartStamps` compares) each live clock critical section, from
the acquisition of the clock lock through the read, the replacement and
the release, lasts strictly less than `STORE_LOCK_STALE_MS` (60,000 ms,
defined in the host-side `src/core/store/local-lock.ts`) as measured by
the contenders, pauses and clock skew included. The lock implementation
is environment: the model assumes exclusive directory creation and no
external removal of a lock directory, and allows the takeover of the lock
of a crashed holder. The engine's part is modelled: the choice of the
clock file as the lock target and the order of read and replacement
inside the lock. The directory flush after the release is a separate
step.

The clock file of the model always holds a valid stamp or is missing. A
file that does not read as a clock is outside the model: the engine
refuses the append before any line or blob, and
`tests/contract/store-door/damaged-clock.test.ts` holds that refusal.

The control `concurrentStamps-assumption` (rule `STALE_CLOCK`) is the
out-of-assumption example: it lets a contender take over a live clock
holder as if the holder's lock were stale, and both writers then read the
same predecessor and are acknowledged at one stamp. The model therefore
asserts no unconditional uniqueness. The clock bound is not imposed on
shard locks: a live shard holder can be taken over in the ordinary
model, and `concurrentStamps-takeover` reaches that takeover with the
original holder resuming and both acknowledged, distinct stamps intact.

## Units

Stamps are written `p.c`. The wall clock and the drift allowance are
small integers: the drift allowance `HLC_MAX_DRIFT_MS` (86,400,000 ms) is
2 units and the wall clock takes the values each projection names. The
send and receive rules compare physical parts with each other and with
the wall clock, and add the allowance to the wall clock; every
comparison the properties depend on keeps its outcome when all values
are scaled by one positive factor, so the small units stand for the real
ones.

## Bounds

Every projection is the machine of `append.qnt` with the constants of
`projections.qnt`; a control differs from its model in `rule` alone. The
shared observations are the same in every projection (`hist.acks`,
`hist.rejected`, `hist.blobWrites`, `hist.resumed`, `hist.views` and the
durable facts of `disk`), since they come from one machine. Each bound
below is the `maxSteps` of every check of the property in `checks.json`.

| Property | Bound | Actors | Data | Reaches |
| --- | --- | --- | --- | --- |
| `unheldBatch` | 7 steps | one writer, one crash | one batch: a spill input for `shared`, then a small input for `private`; the device holds both partitions or `shared` only; wall 5 | both partition outcomes: the refused batch and the accepted batch with its blob and both lines |
| `restartStamps` | 9 steps | writer 1 before the first crash, writer 2 after it | one input each for `shared`, equal payloads; wall 5 | a crash followed by another send; repeated equal payloads with distinct occurrences |
| `concurrentStamps` | 10 steps | writers 1 and 2 of one run, no crash | one input each for `shared`, equal payloads; wall 5 | competing writers for one device, waiting for the clock, a live shard takeover and resumption |
| `replyOrder` | 7 steps | one writer, the peer device, one crash | the peer's record `8.0`, one local input; wall 5 or 6, moving between them; drift 2 | two devices, a delayed observation, a reply behind an admitted peer |
| `pendingBody` | 5 steps | one writer, the peer device | the peer's spill record `3.0`, one local spill input; wall 5 | a line delivered before its blob, then the blob |

Each control's counterexample and each witness lies within its bound.
The shortest runs that reach them, worked by hand:

| Check | Shortest run |
| --- | --- |
| `unheldBatch-control` | 3 steps: `acquire`, `replace`, `publish` (the stray blob, then the refusal) |
| `unheldBatch-witness` | 1 step: `acquire` refuses the batch; the accepted outcome takes all 7 |
| `restartStamps-control`, `restartStamps-witness` | 9 steps: four for writer 1, `crash`, four for writer 2 |
| `concurrentStamps-control` | 10 steps: two `peek`, then four for each writer |
| `concurrentStamps-assumption` | 8 steps: both `acquire`, both `replace`, then `enter` and `appendLine` for each |
| `concurrentStamps-witness`, `concurrentStamps-takeover` | 8 steps |
| `replyOrder-control`, `replyOrder-witness` | 7 steps: `peerWrite`, `deliverLine`, `observe`, then four for the writer |
| `pendingBody-control`, `pendingBody-witness` | 3 steps: `peerWrite`, `deliverLine`, `read`; the blob and the next read take the bound to 5 |

## Kept traces

`traces/` keeps one witness trace per witness check of the model, each
the first run of a seeded search with `quint run` on the TypeScript
simulator that reaches the witness situation (the run ends in a violation
of the witness definition). `traces/manifest.json` records the model, the
entry module, the seed, the bound and the ordered options of each run.
A kept file is the run's ITF without its non-semantic `#meta` keys (the
creation time and the path of the model on the machine that ran it),
which the comparison leaves out anyway; `bun
tests/verification/store-append/traces.ts --write` rewrites every kept
trace from its entry.
For `restartStamps` and `replyOrder` the search uses `traceStep`, a
choice among the actions of `step` that the situation needs, because a
search over all thirteen actions needs far more samples to reach a
crash, a second writer and a delayed observation in order; every step of
such a trace is a step of `step`, and the trace still starts from `init`.
The tests re-derive every trace and compare it as data before any replay
(`tests/verification/store-append/traces-derive-*.test.ts`). The replay
against the door after every step belongs to the second part of the
change `store-door` (`mapping.md`).

## Counterexamples

Rule 8 asks that every counterexample be read and classified. The
controls' counterexamples are the expected ones described in
`invariants.md`. During the construction of the model one counterexample
was not expected: Apalache stops with "reached a deadlock" when no action
is enabled before the bound, which a projection without a step the
environment can always take would reach once every writer is done. That
was a fault of the model, not of the product: `read`, which a reader can
take at any time, is always enabled, so no run ends early and no check
ends in a deadlock.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts`
pins. The seventeen checks of `checks.json` ran serially in 216 seconds on
a development machine with a warm Apalache: about 8 seconds of each check
start the checker, and the longest, the invariant `concurrentStamps` at
10 steps, took 33 seconds. Batches hold one or two inputs; `replace`
reserves one stamp per input.
