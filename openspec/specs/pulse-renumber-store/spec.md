# pulse-renumber-store Specification

## Purpose

State which store a record of the pulse board goes to, and how the board behaves when that store takes no write.

## Requirements

### Requirement: A board record goes to the store the board was read from

Every record of the pulse board SHALL be appended to the store the board was read from, whichever store the machine config names at the append. This holds for a board write, the end of a session, a move, an adoption, a display name, the order of the projects, and the renumbers of the watch service.

#### Scenario: The machine config names another store

- **WHEN** the watch service holds store A with a displaced item, and the machine config then names store C
- **THEN** the next check appends one renumber to store A, and the item is no longer displaced
- **AND** store C receives no record, and later checks append nothing

### Requirement: A store that takes no write keeps its board on the page

When the store refuses a renumber, the check of the watch service SHALL go on: it SHALL write the page file and serve the web page from the board as it is, with the item still shown as displaced. The service SHALL log the reason once while it stays the same, and a later check SHALL append the renumber.

#### Scenario: A record arrives while the store is frozen

- **WHEN** a store with a displaced item is frozen, and a record of another machine arrives
- **THEN** the next check shows that record on the page file and on the web page
- **AND** no renumber is written, and the log names the freeze once

#### Scenario: The freeze ends

- **WHEN** the store is unfrozen
- **THEN** the next check appends the renumber

### Requirement: Only a refusal of the store is waited out

A refusal of the store SHALL be a freeze, a running migration, a partition this machine does not hold, or a record that may not go to `shared`. Any other failure of the append (no space, no access, no device, another store) SHALL fail the check.

#### Scenario: The store's files cannot be written

- **WHEN** a store with a displaced item takes no write because access to its files is denied
- **THEN** the check fails with that error

### Requirement: A board write inside a private operation is refused

A board record SHALL never be written to the `private` partition, and a private operation SHALL never write a board record to `shared`. A board write made inside a private operation SHALL be refused with reason `invalid` and a message that names the private operation. The end of a session, a move, an adoption, and a write of the shared settings SHALL fail there with the store write reason `shared-only`. Nothing SHALL be written to either partition.

#### Scenario: A raise inside a private operation

- **WHEN** an agent's raise runs inside a private operation
- **THEN** the call is refused with reason `invalid`, and neither partition gains a record

#### Scenario: The owner's writes inside a private operation

- **WHEN** a move, an adoption, a display name or an order is written inside a private operation
- **THEN** it fails with the reason `shared-only`, and neither partition gains a record
