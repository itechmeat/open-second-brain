# store-migration-interruption Specification

## Purpose

State what an interrupted migration or rollback of the store leaves behind, so that no half copied file is read as an edit and no only copy is deleted.

## Requirements

### Requirement: An interrupted rollback is never read as an edit

A rollback SHALL leave every entry of `Brain/` whole or missing wherever it stops, and a rollback run again SHALL restore the snapshot without writing a half copied file back. Edits made between the two runs SHALL be kept: in the tree, or, when the store's version has to replace the page, in a copy the report names.

#### Scenario: The restore stops in the middle of a page

- **WHEN** a rollback stops while it restores the tree and is run again
- **THEN** every page equals its snapshot version or the edit made after the stop
- **AND** no page holds a part of another version of itself

#### Scenario: A page is edited after the tree was restored

- **WHEN** a rollback stopped after it restored the tree, a page is edited, and the rollback is run again
- **THEN** the page is copied aside before the store's version replaces it, and the report names the copy
- **AND** a page that holds the bytes of the snapshot, or already holds the store's version, is not taken for an edit
- **AND** no record of the store is lost or written twice

#### Scenario: An edited page is a link to a file outside `Brain/`

- **WHEN** a resumed rollback replaces the edited file a page links to and an edited page below `Brain/`
- **THEN** each edit has a copy of its own, by its path in the vault

#### Scenario: An earlier release left half a file

- **WHEN** a rollback finds a file that a stopped rollback of an earlier release left cut short
- **THEN** it copies the tree aside, restores the file whole and names the copy in its report
- **AND** a rollback stopped after that names the copy too, in its error and in the report of the next run

#### Scenario: Another machine shortened a page

- **WHEN** a rollback finds a shortened page and nothing shows that an earlier release stopped while it restored the tree
- **THEN** it keeps the edit, whatever other pages are missing

### Requirement: A move across volumes never deletes the only copy

A removal of the legacy tree SHALL delete a source file only while the archive holds the same bytes, and SHALL never delete an archive because the source differs from it. The same SHALL hold when the tree is put back.

#### Scenario: The deletion of the source stops

- **WHEN** a removal with its archive on another volume stops while it deletes the source, and is run again
- **THEN** it finishes, and every item that was in the legacy tree is in the archive or the store

#### Scenario: A file in the vault is its archived version cut short

- **WHEN** a resumed removal finds such a file
- **THEN** it refuses, moves nothing and says how to keep either version

### Requirement: A move onto an existing target keeps both versions

A removal that finds its target in the archive SHALL complete the move, on one volume as across two: it keeps every version it replaces beside the archive and names that folder in its report. When it cannot keep a version, it SHALL stop before it replaces it and leave the root in the vault.

#### Scenario: The target is already in the archive

- **WHEN** a removal is run again after sync brought back a root that is already in the archive
- **THEN** the archive holds the version of the vault, and the version it replaced is kept beside the archive

#### Scenario: The tree goes back after a version was replaced

- **WHEN** a removal replaced a version in the archive and then puts the tree back
- **THEN** its report or its error names the folder that holds the replaced version

#### Scenario: A check refuses the removal that was run again

- **WHEN** a removal replaced a version and stopped, and a check refuses the next run before or after it holds the gate
- **THEN** the error and the state of the automatic removal name the folder, and nothing in it is changed
