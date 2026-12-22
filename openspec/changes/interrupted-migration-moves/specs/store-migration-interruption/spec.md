# Spec Delta

## ADDED Requirements

### Requirement: An interrupted rollback is never read as an edit

A rollback SHALL leave every entry of `Brain/` whole or missing wherever it stops, and a rollback run again SHALL restore the snapshot without writing a half copied file back. Edits made between the two runs SHALL be kept.

#### Scenario: The restore stops in the middle of a page

- **WHEN** a rollback stops while it restores the tree and is run again
- **THEN** every page equals its snapshot version or the edit made after the stop
- **AND** no page holds a part of another version of itself

#### Scenario: An earlier release left half a file

- **WHEN** a rollback finds a file that a stopped rollback of an earlier release left cut short
- **THEN** it copies the tree aside, restores the file whole and names the copy in its report

### Requirement: A move across volumes never deletes the only copy

A removal of the legacy tree SHALL delete a source file only while the archive holds the same bytes, and SHALL never delete an archive because the source differs from it. The same SHALL hold when the tree is put back.

#### Scenario: The deletion of the source stops

- **WHEN** a removal with its archive on another volume stops while it deletes the source, and is run again
- **THEN** it finishes, and every item that was in the legacy tree is in the archive or the store

#### Scenario: A file in the vault is its archived version cut short

- **WHEN** a resumed removal finds such a file
- **THEN** it refuses, moves nothing and says how to keep either version
