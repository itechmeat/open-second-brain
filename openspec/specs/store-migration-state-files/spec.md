# store-migration-state-files Specification

## Purpose

State how the migration, its rollback and the removal of the legacy tree treat their state files: unreadable records, whole copies, secrets, and vaults that share one store.

## Requirements

### Requirement: An unreadable record is never read as an absent one

A command that finds the backup manifest, the removal marker, the removal journal, the rollback record or the restore record of this machine unreadable SHALL NOT act as if there were none. The migration SHALL take its backup again. The rollback and the removal SHALL refuse with the name of the file and the next step, or go on from what the other records say. Hooks SHALL keep working.

#### Scenario: The backup manifest is cut

- **WHEN** a migration is resumed and its backup manifest cannot be read
- **THEN** it takes the backup again before it goes on, and a rollback works afterwards

#### Scenario: The backup is not the whole one of this vault

- **WHEN** a stopped migration is run again and its manifest holds no file list, names another vault, or lists a copy that is gone or changed, or the copy of its snapshot is gone or changed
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

#### Scenario: A state file of an earlier release was cut

- **WHEN** a switched machine restores its backed-up state files for the first time and one of them holds only the beginning of its backup
- **THEN** the cut file is kept under `adopt-conflicts/`, the whole one takes its place, and any other file that differs stays as it is

#### Scenario: The snapshot archive is damaged

- **WHEN** a rollback cannot extract the snapshot archive, or its hash is not the one the backup manifest holds, and a copy of it is whole
- **THEN** it restores from the copy and keeps the damaged archive beside it

### Requirement: A restore stays in the vault and keeps secrets private

A state rollback and a store rollback SHALL refuse a place reached through a link, and a manifest path that leaves its root. The store rollback SHALL do so before it touches the tree. Restored secrets and signing keys SHALL be readable by their owner alone. A command that copies secrets or keys, a removal that moves the tree to another drive or puts it back included, SHALL restrict their folder to its owner before the first of them is written there.

#### Scenario: The secrets folder is a link

- **WHEN** a store rollback would restore a secret through a link
- **THEN** it refuses, names the place, and neither the tree nor the target of the link changes

#### Scenario: `Brain/` became a link after the tree was restored

- **WHEN** a stopped rollback is run again, or writes a record back, and `Brain/` or the folder of a page is a link that leads out of `Brain/`
- **THEN** nothing is written or removed through the link, and the refusal names the place

#### Scenario: A secrets folder cannot be restricted

- **WHEN** the owner protection of a folder reports that it failed
- **THEN** no secret is written into that folder, the command refuses with the folder and what to do, and the copy it read from stays

#### Scenario: The token map is placed beside the machine config

- **WHEN** a migration places the token map
- **THEN** it is written in a restricted folder of its own and restricted before it has its name, so a stop at any moment leaves no map other accounts can read

#### Scenario: A token is minted, rotated or revoked

- **WHEN** the token map is written anew, beside the machine config or in the vault
- **THEN** its new file is restricted while it is empty, every time, and only then gets its content and its name
- **AND** when that file cannot be restricted, a mint and a rotation refuse and leave the map as it was, while a revocation goes through with a warning, so that a withdrawn token never stays live

#### Scenario: A path is restricted again on Windows

- **WHEN** a folder or file that holds no other account's entry of its own is restricted again
- **THEN** it is never given the entries of its parent on the way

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

#### Scenario: Both maps changed before the migration was run again

- **WHEN** a migration stopped after it copied the token map, both maps changed, it was run again, a token was revoked, and the machine is rolled back
- **THEN** the token revoked after the switch authenticates nobody

#### Scenario: The rollback stops once the switch is cleared

- **WHEN** a token was revoked after the switch and the rollback stops right after it cleared the switch
- **THEN** the revoked token authenticates nobody, before and after the rollback is run again

#### Scenario: The same map was on the machine before the migration

- **WHEN** the machine is rolled back
- **THEN** the vault gets the machine's current map, and the machine keeps its own file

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

#### Scenario: A secret is made in the vault while the rollback copies the same one

