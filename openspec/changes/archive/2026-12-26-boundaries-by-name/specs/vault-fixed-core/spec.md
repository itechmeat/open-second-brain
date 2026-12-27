# Spec Delta: vault-fixed-core

## Purpose

The folders of a vault that are no notes and never become any: version control and keys. No setting brings them into the index, and no note tool writes into them.

## ADDED Requirements

### Requirement: The core is never indexed or listed

A folder named `.git`, `.hg`, `.svn`, `.jj`, `.ssh`, `.aws`, `.azure`, `.gnupg`, `.kube`, `.docker` or `.password-store`, and the store's own folder, SHALL be excluded at every depth. No setting SHALL bring it back: not `vault.ignore_paths`, not `vault.include_paths`. No list of the vault's pages SHALL name a page in it. The case of letters, a letter that shares its capital with an ASCII letter included, and dots or spaces at the end of a name, SHALL make no difference.

#### Scenario: Default settings

- **WHEN** a vault holds `deep/.ssh/notes.md` and is indexed
- **THEN** search does not find its text

#### Scenario: An empty list of the user

- **WHEN** `vault.ignore_paths` is an empty list and the vault holds `.git/notes.md` and `node_modules/notes.md`
- **THEN** the first is not indexed and the second is, as the user asked

#### Scenario: Lists of pages

- **WHEN** the vault holds `.ssh/notes.md` and an agent asks for pages by a word of its title, or `o2b index` runs
- **THEN** neither names the page

#### Scenario: An index from before

- **WHEN** an index holds a page of the core and is brought up to date
- **THEN** the page leaves it

### Requirement: A link is judged by where it leads

A link inside the vault whose real place lies in the core, or in a folder that is held back from the index, SHALL NOT be followed. A link to any other place inside the vault SHALL be followed as before.

#### Scenario: Another name for the key folder

- **WHEN** `keys` is a link to `.ssh` in the same vault
- **THEN** its notes are not indexed

#### Scenario: A link into notes that wait for approval

- **WHEN** a link in the vault leads into `Brain/pending`
- **THEN** its notes are not indexed

#### Scenario: An ordinary link

- **WHEN** `Current` is a link to `Projects/2027`
- **THEN** its notes are found as before

### Requirement: Note tools do not write into the core

A note tool SHALL refuse a target in the core, given by name or through a link, and SHALL name the rule. So SHALL every command that changes a note it is given: an accepted bridge, a change of the state or the dates of a record, and a write session, below its own folders in `Brain/` too. A revert of recorded writes SHALL refuse such a target and SHALL neither restore nor delete a file there.

#### Scenario: A note beside keys

- **WHEN** a note is created at `.ssh/new.md`
- **THEN** it is refused and no file is written

#### Scenario: A revert after a folder became a link

- **WHEN** a note was written at `k2/x.md`, and `k2` is now a link to `.ssh`, which holds the note with the same bytes
- **THEN** the revert reports the target as refused and the file stays

#### Scenario: Another spelling

- **WHEN** a note is created at `.SSH/new.md`
- **THEN** it is refused on every system

#### Scenario: A note through a link

- **WHEN** `keys` is a link to `.ssh` and a note is created at `keys/new.md`
- **THEN** it is refused and no file is written

### Requirement: An import writes no page into the core

An import of a graph or of an OKF bundle SHALL write no page in the core, whatever its file names, and SHALL go on with the other pages. A trusted import of an OKF bundle SHALL also write no page into `Brain/` outside `Brain/sources/` and `Brain/reports/`, given by name or through a link; one that is not trusted SHALL write no page into `Brain/` at all.

#### Scenario: An import that names a key folder

- **WHEN** an imported file holds a page for `.ssh/a.md` and one for `Notes/b.md`
- **THEN** the first is reported and not written, and the second is written

#### Scenario: A trusted import below a link to Brain

- **WHEN** `Shortcut` is a link to `Brain/` and a trusted bundle holds a page for `Shortcut/standing-rules.md`
- **THEN** it is reported and the file in `Brain/` stays as it is

### Requirement: An ingest and an idea stay out of the core

The plan of an ingest SHALL refuse a source folder in the core. An idea of the inbox SHALL stay in the inbox where the folder of the idea notes leads into the core or into `Brain/`.

#### Scenario: A plan over a key folder

- **WHEN** an ingest is planned for `.ssh`, or for a link that leads there
- **THEN** it is refused and no file name is listed

### Requirement: No writer of the brain reaches the core

No command, tool, pass or import that writes a note or a page or a record of `Brain/` SHALL create, change, move or remove a file in the core, given by name or reached through a link. A pass over many pages SHALL leave such a page as it is and go on with the others; a writer of one page SHALL refuse and name the place. A path that cannot be resolved on disk SHALL be refused or passed over in the same way and SHALL NOT end a pass.

#### Scenario: A sweep over linked shards

- **WHEN** a shard of the claims in `Brain/truth` is a link into `.ssh` and `o2b brain truth sweep` runs
- **THEN** that shard stays as it is and is named, the others are swept, and the derived state is written

#### Scenario: A pass over linked pages

- **WHEN** `Brain/keys` is a link to `.ssh`, and `o2b brain lint --consolidate --apply` finds a page to change there and one in `Brain/notes`
- **THEN** the first stays as it is and the second is changed

### Requirement: A removal by source stays out of the core

A removal by source SHALL keep an original in the core and name it with the reason, and SHALL still remove what the brain derived from it. It SHALL take a page that several links reach once, SHALL name a page that is itself a link instead of removing it, and SHALL keep a rule whose signal it could not remove, named with the reason; the removal of a note with the pages derived from it SHALL do the same.

#### Scenario: A removal by source that names a key folder

- **WHEN** the brain holds a page derived from `.ssh/a.md` and a removal by that source is confirmed with the originals included
- **THEN** the derived page is removed, `.ssh/a.md` stays, and the answer names it with the reason

#### Scenario: A signal that could not be removed

- **WHEN** a removal by source is confirmed, a rule rests on one signal of that source, and the signal cannot be removed
- **THEN** both stay, and the answer names each with its reason

### Requirement: The machine's own folders and records stay out of the core

The folder of the human view SHALL be refused in the core of the vault. The records a machine keeps for its own running SHALL NOT be written behind a link that leads there; those whose place `machineStatePath` finds SHALL NOT be read there either. The doctor SHALL name a link in `Brain/` that leads into the core as a warning. What an export writes is not covered: there the user names the destination of a file that is no note of the vault.

#### Scenario: A folder of Brain that is a link

- **WHEN** `Brain/dead-ends` is a link to `.ssh` on a machine with page files and a dead end is recorded
- **THEN** the command is refused with the place named, and no file is made in `.ssh`
