# Invariants of the store append protocol

The five properties of the append protocol of the store engine of Open
Second Brain (design decision 6 of the change `store-door`). Each has one
sentence, its sources in `source-packet.md`, a pair of hand-worked inputs
that differ in one fact with both expected results, its status under
rule 11 of [the verification rules](../../docs/verification.md) and its
evidence keys: the checks of `checks.json` (the definition as invariant
id, then `-control`, `-witness` and any further control or witness), the
control's weakened rule in `append.qnt`, the witness definition, and the
kept witness trace under `traces/`.

The symbols are those of `decisions.md`: writers 1 and 2 of the local
device, the peer device, the partitions `shared` and `private`, stamps
written `p.c` for physical part and counter, and the wall clock and the
drift allowance in the units of `decisions.md`, "Units".

## Statuses

Every row is **conformant** and **gated**. Each invariant passes on the
ordinary model, its controls and its witnesses fail at the same bound,
and its kept witness trace re-derives from the manifest
(`traces/manifest.json`, `tests/verification/store-append/traces-derive-*.test.ts`).
The second part of the change `store-door` added the door evidence:
`mapping.md` maps every action to calls of the door, `replay.test.ts`
replays the kept traces against the door after every step,
`properties.test.ts` states each property as a generated property with
counted situations, and `faults/` seeds the fault that makes the
property's own check report the row's named wrong result
(`seeded-faults.test.ts`, run against the checkout door as control).

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness | Seeded fault (second part) |
| --- | --- | --- | --- | --- | --- | --- |
| `unheldBatch` | A batch refused because it names a partition the device does not hold publishes no shard line and no blob for any of its inputs. | S1, S2, S8 | conformant, gated | `LATE_CHECK` | `unheldBatchUnreached` | the partition check delayed until after the first publication |
| `restartStamps` | Every stamp a device acknowledges after a restart orders after every stamp it acknowledged before. | S4, S7 | conformant, gated | `FORGET_CLOCK` | `restartStampsUnreached` | the durable reservation forgotten on recovery |
| `concurrentStamps` | Under the clock-lock assumption, two acknowledged occurrences of one run of a device never carry the same stamp, even with equal payloads. | S1, S4, S8, S9 | conformant, gated | `EARLY_READ`; out of the assumption `STALE_CLOCK` | `concurrentStampsUnreached`, `shardTakeoverUnreached` | the clock read moved before the lock is acquired |
| `replyOrder` | A reply orders after every peer stamp its writer read before reserving that the receive rule admits at the reservation's wall clock. | S4, S8 | conformant, gated | `DROP_FLOOR` | `replyOrderUnreached` | the received floor dropped from the reservation |
| `pendingBody` | A read hands on a line whose body is a blob reference as a complete body only when the blob is there. | S2, S3, S5, S8 | conformant, gated | `PENDING_COMPLETE` | `pendingBodyUnreached` | a pending reference treated as a complete body |

The check ids are the definitions above with their suffixes:
`unheldBatch`, `unheldBatch-control`, `unheldBatch-witness`;
`restartStamps`, `restartStamps-control`, `restartStamps-witness`;
`concurrentStamps`, `concurrentStamps-control`,
`concurrentStamps-assumption`, `concurrentStamps-witness`,
`concurrentStamps-takeover`; `replyOrder`, `replyOrder-control`,
`replyOrder-witness`; `pendingBody`, `pendingBody-control`,
`pendingBody-witness`.

The door evidence keys, one set per row: the replayed trace
(`replay.test.ts`), the generated property with its situation counters
(`properties.test.ts`), the contract case (`writes.test.ts` or
`stream.test.ts`), and the seeded fault (`faults/<row>.patch` through
`seeded-faults.test.ts`).

- `unheldBatch`: `unheldBatch-witness` replay (ends at the refusal probe),
  the unheld property, "an unheld last input leaks no line, no blob and
  no clock advance", `faults/unheld-batch.patch` →
  `unheld-input-written`.
- `restartStamps`: `restartStamps-witness` replay, the restart property,
  "a send after reopen orders strictly after the acknowledged sends
  before it", `faults/restart-stamps.patch` →
  `stamp-not-advanced-after-restart`.
- `concurrentStamps`: `concurrentStamps-witness` and
  `concurrentStamps-takeover` replays, the competing-writers property,
  "two writers of one device at a fixed wall never share a stamp",
  `faults/concurrent-stamps.patch` → `duplicate-stamp`.
