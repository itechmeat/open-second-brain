# view-edit-authority Specification

## Purpose

State who may write a page of the human view whose edits are read back as the owner's, and how an edit is kept when a stopped brain cannot take it.

## Requirements

### Requirement: Only the owner's editor and the view writer reach an input page

A page of the human view whose edits are read back as the owner's SHALL be written by the view writer and by the owner in an editor only. Every other writer of Open Second Brain SHALL refuse such a page by name before its first write, or pass it over and name it in its report, whether or not the page exists.

#### Scenario: A note at the vault root that is a page of the view

- **WHEN** the view folder is the vault root and an agent creates, updates or appends to `rules.md`, `about-me.md`, `decisions.md` or a year page, alone or in a batch, in any letter case
- **THEN** the call is refused as a write into the human view folder, and the next render reads no edit

#### Scenario: A server started with a configuration of its own

- **WHEN** the caller of a note tool names a configuration whose view folder differs from the one of the environment's configuration
- **THEN** the pages of the folder the caller's configuration names are refused, also one that does not exist yet, and so is a folder move into it or of a folder that holds it

#### Scenario: An import that names a page

- **WHEN** a graph, a bank bundle, an Open Knowledge Format bundle, trusted or staged for review, or a knowledge pack holds an entry whose path is a page of the view, present or missing
- **THEN** the entry is reported as rejected, and the others are imported

#### Scenario: A bundle that holds the text of a page

- **WHEN** an Open Knowledge Format bundle holds a page whose body carries the view's id line
- **THEN** that entry is reported as rejected, and an export leaves the pages of the view out of the bundle and names them

#### Scenario: A link rewrite that meets a page

- **WHEN** a note or a folder is renamed, or links are normalised, and a page of the view holds a link that would change
- **THEN** the page keeps its links, and the report names it

#### Scenario: An approved note of the review queue

- **WHEN** a queued note names a page of the view, and the user applies it or previews the apply
- **THEN** the command refuses by name, nothing is published, and the note stays in the queue

#### Scenario: A revert or a pack uninstall that names a page

- **WHEN** `o2b brain writes revert --apply` would restore or remove a page of the view, or a pack uninstall would remove one
- **THEN** the page is neither brought back nor removed, the report names it, and the other files are carried out; a revert with nothing else to do is refused before a recovery point is taken

#### Scenario: An export to a page

- **WHEN** a command exports to a path that is a page of the view, to a folder of its pages, to a link that leads to one, or to a folder whose own subfolder is the view
- **THEN** it is refused before anything is written

#### Scenario: A user's own note beside the pages

- **WHEN** the view folder is the vault root and an agent or an import writes `topics/plan.md`, which is no page of the view
- **THEN** the write goes on

#### Scenario: A journal of an interrupted skill accept that names a page

- **WHEN** the journal of an interrupted skill accept names a file of the vault that is neither in `Brain/` nor a skill page, and the accept is rolled back
- **THEN** the rollback refuses by name, and the file is neither written nor removed

#### Scenario: A state manifest that names a page

- **WHEN** `o2b state rollback` reads a manifest that names a Markdown file outside `Brain/`, or a path that leaves the vault
- **THEN** it refuses by name before anything goes back

### Requirement: The guard follows the page, not its spelling

The refusal SHALL hold for every place of the view folder (the vault root, a folder in the vault, a folder that holds the vault), and for every spelling a file system may open the page under: letter case, Unicode form, ignored characters, trailing dots, and a link on the way. When the machine configuration cannot be read, the write SHALL be refused.

#### Scenario: Another spelling of a page

- **WHEN** the view folder is the vault root and an agent writes `RULES.md`, or `rules.md` with an ignored character in it, or a path that reaches the page through a link
- **THEN** the write is refused as one to `rules.md` is

### Requirement: A page is known by its own line

A writer that is not the view's SHALL not replace a file that carries the view's id line, wherever the file lies, and SHALL name the page in the refusal.

#### Scenario: A page of another machine's view

- **WHEN** this machine has no view folder, a synced folder holds a page of the view, and a command would overwrite it
- **THEN** the command is refused and the page keeps its bytes

### Requirement: The owner's edit is read as before

An edit the owner makes to a page in an editor SHALL be read and recorded with the owner's authority, as before.

