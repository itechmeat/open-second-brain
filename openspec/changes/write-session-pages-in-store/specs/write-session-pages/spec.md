# Spec Delta

## ADDED Requirements

### Requirement: The page of a write session is a page of its lane

A session that answers `done` SHALL have written its page where the lists and the search of this machine read the lane. On a machine whose brain is in the store it SHALL write nothing into the vault, except into a file that lies at the target and that the store has not taken in yet.

#### Scenario: A source page on a machine with a store

- **WHEN** a session into `Brain/sources/` is submitted and answers `done`
- **THEN** the list of sources names the page, a search finds its text, and the vault has no new file or folder

#### Scenario: The note of a panel

- **WHEN** the last step of a panel is submitted on such a machine
- **THEN** its note is a page of `Brain/decisions/panels/` in the store

#### Scenario: A file that was never imported lies at the target

- **WHEN** a session merges onto or overwrites such a file and answers `done`
- **THEN** the file holds the committed page, the answer says that it waits for the import, and after the import the store holds the committed page

#### Scenario: Such a file lies where a page was removed

- **WHEN** an agent removed the page after the file was last written, and a session creates the page there and answers `done`
- **THEN** after the import the store holds the committed page, not the old text of the file

#### Scenario: A page waits in such a file

- **WHEN** the file was written after the removal, by a session or by a person, and a session creates the page there
- **THEN** it is refused with `target-exists`, and a merge takes the text of the file in

#### Scenario: Two sessions commit onto one page

- **WHEN** two sessions on a machine whose brain is in the store merge onto one page at the same time
- **THEN** the page holds the text of both, or one of them is refused with nothing written

#### Scenario: The store cannot be read in full

- **WHEN** a file lies at the target, the store shows no page there, and the file or a part of the store cannot be read
- **THEN** the commit is refused with `target-unsettled`, the file is unchanged, and the session can be submitted again

#### Scenario: A removed page is created with a text it had before

- **WHEN** the store took that text in from a file, an agent removed the page, another file is left, and a session creates the page with that text
- **THEN** the page is in the store, and it is the page after the import too

#### Scenario: A private file below local reach

- **WHEN** a caller below local reach names a target where a private file waits for the import
- **THEN** it gets the fixed answer of a withheld page, and the file is unchanged

#### Scenario: Such a file is private

- **WHEN** a session overwrites a file with a private mark or a private region with text that carries neither
- **THEN** the page is private after the import

#### Scenario: The new text of such a file names a private page

- **WHEN** a session merges onto or overwrites a file with a private mark, and the new text names that same page or another private one
- **THEN** the file keeps the mark, and the page is private after the import, also when the other page was opened meanwhile

#### Scenario: A private page is written again

- **WHEN** a session overwrites a private page of the store with text that carries no mark
- **THEN** the page stays private

### Requirement: A page that cannot be kept is refused

A session SHALL refuse a target that the store of this machine cannot hold, with a reason that names the path, and SHALL write nothing.

#### Scenario: A lane folder in another letter case

- **WHEN** a session is opened for `Brain/Sources/page.md` on a machine whose brain is in the store
- **THEN** it is refused with `target-unnamed`, and no session exists

#### Scenario: A name no record can carry

- **WHEN** the name holds a line break, is too long, starts like a drive, or is that of a sync tool's conflict copy
- **THEN** the session is refused with `target-unnamed`
