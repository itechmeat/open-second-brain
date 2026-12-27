# note-write-lock Specification Delta

## Purpose

How several writers of one note on one machine take turns, so that no applied write is lost and a busy note is refused with nothing written.

## ADDED Requirements

### Requirement: An applied write of a note stays

A write that reads a vault note outside `Brain/`, changes it and writes it back SHALL make its last comparison with the text it read and the replacement of the note under one lock of that note, shared by the processes that use one state folder. A write that is reported as applied MUST NOT be replaced by another such write that did not read it. A deletion takes no lock and is not such a write.

#### Scenario: Two processes append to one note

- **WHEN** two processes append to one note at the same time and repeat each append that is refused
- **THEN** the note holds every append that was reported as applied

#### Scenario: A write between the comparison and the replacement

- **WHEN** one process has compared a note and not yet replaced it, and another process appends to that note
- **THEN** the append waits, and is refused with nothing written when the first writer does not finish in time

#### Scenario: A note moves while another process appends to it

- **WHEN** a note is moved while another process appends to it
- **THEN** the text that was reported as applied is in the moved note, or the append is refused

#### Scenario: Links are rewritten in a note that changed meanwhile

- **WHEN** a move rewrites the links of a note that another process changed after the move read it
- **THEN** the note holds the change and the new links

#### Scenario: A note changes after a revert was planned

- **WHEN** a note changes between the plan of a revert and its write
- **THEN** the revert leaves the note as it is and names the drift

#### Scenario: A note appears while an import or a capture makes it

- **WHEN** another writer makes a note, or moves one there, at any moment before a graph import or a captured idea takes its name
- **THEN** the text of the other writer stays; the import leaves the note as it is and names it, and the idea is added to it

#### Scenario: A note appears while a revert restores it

- **WHEN** another writer makes a note again right before a revert restores the deleted one
- **THEN** the text of the other writer stays, and the revert names the drift

#### Scenario: A folder move cannot take a note

- **WHEN** a folder move fails on a note before it made the new name, and another writer made a note of that name
- **THEN** the note of the other writer stays, and the move names the note it left

#### Scenario: A move that stopped halfway is repeated

- **WHEN** a note stands under its old and its new name and the move is repeated
- **THEN** the old name goes and no other file is left; when another process changed the note under the new name meanwhile, the move is refused with `destination_occupied` and both files stay

#### Scenario: The old name of a moved note cannot be dropped

- **WHEN** a move made the new name and the old one cannot be dropped
- **THEN** the new name is taken back, or the error names it and says why it stays

### Requirement: A busy note is refused with nothing written

A write whose note stays held by another writer SHALL end within the wait limit of the locks of the machine, and MUST NOT change the note. The note tools SHALL answer with the code `note_busy`, the path of the note and the number of operations that are written. The refusal MUST NOT name the process that holds the note.

#### Scenario: A note tool meets a held note

- **WHEN** another process holds the note longer than a write waits
- **THEN** `brain_append_note` and `brain_update_note` answer `note_busy` with `operations_written: 0`, and the note is unchanged

#### Scenario: A batch with a held note

- **WHEN** one of the notes of a batch is held before the batch writes its first
- **THEN** the batch is refused with `note_busy` and none of its notes is changed

#### Scenario: A batch stops after its first note

- **WHEN** a note changes, turns busy or takes the name of a new one after the batch wrote an earlier operation
- **THEN** the answer carries the index of the refused operation and says to repeat only the operations from it on

#### Scenario: A move meets a held note

- **WHEN** another process holds the note a move names, or one of the folder it names
- **THEN** `brain_note_lifecycle` answers `note_busy` for the note, a folder move names the note and moves the others, and the command exits 1

#### Scenario: A run over many notes

- **WHEN** a repair, an import or a rewrite of links meets a held note
- **THEN** it leaves that note as it is, names it and goes on with the others

### Requirement: The lock belongs to the note and to this machine

The lock SHALL lie in the state folder of the machine and never in the vault. All names of one note SHALL lead to one lock: through a link, and in another letter case or composition of accents.

#### Scenario: Two names of one note

- **WHEN** one process names a note through a linked folder and another by its own path in another letter case
- **THEN** both take the same lock

#### Scenario: A state folder that takes no lock

- **WHEN** no lock can be made in the state folder of the machine
- **THEN** the write is refused by an error that says so, and the note is unchanged

#### Scenario: The vault while a note is written

- **WHEN** a note is being written
- **THEN** no file of the lock is in the vault

### Requirement: No writer blocks a note for good

A write inside a write of the same note SHALL run without waiting for itself. The lock of a holder that died SHALL be taken over once it is a minute old. A batch SHALL hold the lock of one note at a time.

#### Scenario: A write that calls a write

- **WHEN** a writer that holds a note writes the same note through another operation of the same process
- **THEN** the inner write runs, and the lock is given back once the outer one ends

#### Scenario: A writer is killed

- **WHEN** a process is killed while it holds a note
- **THEN** writes of that note are refused with nothing written until the lock is a minute old by the clock of the machine, and then succeed
