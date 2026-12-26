# remote-note-access Specification

## Purpose

What a caller on another machine may delete or overwrite of a page it cannot see whole, and which file of a linked path decides.

## Requirements

### Requirement: A part that is not shown is not deleted

Below local reach a deletion of a note that holds a private part SHALL be refused, in its plan and in its write, and a derived page that holds one SHALL not be deleted with a note. A removal by source SHALL be refused when an original or a derived page to remove holds one. A hidden note and a missing one SHALL get the same answer.

#### Scenario: A note with a private part

- **WHEN** a caller on another machine deletes such a note, with or without confirmation
- **THEN** it is refused with the code of a change of such a note, and the file is unchanged

#### Scenario: A hidden and a missing note

- **WHEN** the caller deletes a private note and one that does not exist
- **THEN** both answers are the same but for the path that was asked

#### Scenario: On the owner's machine

- **WHEN** the owner deletes the note
- **THEN** it is deleted as before

### Requirement: A page is judged by the file it leads to

Below local reach, and for text sent to a model on another machine, a page SHALL be withheld when its own path or the file it leads to is a compiled digest, a list over the vault, a page of the log or a record of the store.

#### Scenario: A link to the folder of the brain

- **GIVEN** a link `notes/own` inside the vault that leads to `Brain`
- **WHEN** a caller on another machine reads `notes/own/active.md`
- **THEN** it gets the answer for a page that is not there

#### Scenario: Brain is a link itself

- **GIVEN** `Brain` is a link to the folder `data` of the vault
- **WHEN** the caller reads `data/active.md`
- **THEN** it gets the answer for a page that is not there

#### Scenario: A leftover file of a private entry

- **GIVEN** a private entry of the store whose old file still lies under `Brain`
- **WHEN** the caller reads that file through the link
- **THEN** it gets the same answer

#### Scenario: A link to an ordinary note

- **WHEN** the caller reads an open note through a link inside the vault
- **THEN** it is served as before
