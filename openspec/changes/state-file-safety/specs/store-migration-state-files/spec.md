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

#### Scenario: The rollback journal is there and cannot be read

- **WHEN** a stopped rollback is run again
- **THEN** it refuses, names the journal, and writes no record a second time

#### Scenario: The restore record is cut

- **WHEN** a rollback stopped during its restore is run again and its restore record cannot be read
- **THEN** it finishes, and its report names the copy of the tree the stopped run made

### Requirement: A copy lands whole or not at all

A skill, a token map, a state file or a restored file SHALL be published under its name only once all of it is written. A line appended after a cut one SHALL stand on a line of its own. Copying, hashing and comparing a file SHALL take memory that does not grow with the file.

#### Scenario: The disk refuses the write part way

- **WHEN** a copy stops in the middle and the command is run again
- **THEN** no part of the copy is taken for the user's file, and the second run places it

#### Scenario: A state file of an earlier release was cut

- **WHEN** a switched machine restores its backed-up state files for the first time and one of them holds only the beginning of its backup
- **THEN** the cut file is kept under `adopt-conflicts/`, the whole one takes its place, and any other file that differs stays as it is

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

#### Scenario: A backed-up file outside `Brain/` was changed since the switch

- **WHEN** a store rollback puts its backup back
- **THEN** the changed file is first copied, by its path in the vault, into the folder the report names

### Requirement: A state move and its rollback delete no file that has no whole copy

`o2b state migrate` and `o2b state rollback` SHALL delete a file only when the bytes the manifest binds are at the other end and the file still holds them when it is deleted. Every other file SHALL stay, be named, and make the command exit 1. A rollback whose two folders are one folder, or lie one inside the other, SHALL be refused before any file changes. Neither command SHALL copy or delete through a link that leads out of its folder, one put there after the plan included.

#### Scenario: Both ends of a rollback are one folder

- **WHEN** `--from` and `--to` name one folder, by the same path or through a link
- **THEN** the rollback refuses, and every file and the manifest stay

#### Scenario: A file is edited while others are copied

- **WHEN** a file of the vault changes after its copy was made and before the removal reaches it
- **THEN** the edited file stays in the vault and the command names it

#### Scenario: A copy is edited while the rollback waits for its answer

- **WHEN** a copy changes after the rollback was planned
- **THEN** the copy stays, the vault does not take it for the bound file, and the manifest is kept

#### Scenario: A folder above a state folder is a link

- **WHEN** the folder that holds a state folder is a link out of the vault
- **THEN** the migration refuses, names the place and says to replace the link

### Requirement: A state rollback that stopped can be finished

A file whose copy is gone and whose bound bytes are in the vault SHALL count as restored. When the vault holds other bytes and no copy is left, the refusal SHALL say that the file in the vault is kept and how to end the rollback.

#### Scenario: The rollback stopped part way

- **WHEN** a rollback put some files back, stopped, and is run again
- **THEN** it restores the rest, refuses nothing, and removes the manifest

### Requirement: A state move and its rollback agree on what state is

Both SHALL take a path for state only at or below a declared state place, a file a ledger keeps per device included, or at the search index the settings name. A file of any type in a state folder SHALL come back. A path of the manifest that is no state place SHALL be refused by name, and the other files SHALL come back.

#### Scenario: A state folder holds a Markdown file

- **WHEN** a vault with a `README.md` in its secrets folder is moved and rolled back
- **THEN** the file is back in the vault

#### Scenario: The machine has a device id

- **WHEN** the vault holds the maintenance ledger of a device and no file with the ledger's own name
- **THEN** the migration moves the file of that device

#### Scenario: A manifest names a place that is no state place

- **WHEN** a manifest names a file under `.git/`
- **THEN** the rollback creates no such file, names it, and restores the others

### Requirement: Vaults of one store keep their own records

The removal marker, the import watermark and the import throttle SHALL be kept per vault. The single files of 2.6.4 and earlier SHALL still count: the marker for the vault it names, the others for a vault that has none of its own.

#### Scenario: Two vaults lose their legacy trees

- **WHEN** the legacy trees of two vaults of one store are removed on one machine
- **THEN** each vault still finds its own archive

### Requirement: A running process follows this machine's state

Where this machine's state lives, and that the machine is switched, SHALL be remembered by a process only while the switch marker, the machine configuration, the identity file of the store and the vault are as they were when it was found. An identity file that is gone or cannot be read names no other store, so what was known SHALL stay. A process started before a store was created or replaced by another one, the machine was switched or a migration was rolled back SHALL follow the change at its next write, and SHALL honour a freeze set after it.

#### Scenario: A server was running before the store existed

- **WHEN** another process creates the store and freezes the vault
- **THEN** the server refuses the next write and names the freeze

#### Scenario: Another store takes the place of the one a server reads

- **WHEN** a store with another id is put at the same root and frozen
- **THEN** the server uses the state folder of the new store, refuses the next write, and the freeze of the former store no longer counts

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

A release that finds a store format it does not know SHALL refuse to open the store and SHALL ask for an update. A number below the first format, or between two, is unknown too. A store with no format field or a known one SHALL open as before.

#### Scenario: Another machine moved the store to a newer format

- **WHEN** an older release opens that store
- **THEN** it writes nothing to it, and hooks finish without an error
