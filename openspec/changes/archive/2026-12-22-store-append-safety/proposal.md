# Proposal

## Why

Two faults of the store can make a write or a record disappear from view without a word.

1. A saved store clock that is present but damaged was read as no clock. The next record was then stamped by the wall clock alone. When the wall clock stood behind the last record, a later write ordered before an earlier one: a pinned text that was set and then cleared stayed visible, although the clear was acknowledged and kept.
2. A read of the store turned an error of the caller's own function into an unreadable shard. A fault of the program looked like damage of the data, and every record of the shard was left out.

Creating a store without a source of identifiers also failed with an error that named nothing.

## What Changes

1. Only a missing clock file counts as no clock. A clock file that does not read as a clock refuses every append under the clock lock, and its bytes stay. The error names the file and the command that repairs it. A read is still answered: it saves nothing, says once that the clock is damaged, and leaves a hand-over it would have made for later. A pass that writes files beside its records is refused before the first one.
2. A new command, `o2b store clock restore`, sets the clock again from the records on this machine and the wall clock. It keeps the damaged file aside, never lowers a clock that reads, and refuses while a shard cannot be read in full or holds a stamp this device cannot have issued, unless `--force` is given. It names the records of other devices it left out, and says when the clock now stands more than a day ahead of the machine's date.
3. The doctor reports a damaged clock as `store-clock-damaged` and one that cannot be read as `store-clock-unreadable`.
4. Every error a function of the caller throws leaves a stream read unchanged: in the engine, in the older reader, in the reader that continues from recorded positions and in the reader of a dream window.
5. Two filters that could throw on a record of an odd shape no longer do. A log event whose type is no string matches no type, and a stamp past the last date is later than every window.
6. `initStore` refuses a missing source of identifiers by name, before any disk access.
7. After the largest counter a stamp can hold, the clock goes to the next millisecond. Before, the next line and the saved clock carried a stamp no reader accepts. The restore command understands such a line and goes past it.
8. `o2b brain freeze` and `o2b brain unfreeze` say that the brain is frozen, or no longer frozen, and that the log entry is missing, when only the entry could not be written. Before, they reported a failure for a change that had taken hold.

Stored bytes and the format version do not change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `store-door`: the damaged clock and its way out, reads over it, the end of the counter, errors of callers, and the refusal of a missing identifier source.

## Impact

`src/core/store-engine/`, `src/core/store/clock-store.ts`, `src/core/store/clock-restore.ts`, the four readers, `src/core/store/read/log-events.ts` and `read-view.ts`, `src/cli/store-clock.ts`, the entry of the dream owner gate, of the view render and of topic planning, `src/core/brain/policy/freeze.ts` and its command, the doctor's check of the device-local state, the command snapshots, the catalogue, `docs/brain-store.md` and `docs/cli-reference.md`. The door of the store engine gains the pure function `unusableStamp`, the clock read `readSavedClock` and the error `StoreClockDamagedError`. A machine whose clock file is damaged refuses writes until the command has run; before, it went on writing with a wrong order.
