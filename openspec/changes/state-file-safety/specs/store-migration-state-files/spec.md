# Spec Delta

## ADDED Requirements

### Requirement: An unreadable record is never read as an absent one

A command that finds the backup manifest, the removal marker, the removal journal, the rollback record or the restore record of this machine unreadable SHALL NOT act as if there were none. The migration SHALL take its backup again. The rollback and the removal SHALL refuse with the name of the file and the next step, or go on from what the other records say. Hooks SHALL keep working.

#### Scenario: The backup manifest is cut

- **WHEN** a migration is resumed and its backup manifest cannot be read
- **THEN** it takes the backup again before it goes on, and a rollback works afterwards

#### Scenario: The backup is not the whole one of this vault

- **WHEN** a stopped migration is run again and its manifest holds no file list, names another vault, or lists a copy that is gone or changed
- **THEN** it takes the backup again before it switches, and a rollback works afterwards

#### Scenario: The removal journal is cut

- **WHEN** a removal, a rollback or the automatic removal finds a removal journal it cannot read
- **THEN** it moves nothing, keeps the journal and names it, and the automatic removal records the refusal

#### Scenario: The rollback record is cut after the switch was cleared

- **WHEN** the rollback is run again
- **THEN** it finishes without restoring the tree a second time

#### Scenario: The rollback journal is there and cannot be read

- **WHEN** a stopped rollback is run again
- **THEN** it refuses, names the journal, and writes no record a second time

#### Scenario: The restore record is cut

- **WHEN** a rollback stopped during its restore is run again and its restore record cannot be read
- **THEN** it finishes, and its report names the copy of the tree the stopped run made

#### Scenario: The removal journal names another folder

- **WHEN** a removal journal names an archive that is not the one a removal begun at its time makes
- **THEN** the journal counts as unreadable, and nothing in that folder is moved or deleted

### Requirement: A resumed removal accounts for what it moved

A removal run again SHALL refuse while a legacy root it began to move is neither in the vault nor in its archive, unless another machine recorded the removal of the tree. The refusal SHALL name the archive and a way on that deletes nothing. A removal SHALL delete a half copy only under a name that belongs to that removal, and SHALL never write a secret through a link that stands under such a name.

#### Scenario: The archive is gone

- **WHEN** the archive folder of a stopped removal was deleted, moved or replaced by an empty one, and the removal is run again
- **THEN** it records no removal and moves nothing, and it finishes once the archive is back

#### Scenario: A file of the owner looks like a half copy

- **WHEN** the vault holds a file named like the half copy of another removal
- **THEN** the removal leaves it as it is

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

#### Scenario: `Brain/` became a link after the tree was restored

- **WHEN** a stopped rollback is run again, or writes a record back, and `Brain/` or the folder of a page is a link that leads out of `Brain/`
- **THEN** nothing is written or removed through the link, and the refusal names the place

#### Scenario: A removal puts the tree back from another drive

- **WHEN** a removal returns the tree to the vault and the archive is on another drive
- **THEN** the secrets folder is restricted before a secret is copied into it, and no copy of one is made outside it

#### Scenario: A backed-up file outside `Brain/` was changed since the switch

- **WHEN** a store rollback puts its backup back
- **THEN** the changed file is first copied, by its path in the vault, into the folder the report names

#### Scenario: A file of `Brain/` that no import carries was changed since the switch

- **WHEN** an older machine edited or made an accepted skill, `_brain.yaml`, a sync conflict copy or a link, and the store rollback restores the tree
- **THEN** that file is first copied, by its path in the vault, into the folder the report names
- **AND** nothing is copied when no such file was changed

### Requirement: A revoked token stays revoked

The migration SHALL note its copy of the MCP token map before it makes it, and a migration run again SHALL replace a copy of its own that nobody changed with the vault's current map. A rollback SHALL give the vault the token map of the machine before it clears the switch. When both maps changed since the copy, the report SHALL name the one set aside.

#### Scenario: The migration stopped around the copy

- **WHEN** a migration stopped before or after it copied the token map, was run again, a token was revoked, and the machine is rolled back
- **THEN** the revoked token authenticates nobody and every other token still works

#### Scenario: The rollback stops once the switch is cleared

- **WHEN** a token was revoked after the switch and the rollback stops right after it cleared the switch
- **THEN** the revoked token authenticates nobody, before and after the rollback is run again

#### Scenario: The same map was on the machine before the migration

- **WHEN** the machine is rolled back
- **THEN** the vault gets the machine's current map, and the machine keeps its own file

### Requirement: Vaults of one store keep their own records

The removal marker, the import watermark and the import throttle SHALL be kept per vault. The single files of 2.6.4 and earlier SHALL still count: the marker for the vault it names, the others for a vault that has none of its own.

#### Scenario: Two vaults lose their legacy trees

- **WHEN** the legacy trees of two vaults of one store are removed on one machine
- **THEN** each vault still finds its own archive

### Requirement: A running process follows this machine's state

Where this machine's state lives, and that the machine is switched, SHALL be remembered by a process only while the switch marker, the machine configuration and the vault are as they were when it was found. A process started before a store was created, the machine was switched or a migration was rolled back SHALL follow the change at its next write, and SHALL honour a freeze set after it.

#### Scenario: A server was running before the store existed

- **WHEN** another process creates the store and freezes the vault
- **THEN** the server refuses the next write and names the freeze

#### Scenario: A server was running before a rollback

- **WHEN** another process rolls the machine back to the legacy tree
- **THEN** the server writes the vault again, not the store

### Requirement: A rollback loses no record written beside it

A rollback SHALL write back into the legacy tree, once, each record another process adds to the store before the machine's switch is cleared, and SHALL name in its report each record of this machine added after its last read of the store.

#### Scenario: A note is written while the rollback runs

- **WHEN** another process records a note after the rollback read the store and before the switch is cleared
- **THEN** the note stands once in the legacy log, and nothing written back before it is written again

#### Scenario: The rollback stops while it writes such records back

- **WHEN** the rollback is stopped after the switch was cleared and is run again
- **THEN** it writes back the records still missing, each once, and does not say that the machine stays switched

### Requirement: An unknown store format is refused before any write

A release that finds a store format it does not know SHALL refuse to open the store and SHALL ask for an update. A store with no format field or a known one SHALL open as before.

#### Scenario: Another machine moved the store to a newer format

- **WHEN** an older release opens that store
- **THEN** it writes nothing to it, and hooks finish without an error
