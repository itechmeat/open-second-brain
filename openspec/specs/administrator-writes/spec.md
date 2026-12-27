# administrator-writes Specification

## Purpose

To whom the entries belong that the administrator of a machine writes into the brain of its owner.

## Requirements

### Requirement: What the administrator writes into a brain is the owner's

A file or folder the store creates while the system's administrator runs a command on another user's brain SHALL belong to the owner of the store. The folders above the marker of a freeze SHALL stay the administrator's, so that only the administrator lifts a freeze the administrator set, and so SHALL the copy that is kept of a damaged clock, readable by the administrator alone.

#### Scenario: A freeze and its end

- **GIVEN** the administrator freezes the owner's brain and lifts the freeze
- **WHEN** the owner writes a note
- **THEN** it is written

#### Scenario: A new brain

- **GIVEN** a brain without any log yet
- **WHEN** the administrator freezes it
- **THEN** the folder and files of the log and the clock belong to the owner

#### Scenario: A brain an earlier version left locked

- **GIVEN** the clock belongs to the administrator since an earlier freeze
- **WHEN** the administrator freezes and unfreezes the brain once more
- **THEN** the owner can write

### Requirement: Nothing else changes its owner

Nothing that existed before, and nothing whose real place is outside the owner's folder, SHALL change its owner when the administrator writes, and no link SHALL be followed to a file or folder that is given.

#### Scenario: A folder swapped for a link

- **WHEN** the new folder is replaced by a link before it is given
- **THEN** the folder the link leads to keeps its owner

#### Scenario: A link on the way

- **WHEN** a folder between the owner's folder and the new file is a link that leads out of it
- **THEN** nothing outside the owner's folder changes its owner, and a file written where the link leads stays the administrator's

#### Scenario: A link to a file of the administrator

- **WHEN** the owner puts a link at the name of a file the store copies, or of the folder it lies in, to one only the administrator may read
- **THEN** the owner is given none of what it holds

#### Scenario: A link inside a partition

- **WHEN** a folder below the folder of a partition is a link
- **THEN** the write is refused as before, for the administrator as for the owner

### Requirement: A refusal during a freeze names the freeze

A write refused by a freeze SHALL name the freeze and its way out, also when the record of the refusal cannot be written.

#### Scenario: The log cannot be written

- **GIVEN** a frozen brain whose log the caller may not write
- **WHEN** the caller writes a note
- **THEN** the refusal names the freeze and `o2b brain unfreeze`