- **WHEN** a secret appears in the vault after the rollback looked and before its copy gets its name
- **THEN** the secret in the vault stays, the rollback names it and exits 1, and the copy and the manifest stay

#### Scenario: A folder above a state folder is a link

- **WHEN** the folder that holds a state folder is a link out of the vault
- **THEN** the migration refuses, names the place and says to replace the link

### Requirement: A state rollback that stopped can be finished

A file whose copy is gone and whose bound bytes are in the vault SHALL count as restored. When the vault holds other bytes and no copy is left, the refusal SHALL say that the file in the vault is kept and how to end the rollback.

#### Scenario: The rollback stopped part way

- **WHEN** a rollback put some files back, stopped, and is run again
- **THEN** it restores the rest, refuses nothing, and removes the manifest

#### Scenario: A copy cannot be deleted

- **WHEN** a file is back in the vault and the deletion of its copy is refused
- **THEN** the rollback counts the file as restored, names the copy as `copy_not_removed`, keeps the manifest and exits 1

### Requirement: A state move and its rollback agree on what state is

Both SHALL take a path for state only at or below a declared state place, a file a ledger keeps per device included, or at the search index the settings name. A file of any type in a state folder SHALL come back. A path of the manifest that is no state place SHALL be refused by name, and the other files SHALL come back; but a manifest that names a Markdown file outside `Brain/` that is at no state place SHALL be refused whole, before any file changes.

#### Scenario: A state folder holds a Markdown file

- **WHEN** a vault with a `README.md` in its secrets folder is moved and rolled back
- **THEN** the file is back in the vault

#### Scenario: The machine has a device id

- **WHEN** the vault holds the maintenance ledger of a device and no file with the ledger's own name
- **THEN** the migration moves the file of that device

#### Scenario: A manifest names a place that is no state place

- **WHEN** a manifest names a file under `.git/`
- **THEN** the rollback creates no such file, names it, and restores the others

#### Scenario: A manifest names a note

- **WHEN** a manifest names a Markdown file outside `Brain/` that is at no state place
- **THEN** the rollback refuses the manifest and restores nothing

### Requirement: Vaults of one store keep their own records

The removal marker, the import watermark and the import throttle SHALL be kept per vault. The single files of 2.6.4 and earlier SHALL still count: the marker for the vault it names, the others for a vault that has none of its own.

#### Scenario: Two vaults lose their legacy trees

- **WHEN** the legacy trees of two vaults of one store are removed on one machine
- **THEN** each vault still finds its own archive

### Requirement: A running process follows this machine's state

A process SHALL remember where this machine's state lives, and that the machine is switched, only while the switch marker, the machine configuration, the store's identity file and the vault are as they were when it was found. Its next write SHALL follow a store created or replaced, a switch and a rollback, and SHALL honour a freeze set after them. An identity file that is gone or cannot be read names no other store, so what was known SHALL stay.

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

### Requirement: A marker from the synced vault changes no file outside it

A recovery of a stopped skill accept SHALL remove or rewrite a file outside the vault, or one behind a link that leaves it, only where this machine recorded the same accept, and SHALL restore only the bytes that accept kept. Otherwise it SHALL leave such a file and SHALL name the marker, the file and the command that removes the marker alone.

#### Scenario: A synced marker names a skill of another installation

- **WHEN** a marker this machine did not write names an existing skill page outside the vault, with or without its own skills folder
- **THEN** the page keeps its content, the recovery is refused with the way out, and accepting works again once the marker is removed

#### Scenario: The kept copy was changed

- **WHEN** the copy a rollback would restore outside the vault is not the one the accept kept
- **THEN** nothing is written outside the vault

#### Scenario: An accept of this machine stopped

- **WHEN** the machine that started the accept recovers it
- **THEN** its file outside the vault is removed or restored as before

### Requirement: A skill-accept marker speaks for the proposal it is named after

A marker whose file name is not that of the proposal it holds SHALL be treated as one that cannot be read.

#### Scenario: A sync left a copy of an old marker

- **WHEN** a copy of a resolved marker lies beside the markers under another name
- **THEN** the accepted proposal stays accepted
