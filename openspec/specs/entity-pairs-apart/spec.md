# entity-pairs-apart Specification

## Purpose

How two entities that look alike are recorded as different, and what respects that record.

## Requirements

### Requirement: A pair can be recorded as not the same

`o2b brain entity distinct <a> <b>` SHALL record that two entities are not the same, and `--undo` SHALL take the record back. Both SHALL be safe to repeat. The entity's output SHALL show the ids it is held apart from.

#### Scenario: Recorded twice

- **WHEN** the command runs twice, the second time with the names in the other order
- **THEN** one record exists and both calls succeed

#### Scenario: An unknown name

- **WHEN** one of the two names no entity
- **THEN** the command is refused and nothing is written

### Requirement: A pair held apart is not nominated again

No scan SHALL nominate a pair held apart as the same entity, in either order, after a restart and on every machine the page has reached. Every other pair SHALL be nominated as before. Two pages that claim the same name or alias SHALL still be reported.

#### Scenario: Two doctor runs

- **WHEN** "Ada Lovelace" and "Ada K. Lovelace" are held apart and doctor runs twice
- **THEN** neither run names the pair, and a third page "A. Lovelace" is nominated as before

#### Scenario: Undone

- **WHEN** the record is taken back
- **THEN** the next run nominates the pair

#### Scenario: An older version

- **WHEN** an older version updates the page
- **THEN** the record is still there afterwards

### Requirement: The record does not name a private entity in a shared page

When exactly one of the two entities is private at the time of the record, it SHALL stand on the private page only. Recording the pair again SHALL move a record that stands on the wrong page. A shared page that the record or a merge writes SHALL in the same write give up every record that names an entity made private since, and stay shared.

#### Scenario: One private entity

- **WHEN** a shared and a private entity are held apart
- **THEN** the shared partition holds neither the id nor the name of the private one

#### Scenario: One becomes private later

- **WHEN** one of two shared entities held apart becomes private and the pair is recorded again
- **THEN** the record stands on the private page and no longer on the shared one

### Requirement: A merge respects the record

A merge of two entities held apart SHALL be refused, with and without `--force`. A merge of an entity with a third one SHALL carry the third one's records to the survivor, one that names an entity whose page has not arrived on this machine included. Without a recovery point it SHALL write no record.

#### Scenario: The third entity

- **WHEN** B is held apart from C, and C is merged into A
- **THEN** B is held apart from A

#### Scenario: The third entity is held apart from a private one

- **WHEN** a private B is held apart from a shared C, and C is merged into a shared A
- **THEN** A stays shared, no shared page names B, and B is held apart from A
