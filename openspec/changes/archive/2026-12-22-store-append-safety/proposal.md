# Proposal

## Why

Two faults of the store can make a write or a record disappear from view without a word.

1. A saved store clock that is present but damaged was read as no clock. The next record was then stamped by the wall clock alone. When the wall clock stood behind the last record, a later write ordered before an earlier one: a pinned text that was set and then cleared stayed visible, although the clear was acknowledged and kept.
2. A read of the store turned an error of the caller's own function into an unreadable shard. A fault of the program looked like damage of the data, and every record of the shard was left out.

Creating a store without a source of identifiers also failed with an error that named nothing.

## What Changes

1. Only a missing clock file counts as no clock. A clock file that does not read as a clock is refused under the clock lock, by the engine and by the older clock code, and its bytes stay. The error names the file and the command that repairs it.
2. A new command, `o2b store clock restore`, sets the clock again from the records on this machine and the wall clock. It keeps the damaged file aside, never lowers a clock that reads, and refuses while a shard cannot be read in full, unless `--force` is given.
3. The doctor reports a damaged clock as `store-clock-damaged` and one that cannot be read as `store-clock-unreadable`.
4. Every error a function of the caller throws leaves a stream read unchanged: in the engine, in the older reader, in the reader that continues from recorded positions and in the reader of a dream window.
5. Two filters that could throw on a record of an odd shape no longer do. A log event whose type is no string matches no type, and a stamp past the last date is later than every window.
6. `initStore` refuses a missing source of identifiers by name, before any disk access.

Stored bytes and the format version do not change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `store-door`: the damaged clock and its way out, errors of callers, and the refusal of a missing identifier source.

## Impact

`src/core/store-engine/`, `src/core/store/clock-store.ts`, `src/core/store/clock-restore.ts`, the four readers, `src/core/store/read/log-events.ts` and `read-view.ts`, `src/cli/store-clock.ts`, the doctor's check of the device-local state, the command snapshots, the catalogue, `docs/brain-store.md` and `docs/cli-reference.md`. A machine whose clock file is damaged refuses writes until the command has run; before, it went on writing with a wrong order.
