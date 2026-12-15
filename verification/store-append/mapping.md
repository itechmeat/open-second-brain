# Model to door mapping

How the append model (`model.qnt`, `append.qnt`) is replayed against the
store engine door (`src/core/store-engine/index.ts`) in
`tests/verification/store-append/replay.test.ts`, and where the door
cannot stand inside one model step, which fault case drives the steps
apart instead (design Decision 6).

## Scale and names

One model time unit is half a day in milliseconds
(`43_200_000`), so the bound drift of two units is the engine's
`HLC_MAX_DRIFT_MS` of 86_400_000. A wall of `w` units is the door clock
reading `w * 43_200_000` milliseconds. Writer `1` and writer `2` are two
writable handles of one device (`dev-a`) over one store, each with its
own store resources object: the model's per-writer volatile stamp and
clock floor are that object's persisted-clock memo and observed floor.
The peer device is `dev-peer` in a second store directory with the same
layout; a line or blob is delivered by copying its file into the first
store, which is what `gotLines` and `gotBlobs` record. Record `occ` is
the ULID `recordId(occ)` of the contract fixtures, handed to the door
through each handle's `nextRecordId` queue. A payload is the body
`{text}` of that one character, repeated to 20,000 characters when the
model line carries it as a blob.

## Actions

| Model action | Door step |
| --- | --- |
| `init` | `initStore` of both partitions (or the traced subset) at one store id; a reader handle and two writer handles are opened over it. Nothing else is created. |
| `peerWrite(line)` | The line's bytes are built with the legacy record builder (peer stamp, peer device, blob reference when the payload spills) and written to the peer directory's shard file. No door call: the peer is outside this store. |
| `deliverLine(line)` | The peer shard file's line is appended to the same relative shard of this store (creating the folder), as a sync delivery would land it. |
| `deliverBlob(payload)` | The blob file is copied into this store's partition blob folder under its content name. |
| `observe(w, line)` | `readShard` of the delivered shard through writer `w`'s handle. Its floor rises by the record, as the model's gather does. |
| `read` | `readStreamRecords` of the events stream through writer 1's handle: the whole present set is gathered, and a record whose blob has not arrived is left out and named pending. |
| `acquire(w)`, `replace(w)`, `publish(w)`, `enter(w)`, `appendLine(w)` | One door step: `appendRecords` of writer `w` with the batch the trace acked at this `appendLine`, at the acked wall. The four sub-steps have no door call of their own. |
| `crash(w)` | Writer `w`'s handle and resources are closed for good; the next writer of the device is a fresh resources object (a process restart). In `restartStamps` the surviving writer is the restart. |

## Observable facts compared after every door step

- the local shard lines of the store: occ, device, partition, stamp in
  model units, and whether the body is a blob reference;
- the blob names present in each partition;
- the persisted clock file of `dev-a`, in model units (the model's
  durable stamp);
- the ack stamps of the appends so far, as a multiset, pairwise
  distinct;
- after a read: the records the door returned complete and the pending
  blob names, against the trace's view entries;
- after an observation: the writer's floor in its resources, against
  the trace's volatile floor.

Between door steps (a run of `acquire` to `enter` that has not reached
its `appendLine`), the replay asserts the store and the clock file are
unchanged: at the door that stretch is inside one call, so nothing is
observable there. Stamp equality is compared as a multiset, not per
writer: when two writers' sub-steps interleave (the takeover trace),
the door reserves stamps in `appendLine` order while the model reserved
them in `replace` order, so which writer holds which stamp of the pair
can differ while the pair, its distinctness and the durable maximum
agree. The unheld-batch trace ends at its `acquire`; the replay closes
it at the door by attempting the traced batch's private append and
asserting the refusal writes nothing.

## States between the sub-steps

A public append call spans `acquire` to `appendLine`; its interior
crash states are driven by fault cases, not replayed: the contract
suite's partial-batch case stops the batch between shards through
`onShardAppended` and names the completed inputs after close; the
seeded faults of `faults/` remove one rule of the protocol inside a
staged copy of the engine and show the matching check failing (the
adjustment of `enter` has no decision in the model before the append
releases the lock, so no fault is seeded for it).
