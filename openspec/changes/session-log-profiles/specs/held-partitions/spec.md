# held-partitions Specification Delta

## MODIFIED Requirements

### Requirement: Leaving clears what this machine kept of the partition

Leaving SHALL clear this machine's device-local state of the partition:
its record of shards seen and the cached digests that may hold its text.
Leaving `private` SHALL also clear the board's device-local state that
belongs to that partition: the HTML page, the quiet notice's day state and
the index of transcript paths a hook was handed
(`board/session-paths.json`). The search index SHALL hold no record of the
partition after its next catch-up.

#### Scenario: The index forgets the partition

- **GIVEN** a private record that the search index returns
- **WHEN** the operator leaves `private` and the index catches up
- **THEN** the index no longer returns the record

#### Scenario: The transcript paths are cleared

- **GIVEN** the device state holds `board/session-paths.json`
- **WHEN** the operator leaves `private`
- **THEN** the file is gone after the leave
