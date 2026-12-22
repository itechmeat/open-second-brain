## ADDED Requirements

### Requirement: Store records keep a payload

The system SHALL count a payload as referenced when a file of a brain store partition held on the machine, or of the state the machine keeps outside the vault, names it.

#### Scenario: Machine that keeps its memory in the store

- **WHEN** the only reference to a payload is a record in the shared or the private partition and `o2b brain payload gc --apply` runs
- **THEN** the payload stays, and a payload nothing names is removed

### Requirement: An incomplete count removes nothing

The system SHALL call no payload unreferenced while a place that may name one could not be read. `o2b brain payload gc` SHALL then name each such place with a reason, remove nothing and exit 1.

#### Scenario: Unreadable page or folder

- **WHEN** a page or a folder of the vault cannot be read
- **THEN** the gc removes nothing, with and without `--apply`, and names it

#### Scenario: Damaged or missing part of the store

- **WHEN** a shard is damaged or gone, a record body has not arrived, or a held partition lost its identity file
- **THEN** the gc removes nothing and names the place

### Requirement: The finding keeps the private partition hidden

The doctor SHALL report an incomplete count as `payload-scan-incomplete`. Below local reach the finding SHALL carry no path, reason or number of places, and a missing payload SHALL be reported only by references outside the private partition and the machine's own state.

#### Scenario: Unreadable private shard below local reach

- **WHEN** a shard of the private partition is damaged and the caller is below local reach
- **THEN** the finding has its code and no path, and its text does not mention the partition or the store

#### Scenario: Missing payload named only in private

- **WHEN** only private records name a missing payload and the caller is below local reach
- **THEN** no finding reports it
