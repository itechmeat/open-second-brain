# held-partitions Specification Delta

## MODIFIED Requirements

### Requirement: Leaving clears what this machine kept of the partition

Leaving SHALL clear this machine's device-local state of the partition:
its record of shards seen and the cached digests that may hold its text.
Leaving `private` SHALL also clear the board's device-local state that
belongs to that partition: the HTML page, the quiet notice's day state and
the index of transcript paths a hook was handed
(`board/session-paths.json`), the last under its own lock; a removal of
it that fails SHALL refuse the leave (`clear-failed`) with the partition
still held, never a clean leave with the file in place. The search index SHALL hold no record of the
partition after its next catch-up.

#### Scenario: The index forgets the partition

- **GIVEN** a private record that the search index returns
- **WHEN** the operator leaves `private` and the index catches up
- **THEN** the index no longer returns the record

#### Scenario: The transcript paths are cleared

- **GIVEN** the device state holds `board/session-paths.json`
- **WHEN** the operator leaves `private`
- **THEN** the file is gone after the leave

#### Scenario: A first write of the index in flight

- **GIVEN** a hook's first write of `board/session-paths.json` holds the index's lock, past its held check and before its rename, and still holds it when the store's wait for the lock runs out
- **WHEN** the operator leaves `private`
- **THEN** the leave waits for the lock and is refused with `clear-failed`, the partition still held; the next leave removes the file the write left

#### Scenario: The index cannot be removed

- **GIVEN** the device state holds `board/session-paths.json` and its lock is another holder's past the store's wait, or its removal fails (a sharing violation)
- **WHEN** the operator leaves `private`
- **THEN** the leave is refused with `clear-failed`, the file stays and the partition is still held here; the next leave removes it