#### Scenario: A reworded rule

- **WHEN** the owner rewords a rule on `rules.md` in an editor and the view renders
- **THEN** the rule carries the new wording with human authority

### Requirement: A stopped brain takes no edit and loses none

While the vault is frozen, or a store migration holds it, a render or an accepted large edit SHALL read no edit into the records, on a machine that keeps its pages as on a switched one. The refusal SHALL carry the message any content write gets and SHALL end the command with exit code 1. The page SHALL keep the edit, the newest of those saved while the render replaces it included, and the first render after the stop SHALL take it, except for the edits the next requirement names.

#### Scenario: An edit during a freeze

- **WHEN** the owner rewords a line of `about-me.md` on a frozen brain that keeps its pages and `o2b view render` runs
- **THEN** it ends with exit code 1 and the message of the freeze, nothing is stored, and the page still holds the new wording

#### Scenario: The freeze ends

- **WHEN** the freeze is lifted and the view renders
- **THEN** the wording is recorded with the owner's authority and stays on the page

### Requirement: A text a stopped brain cannot leave on the page is kept for recovery

During a stop an edit the render does not read line by line, an edit of a file of the vault board, and an edit saved while the render replaces the page that cannot go back under its name, or that a newer one took the place of, SHALL be kept for recovery only. Nothing of it SHALL be applied by itself, and `o2b view recover` SHALL list it.

#### Scenario: A large edit during a freeze

- **WHEN** the owner deletes most of the lines of `about-me.md` on a frozen brain and the view renders
- **THEN** no rule changes, the page is rendered back whole, and `o2b view recover` lists the edit

#### Scenario: A raced edit that cannot go back

- **WHEN** an edit is saved while a render on a frozen brain replaces the page, and a newer file takes the page's name before the edit goes back
- **THEN** the newer file stays, the command ends with the message of the freeze, and `o2b view recover` lists the edit

### Requirement: An edit kept by a stop can be put back

An edit saved while the render of a stopped brain replaced the page, and kept for recovery, SHALL be read as any edit once its owner puts it back on the page after the stop. An edit that cannot be stored, such as a private one on a machine without the private partition, is not listed. It SHALL stay on the page, or, when it was saved while the render replaced the page and cannot go back, in the file the refusal of the render names.

#### Scenario: Two edits during one render

- **WHEN** a second edit is saved while the first one goes back on the page of a frozen brain
- **THEN** the page holds the second, `o2b view recover` lists the first, and after the stop the owner puts the first back and it is recorded

#### Scenario: A raced edit that cannot be stored

- **WHEN** such an edit is private, the machine holds no private partition, and the page is held by another program
- **THEN** the message of the freeze also names the page and the file that holds the edit

### Requirement: A repeated edit of a board file is kept again

An edit of a file of the vault board that repeats the text of an earlier one SHALL be kept again and listed by `o2b view recover` for its full time, unless it is the newest kept version and no render stood since, or one did and the version is less than a day old. The same bytes seen twice around one render SHALL be stored once, and a conflict copy of bytes already kept SHALL not be kept again.

#### Scenario: The same text after the days of recovery

- **WHEN** `board.md` was edited to a text, that version is older than the days recover lists, and the owner edits the file to the same text again
- **THEN** the file is written again and recover lists the text

#### Scenario: The same bytes around one render

- **WHEN** a sync tool brings the edited bytes back right after the render that replaced them
- **THEN** they are stored once

### Requirement: A refused edit made again is offered again

A version kept for recovery only that the owner makes again on the page, after a newer kept version or past its days, SHALL be kept again with the reason it was refused for. `o2b view accept` SHALL offer such a large edit with its counts over the page as it is now. It SHALL never be read as an edit by itself, and a conflict copy of it SHALL not take the place of a newer kept edit.

#### Scenario: A large edit after a newer edit

- **WHEN** a large edit was refused, the owner then reworded a line, and the owner makes the same large edit again
- **THEN** the render refuses it, `o2b view accept` offers it, and no rule is retired until the owner applies it

#### Scenario: An old conflict copy

- **WHEN** a newer large edit is offered and a sync tool brings back a conflict copy of an older refused one
- **THEN** the newer edit is still the one offered
