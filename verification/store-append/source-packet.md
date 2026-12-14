# Source packet of the store append protocol

The sources of rule 2 of [the verification rules](../../docs/verification.md)
for the append protocol of the store engine of Open Second Brain. Every
invariant of `invariants.md` is written from the clauses quoted here and
from the public type declarations named at the end, never from the code
of the engine or its tests. Each clause is cited by its document and
heading, so the citation stays true after the change that holds it is
archived into `openspec/specs/`.

## S1. Layout

Document: `src/core/store/FORMAT.md`, heading "Layout", sections
"Partitions" and "Shards".

> A machine that does not hold a partition works on the partitions it
> has; a write to a partition the machine does not hold is refused.

> A device writes only shards that carry its own device id. Concurrent
> agents on one device append to the same file. Two machines therefore
> never write the same file, and a file-sync tool never has to merge one.

> Every line of a shard is one record, encoded as UTF-8 JSON and
> terminated by a newline (`\n`). A record is written with a single
> append, under a lock that is local to the writing device and never
> stored inside the store. A line, newline included, is at most 16384
> bytes long (the line-size cap); a record whose line would be longer has
> its body spilled into a blob.

## S2. Record envelope

Document: `src/core/store/FORMAT.md`, heading "Record envelope", section
"Blob references".

> When a line would exceed the line-size cap, the writer stores the body
> as a blob and writes a blob reference as the line's body

> The reference's hash equals the record's `sum`, and `bytes` is a
> non-negative integer.

## S3. Blobs

Document: `src/core/store/FORMAT.md`, heading "Blobs".

> A blob is written once, with an exclusive create, and never rewritten
> or appended to.

> A blob that is referenced but absent, or whose content does not hash to
> its name, or whose length is not the `bytes` of the reference, is
> pending: a reader shows the record with its body marked pending and
> fills the body in on a later read, once the sync tool has delivered the
> whole file.

## S4. Clock rules

Document: `src/core/store/FORMAT.md`, heading "Clock rules".

> Every device keeps a hybrid logical clock and persists it in its
> device-local state, so it survives restarts.

> Send rule: for each new record, when the wall clock is ahead of the
> local clock's physical part, the stamp is the wall clock with counter 0;
> otherwise the physical part stays and the counter increments. The result
> becomes the local clock. A device's stamps are therefore strictly
> increasing even when its wall clock steps backwards.

> Receive rule: whenever a device ingests records from other devices, it
> raises its local clock to at least the largest stamp it ingested. A
> record written in reply to a remote record therefore orders after it,
> even when the replying machine's wall clock is behind. A stamp whose
> physical part is more than one day (86400000 ms) ahead of the device's
> wall clock is not adopted, so one record from a broken clock cannot move
> every later stamp into the far future. Reading a record counts as
> ingesting it: a record that replaces or removes one its writer read
> orders after it.

> Stamps compare by physical part, then by counter.

## S5. Order and folds

Document: `src/core/store/FORMAT.md`, heading "Order and folds".

> A record that is delivered twice (for example after a file was
> restored) is applied once, by its `id`.

> A record whose body is still a pending blob is not folded until its
> body arrives.

## S6. Reading

Document: `src/core/store/FORMAT.md`, heading "Reading".

> An incomplete last line (no terminating newline) or a last line that
> fails verification is skipped and read again on a later pass. It is not
> treated as deleted: a sync tool may still be delivering the rest of the
> file.

## S7. Device-local state

Document: `src/core/store/FORMAT.md`, heading "Device-local state".

> Each machine keeps a device-local directory outside the store, keyed by
> the store id: append locks, the persisted clock, blob temp files, the
> search index, caches, hook state and snapshots. [...] It is never
> synced.

## S8. The storage protocol requirements

Document: the change `store-door`, `specs/store-door/spec.md`, after its
archive `openspec/specs/store-door/spec.md`.

Requirement "Store identity and partition membership survive the
transition":

> The engine SHALL refuse a batch containing an unavailable partition
> before writing any part of it.

Its scenario "A mixed batch":

> **WHEN** the last input names an unheld partition and the first would
> spill to a blob **THEN** neither a shard line nor a blob nor a clock
> advance is produced

Requirement "Appends and reads preserve the storage protocol", scenarios
"A reply with a slow clock", "Two writers contend on one device" and
"Bytes arrive late":

> **WHEN** a reader observes an admissible future stamp and the device
> replies with a wall clock behind it **THEN** the reply orders after the
> observation and a subsequent send after reopen orders after the reply

> **WHEN** two writers at fixed wall time contend for the same device
> clock and shard under the bounded clock-lock exclusion of Decision 6
> **THEN** the acknowledged occurrences carry distinct stamps and a send
> after restart exceeds both

> **WHEN** a valid line lacks its terminator or a verified reference lacks
> its blob **THEN** the reader withholds the unfinished line or body and
> the next read after completion returns the record without a duplicate

## S9. The clock lock and its stale rule

Document: the change `store-door`, `design.md`, Decision 3, row
"Locking", and Decision 6, "Clock-lock assumption".

> Keep it whole and single in `src/core/store/local-lock.ts` and
> `process-lock.ts`: wait loop, retries, [...] the stale rule
> `STORE_LOCK_STALE_MS` [...] The engine selects every target and the
> order of acquisition and runs the clock read and replacement inside the
> clock lock

> State in `decisions.md` that for the uniqueness properties each live
> clock critical section from acquisition through read, replacement and
> release lasts strictly less than `STORE_LOCK_STALE_MS` (60,000 ms,
> defined in the host-side `local-lock.ts`) as measured by contenders,
> including pauses and clock skew.

## Public type declarations

The change `store-door`, `design.md`, Decision 2 ("The public contract")
and Decision 3 ("Explicit inputs and state"), which declare:

- `appendRecord(handle, input)` and `appendRecords(handle, inputs)`, which
  return one `AppendResult` or an array in input order, and
  `PartitionUnavailableError` for a partition outside `handle.partitions`;
- `AppendInput`, `AppendResult`, `AppendStamp` and `Hlc`, with
  `HLC_MAX_DRIFT_MS`, `sendHlc`, `receiveHlc` and `receiveRaises`;
- `ReadRecord` with `BodyState` (`"inline"`, `"blob"` or `"pending"`),
  `ShardRead` and `ShardScan`;
- `StoreResources` with `noteObservedClock` and `observedClockFloor`, the
  volatile receive floor a resource object holds;
- `StoreLockServices` (`withLock`, `processLockHeld`, `awaitProcessLock`,
  `processId`) and `WriteAdmission` (`assertWriteAllowed`).
