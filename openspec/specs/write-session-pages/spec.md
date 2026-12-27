# write-session-pages Specification

## Purpose

Where the page of a write session is kept, and what happens to a file that an earlier release left in the vault.

## Requirements

### Requirement: The page of a write session is a page of its lane

A session that answers `done` SHALL have written its page where the lists and the search of this machine read the lane. On a machine whose brain is in the store it SHALL write nothing into the vault.

#### Scenario: A source page on a machine with a store

- **WHEN** a session into `Brain/sources/` is submitted and answers `done`
- **THEN** the list of sources names the page, a search finds its text, and the vault has no new file or folder

#### Scenario: The note of a panel

- **WHEN** the last step of a panel is submitted on such a machine
- **THEN** its note is a page of `Brain/decisions/panels/` in the store

#### Scenario: Two sessions commit onto one page

- **WHEN** two sessions on a machine whose brain is in the store merge onto one page at the same time
- **THEN** the page holds the text of both, or one of them is refused with nothing written

#### Scenario: A private page is written again

- **WHEN** a session overwrites a private page of the store with text that carries no mark
- **THEN** the page stays private

### Requirement: A file that may be the only copy of its text is settled by the import

Where a file lies at a target of which the store holds no page, a session SHALL commit only when the store certainly took the text of that file in from a file before. Otherwise it SHALL refuse the commit with `target-unsettled`, write nothing, stay open for the same submit, and name `o2b brain migrate-store`.

#### Scenario: A file the store did not take in

- **WHEN** the store never held the page, or holds only its removal, and a file with another text lies at the target
- **THEN** a create, a merge and an overwrite are refused with `target-unsettled`, the file and the store are unchanged, and after the import the same submit is answered by what the import made of the file

#### Scenario: A file the store took in before

- **WHEN** the page came from a file, it was removed since, and the file with that text is left
- **THEN** a create puts the page into the store, and it is still the page after the next import

#### Scenario: Something cannot be read

- **WHEN** the file or a part of the store cannot be read
- **THEN** the commit is refused with nothing written, and the session can be submitted again

#### Scenario: A private file below local reach

- **WHEN** a caller below local reach names a target where such a file is private
- **THEN** it gets the fixed answer of a withheld page, and the file is unchanged

### Requirement: A page that cannot be kept is refused

A session SHALL refuse a target that the store of this machine cannot hold, with a reason that names the path, and SHALL write nothing.

#### Scenario: A lane folder in another letter case

- **WHEN** a session is opened for `Brain/Sources/page.md` on a machine whose brain is in the store
- **THEN** it is refused with `target-unnamed`, and no session exists

#### Scenario: A name no record can carry

- **WHEN** the name holds a line break, is too long, starts like a drive, or is that of a sync tool's conflict copy
- **THEN** the session is refused with `target-unnamed`
