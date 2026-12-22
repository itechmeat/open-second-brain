# Spec Delta

## ADDED Requirements

### Requirement: An unreadable record is never read as an absent one

A command that finds the backup manifest, the removal marker, the removal journal, the rollback record or the restore record of this machine unreadable SHALL NOT act as if there were none. The migration SHALL take its backup again. The rollback and the removal SHALL refuse with the name of the file and the next step, or go on from what the other records say. Hooks SHALL keep working.

#### Scenario: The backup manifest is cut

- **WHEN** a migration is resumed and its backup manifest cannot be read
- **THEN** it takes the backup again before it goes on, and a rollback works afterwards

#### Scenario: The removal journal is cut

- **WHEN** a removal, a rollback or the automatic removal finds a removal journal it cannot read
- **THEN** it moves nothing, keeps the journal and names it, and the automatic removal records the refusal

#### Scenario: The rollback record is cut after the switch was cleared

- **WHEN** the rollback is run again
- **THEN** it finishes without restoring the tree a second time

#### Scenario: The restore record is cut

- **WHEN** a rollback stopped during its restore is run again and its restore record cannot be read
- **THEN** it finishes, and its report names the copy of the tree the stopped run made

### Requirement: A copy lands whole or not at all

A skill, a token map, a state file or a restored file SHALL be published under its name only once all of it is written. A line appended after a cut one SHALL stand on a line of its own. Copying, hashing and comparing a file SHALL take memory that does not grow with the file.

#### Scenario: The disk refuses the write part way

- **WHEN** a copy stops in the middle and the command is run again
- **THEN** no part of the copy is taken for the user's file, and the second run places it

#### Scenario: The snapshot archive is damaged

- **WHEN** a rollback cannot extract the snapshot archive and a copy of it extracts
- **THEN** it restores from the copy and keeps the damaged archive beside it

### Requirement: A restore stays in the vault and keeps secrets private

A state rollback and a store rollback SHALL refuse a place reached through a link, and a manifest path that leaves its root. The store rollback SHALL do so before it touches the tree. Restored secrets and signing keys SHALL be readable by their owner alone. A command that copies secrets or keys, a removal that moves the tree to another drive or puts it back included, SHALL restrict their folder to its owner before the first of them is written there.

#### Scenario: The secrets folder is a link

- **WHEN** a store rollback would restore a secret through a link
- **THEN** it refuses, names the place, and neither the tree nor the target of the link changes

#### Scenario: A removal puts the tree back from another drive

- **WHEN** a removal returns the tree to the vault and the archive is on another drive
- **THEN** the secrets folder is restricted before a secret is copied into it, and no copy of one is made outside it

### Requirement: Vaults of one store keep their own records

The removal marker, the import watermark and the import throttle SHALL be kept per vault. The single files of 2.6.4 and earlier SHALL still count: the marker for the vault it names, the others for a vault that has none of its own.

#### Scenario: Two vaults lose their legacy trees

- **WHEN** the legacy trees of two vaults of one store are removed on one machine
- **THEN** each vault still finds its own archive

### Requirement: An unknown store format is refused before any write

A release that finds a store format it does not know SHALL refuse to open the store and SHALL ask for an update. A store with no format field or a known one SHALL open as before.

#### Scenario: Another machine moved the store to a newer format

- **WHEN** an older release opens that store
- **THEN** it writes nothing to it, and hooks finish without an error
