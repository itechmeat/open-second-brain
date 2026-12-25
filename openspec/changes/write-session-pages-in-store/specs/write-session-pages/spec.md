# Spec Delta

## ADDED Requirements

### Requirement: The page of a write session is a page of its lane

A session that answers `done` SHALL have written its page where the lists and the search of this machine read the lane. On a machine whose brain is in the store it SHALL write nothing into the vault.

#### Scenario: A source page on a machine with a store

- **WHEN** a session into `Brain/sources/` is submitted and answers `done`
- **THEN** the list of sources names the page, a search finds its text, and the vault has no new file or folder

#### Scenario: The note of a panel

- **WHEN** the last step of a panel is submitted on such a machine
- **THEN** its note is a page of `Brain/decisions/panels/` in the store

#### Scenario: A private page is written again

- **WHEN** a session overwrites a private page with text that carries no mark
- **THEN** the page stays private

### Requirement: A page that cannot be kept is refused

A session SHALL refuse a target that the store of this machine cannot hold, with a reason that names the path, and SHALL write nothing.

#### Scenario: A lane folder in another letter case

- **WHEN** a session is opened for `Brain/Sources/page.md` on a machine whose brain is in the store
- **THEN** it is refused with `target-unnamed`, and no session exists
