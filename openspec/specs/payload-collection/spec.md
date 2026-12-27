# payload-collection Specification

## Purpose

State which references keep a stored payload, which vaults and configuration are counted, and that an incomplete count removes nothing and reveals nothing private.

## Requirements

### Requirement: Store records keep a payload

The system SHALL count a payload as referenced when a file of a brain store partition held on the machine, or of the state the machine keeps outside the vault, names it.

#### Scenario: Machine that keeps its memory in the store

- **WHEN** the only reference to a payload is a record in the shared or the private partition and `o2b brain payload gc --apply` runs
- **THEN** the payload stays, and a payload nothing names is removed

### Requirement: Every vault bound to the store counts

On a machine that keeps its memory in the store, the system SHALL read the configured vault and every vault the machine bound to the store, now or before. A bound vault that is not there now, and a list of bound vaults that cannot be read or was set aside as damaged, SHALL count as unread places. A folder that took the place of a bound vault SHALL be read as well.

#### Scenario: Payload named in another bound vault

- **WHEN** only a note in a vault bound to the store earlier names a payload and the gc runs for another vault
- **THEN** the payload stays

#### Scenario: Bound vault on a disk that is away

- **WHEN** a bound vault is missing, or an empty folder is in its place
- **THEN** the gc removes nothing and names the vault

### Requirement: The vaults read are named

`o2b brain payload gc` SHALL name the vaults whose pages it read, with and without `--apply`, since a vault bound before this requirement and replaced since is not known to the machine.

#### Scenario: Two vaults on one store

- **WHEN** the gc runs on a machine with two bound vaults
- **THEN** its text and its JSON name both, and a bound vault that was left out with `--ignore-unread` is not among them

### Requirement: References and payloads come from one config

The system SHALL list and remove payloads under the same machine config it counts references with.

#### Scenario: Another config

- **WHEN** the gc runs with a config that names another store
- **THEN** no payload of the default config's store is removed

### Requirement: An incomplete count removes nothing

The system SHALL call no payload unreferenced while a place that may name one could not be read. `o2b brain payload gc` SHALL then name each such place with a reason, remove nothing and exit 1. With no payload stored it SHALL read nothing, name no place and exit 0.

#### Scenario: Unreadable page or folder

- **WHEN** a page or a folder of the vault cannot be read
- **THEN** the gc removes nothing, with and without `--apply`, and names it

#### Scenario: Link to a folder outside

- **WHEN** a link in the vault leads to a folder outside it
- **THEN** the text files there count as references, each folder is read once, and only a place there that cannot be read stops the removal

#### Scenario: The operator vouches for a place

- **WHEN** `--ignore-unread` names a place the gc could not read
- **THEN** the gc goes on without it and what lies below it, still counts what can be read, and does not accept a part of the store

#### Scenario: Damaged or missing part of the store

- **WHEN** a shard is damaged or gone, a record body has not arrived, or a held partition lost its identity file
- **THEN** the gc removes nothing and names the place

### Requirement: The doctor reports an incomplete count

The doctor SHALL report an incomplete count as `payload-scan-incomplete`. With no payload stored it SHALL read the vault alone and report no incomplete count.

#### Scenario: Damaged shard at local reach

- **WHEN** a shard of a held partition is damaged, a payload is stored and the caller is at local reach
- **THEN** the finding names the place and the reason, and no payload is called unreferenced

#### Scenario: No payload stored

- **WHEN** a part of the store cannot be read and no payload is stored
- **THEN** the doctor reports no incomplete count

### Requirement: The finding keeps the private partition hidden

Below local reach a gap in the private partition or the machine's own state SHALL change no finding, and any other gap SHALL be reported without path, reason or number. A list of bound vaults, a bound vault and a store that cannot be opened count as the machine's own state.

#### Scenario: Unreadable private shard below local reach

- **WHEN** a shard of the private partition is damaged and the caller is below local reach
- **THEN** the findings and their counts are those of the undamaged brain

#### Scenario: Unreadable shared shard below local reach

- **WHEN** a shard of the shared partition is damaged and the caller is below local reach
- **THEN** the finding has its code and no path, and its text does not mention the partition or the store

### Requirement: A verdict on a payload reveals no private reference

Below local reach the doctor SHALL call no payload unreferenced, and SHALL report a missing one only by references outside the private partition and the machine's own state.

#### Scenario: Unreferenced payload below local reach

- **WHEN** nothing names a stored payload and the caller is below local reach
- **THEN** no finding calls it unreferenced

#### Scenario: Missing payload named only in private

- **WHEN** only private records name a missing payload and the caller is below local reach
- **THEN** no finding reports it, also when the private record names it through another payload
