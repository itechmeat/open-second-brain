# note-revision-guard Specification Delta

## Purpose

How a write names the revision of the note it is based on, so that a later text is never overwritten unseen.

## ADDED Requirements

### Requirement: A write can name the revision it is based on

`brain_read_note` and every applied creation, update and append of a note SHALL return a checksum of the page. An update, an append or an edit that names a checksum SHALL be applied only when the page is still at it at the last comparison before its replacement, and SHALL otherwise be refused as `checksum_mismatch` with the current checksum and without a change. A write that names none SHALL behave as before.

#### Scenario: Nobody changed the page

- **WHEN** a page is read and updated with the returned checksum
- **THEN** the update is applied and returns a new checksum

#### Scenario: The owner changed one line in between

- **WHEN** the owner saves the page after the read, and the update names the old checksum
- **THEN** the update is refused with the current checksum, and the page is the one the owner saved

#### Scenario: The page changes while the write runs

- **WHEN** the page is at the named checksum when the write begins and is changed before the last comparison
- **THEN** the write is refused as `checksum_mismatch` with the checksum of the changed page

#### Scenario: Something else became of the page while the write runs

- **WHEN** the page is removed, is no longer readable for the caller, or is locked by its owner before the last comparison
- **THEN** the write is refused without a checksum, as `target_missing` in the first two cases and as `PAGE_LOCKED` in the third

#### Scenario: Only a part the caller is not shown changed

- **WHEN** the caller would be told the very checksum it sent
- **THEN** the write is refused as `target_changed`

#### Scenario: A batch

- **WHEN** the second of two operations of a batch names a checksum that does not match
- **THEN** the batch is refused with the index of that operation, and no page is changed

#### Scenario: A write that changes nothing

- **WHEN** an update that would leave the page as it is names an old checksum
- **THEN** it is refused as any other write with an old checksum

### Requirement: One of two writers with the same revision wins

Of two writers on one machine that name the same checksum of one page, at most one SHALL be applied, unless the page was brought back to that checksum in between, or one of the two lost its lock before its replacement, because it was stopped for longer than a lock of the machine lasts.

#### Scenario: Two processes with one checksum

- **WHEN** two processes read a page and both update it at once with the checksum they read
- **THEN** one update is applied, the other is refused, and the page holds the applied text

### Requirement: The checksum reveals nothing hidden

The checksum given to a caller on another machine SHALL depend only on the text that caller is shown, and no answer to such a caller, a repeated batch request included, SHALL hold a checksum of the whole page when a part of it is withheld.

#### Scenario: The private part changes

- **WHEN** only the text inside a private region changes and its lines stay
- **THEN** a caller on another machine gets the same checksum as before, and a caller on this machine another one

#### Scenario: A batch request is repeated from another machine

- **WHEN** a batch request that was applied on this machine is sent again by a caller on another machine
- **THEN** the kept answer is returned without a checksum