- `replyOrder`: `replyOrder-witness` replay, the drift property,
  "a reply at the drift boundary orders after the peer",
  `faults/reply-order.patch` → `reply-not-after-peer`.
- `pendingBody`: `pendingBody-witness` replay, the pending property,
  "a line whose blob has not arrived is left out and named",
  `faults/pending-body.patch` → `pending-treated-complete`.

## Pairs worked by hand

"Left" and "right" are the two inputs; the fact in **bold** is the only
difference. Both expected results come from the quoted sources, not from
the model or the code.

1. `unheldBatch`. One batch of two inputs: a body too large for a line
   for `shared`, then a small body for `private`. Left: the device holds
   `shared` and `private`. Right: the device holds **`shared` only**. A
   write to a partition the device does not hold is refused (S1), and a
   batch with an unavailable partition is refused before any part of it
   is written (S8). Left: both inputs are acknowledged, the first as a
   blob and a reference line in `shared`, the second as a line in
   `private`. Right: `PartitionUnavailableError`, no line, no blob, no
   clock advance.
2. `restartStamps`. The wall clock stays at 5. Writer 1 sends one record
   and is acknowledged at `5.0`. Left: writer 2 of the **same run** sends
   one record with an equal payload. Right: the device **crashes and
   restarts** before writer 2 sends. The clock is persisted and survives
   restarts (S4, S7), and with the wall clock not ahead the counter
   increments (S4). Both sides: writer 2 is acknowledged at `5.1`, after
   `5.0`.
3. `concurrentStamps`. The wall clock stays at 5; writers 1 and 2 each
   send one record with an equal payload. Left: writer 2 starts **after
   writer 1 is acknowledged**. Right: writer 2 starts **while writer 1
   holds the clock lock** and waits for it. The clock is read and
   replaced under the device-local lock (S1, S9), and stamps are strictly
   increasing (S4). Both sides: one occurrence at `5.0` and the other at
   `5.1`, both lines in the same `shared` shard of the device.
4. `replyOrder`. The peer writes a record stamped `8.0`; the local writer
   reads it, then replies; the drift allowance is 2. Left: the wall clock
   is **6**. Right: the wall clock is **5**. A stamp more than the
   allowance ahead of the wall clock is not adopted, otherwise the reply
   orders after it (S4). Left: `8 - 6 = 2` is admitted, the reply is
   `8.1`, after `8.0`. Right: `8 - 5 = 3` is not admitted, the reply is
   `5.1`, which the property does not constrain.
5. `pendingBody`. The peer writes a record whose body spilled into a
   blob. Left: sync delivers the line **and its blob**, then a read.
   Right: sync delivers the line **without its blob**, then a read. A
   referenced blob that is absent leaves the body pending (S3), and a
   pending body is not folded (S5). Left: the record is handed on with a
   complete body. Right: it is handed on as pending, never complete.

## What each control and witness shows

- `unheldBatch-control` (`LATE_CHECK`) publishes the blob of the first
  input before it checks the second input's partition and then refuses:
  the stray blob breaks the invariant. `unheldBatch-witness` reaches a
  refusal of a batch whose first input is a valid spill candidate for a
  held partition.
- `restartStamps-control` (`FORGET_CLOCK`) restarts from zero instead of
  the durable clock: at a fixed wall clock the send after the restart is
  acknowledged at the stamp acknowledged before it.
  `restartStamps-witness` reaches an acknowledgement after a restart that
  follows an earlier acknowledgement.
- `concurrentStamps-control` (`EARLY_READ`) reads the clock before taking
  its lock: both writers read the same predecessor and two occurrences
  are acknowledged at one stamp. `concurrentStamps-assumption`
  (`STALE_CLOCK`) keeps the read under the lock but lets a contender take
  over a live clock holder as if its lock were stale: the same repeated
  stamp, which is why the property holds only under the clock-lock
  assumption of `decisions.md`. `concurrentStamps-witness` reaches a
  writer that waited for the clock and then appended to the same shard,
  both acknowledged. `concurrentStamps-takeover` reaches a shard holder
  wrongly suspected and taken over while alive, that resumes and is
  acknowledged.
- `replyOrder-control` (`DROP_FLOOR`) reserves without the floor of what
  the writer read: the reply orders before the admitted peer stamp.
  `replyOrder-witness` reaches a reply whose writer read an admitted peer
  stamp ahead of its own wall clock.
- `pendingBody-control` (`PENDING_COMPLETE`) hands a reference on as
  complete before its blob arrived. `pendingBody-witness` reaches a read
  of a line whose blob had not arrived.
