# Spec Delta

## ADDED Requirements

### Requirement: An import puts no file over a later text of the store

An import or a migration SHALL NOT let a file replace a page, a rule or the pinned context whose text was written in the store after the file, nor one that never came from a file.

#### Scenario: A file that was never imported

- **WHEN** a page was written in the store and a machine imports another text from a file at its path
- **THEN** the page keeps the text of the store, whatever the time of the file and whoever wrote it

#### Scenario: A file edited after the text of the store

- **WHEN** the store took the page from its file before, and the file was edited after the page was rewritten in the store, by a writer of the same standing
- **THEN** the page has the text of the file

#### Scenario: A later file without a mark beside the text of a person

- **WHEN** a person rewrote the page in the store, and its file was edited later without a mark that a person wrote it
- **THEN** the page keeps the text of the person, and the result names the file
- **AND** the page is private when the file says it is

#### Scenario: A machine beside one whose clock is ahead

- **WHEN** a record of a machine whose clock is hours ahead has arrived, a page from a file is then rewritten here, and its file is edited an hour later
- **THEN** the page has the text of the file

#### Scenario: A machine whose clock is behind

- **WHEN** a machine whose clock is a day behind rewrites a page, and a file older than the text it replaced is imported
- **THEN** the page keeps the text of the store

#### Scenario: A second old file

- **WHEN** a file was kept as an earlier version of a page that was born in the store, and another file at its path is imported
- **THEN** the page keeps the text of the store

#### Scenario: A page written while the import runs

- **WHEN** a page is written in the store after the import began and before its file is taken in
- **THEN** the page keeps the text of the store

#### Scenario: A page that is not in the store

- **WHEN** the store holds nothing of a page
- **THEN** the page has the text of the file

### Requirement: A rule keeps the later words and the later state

A file SHALL NOT add a field to a rule of which the store holds later words. Where the store holds the later state alone, the rule SHALL have the words of the file and the state of the store.

#### Scenario: An old file with a date of expiry

- **WHEN** the store holds later words of a rule and no date of expiry, and an old file of the rule has a date that has passed
- **THEN** the rule stays in force

#### Scenario: A rule retired in the store

- **WHEN** a rule from a file was retired in the store and an older copy of the file is imported on another machine
- **THEN** the rule stays retired, and the result names the file

### Requirement: An import waits for a text that has not arrived

While the store holds a line of a page, a rule or the pinned context whose text has not arrived, an import SHALL leave the files of that kind out of the store and SHALL name them, the lines they wait for and the command that gives such a line up. The next import SHALL decide. A page of which the store holds nothing SHALL be imported below every text of the store instead.

#### Scenario: Sync brings the line before the text

- **WHEN** the store holds a page, the line of a later text of it is here without its text, and an old file at its path is imported
- **THEN** the file is named as waiting and is not in the store
- **AND** once the text is here the page has that text

#### Scenario: A new page while another text is missing

- **WHEN** the store holds nothing of a page and a line whose text has not arrived
- **THEN** the page has the text of its file at once

#### Scenario: A new page whose own text is the missing one

- **WHEN** such a page came in from its file and the missing text turns out to be of the same page
- **THEN** the page has that text, and the next import names the file

#### Scenario: The last line of a shard is still being written

- **WHEN** the shard of another machine changed within the last hour and its last line has no end
- **THEN** the files of all three kinds wait as beside a missing text

#### Scenario: A shard that cannot be read

- **WHEN** a shard of the store cannot be read while a file of a known page is imported
- **THEN** the file is named as waiting, and the first import after the shard can be read decides

#### Scenario: Old files are removed beside such a line

- **WHEN** a file waits for a text of the store and its machine removes the old files from the vault
- **THEN** the files stay in the vault or go back into it, unless the removal was forced, whose result names the file
- **AND** the reason of the refusal names no file and no number of files

#### Scenario: A rollback beside a file that waits

- **WHEN** a file waits because the last line of a shard has no end, and its machine is rolled back
- **THEN** the rollback copies the file aside and names the folder
- **AND** beside a line whose text is missing, or a shard that cannot be read, the rollback is refused and nothing is restored

#### Scenario: A machine migrates beside such a line

- **WHEN** a machine that still works from files migrates while one of its files has to wait
- **THEN** the machine keeps working from its files, and the result is a wait that names the file, not a failure
- **AND** a migration that runs by itself tries again at the next start, and switches the machine once the text is here

### Requirement: An import makes no private page open

A file of a page the store holds as private SHALL be imported as private, also as an earlier version.

#### Scenario: An old open file of a private page

- **WHEN** a page is private in the store and its file has no mark
- **THEN** the shared part of the store holds nothing of the file

#### Scenario: A later open file of a private page

- **WHEN** the text of an open file becomes the current one of a page the store holds as private
- **THEN** the page stays private, and the result names the file under `kept_private`

#### Scenario: A private file beside an open page

- **WHEN** a page is open in the store and an import sets a private file at its path aside
- **THEN** the page keeps its text and is private, and the result names the file

#### Scenario: A stop while the page moves

- **WHEN** an import is stopped after the first of the two writes that move an open page into the private part
- **THEN** the page is there with its text and is private on this machine, and the shared part holds what it held before
- **AND** the next import removes the open text from the shared part

### Requirement: A removal by a person keeps its force

An import SHALL NOT bring back a page that a person removed in the store, unless the removal was certainly made on a machine that still kept its pages in files. A page an agent removed SHALL come back only with a file written after the removal.

#### Scenario: A left file that records a decision of a person

- **WHEN** a person removed the page and a file at its path is imported
- **THEN** the page stays removed

#### Scenario: The removal arrives before the record of the switch

- **WHEN** a person removed the page on a machine whose switch to the store is not known here yet
- **THEN** the page stays removed

#### Scenario: A clock that is ahead

- **WHEN** an agent removed the page on a machine whose clock is ahead, and a write session then creates the page here where its old file lies
- **THEN** the page has the text of the session after the import

### Requirement: The older text is kept and named

The text of such a file SHALL be in the store once, as an earlier version, and the result SHALL name the file. A later import SHALL NOT take it in again.

#### Scenario: The report

- **WHEN** `o2b brain migrate-store` imports such a file
- **THEN** its report and `older_than_store` of its JSON name the path, and a second run imports nothing

#### Scenario: The same text

- **WHEN** a file says what the store holds of its page
- **THEN** no result names it

#### Scenario: A run that was stopped

- **WHEN** an import is stopped after it took such a file in, and is run again
- **THEN** the result of the second run names the file

#### Scenario: An import that ran by itself

- **WHEN** an import or the migration of a machine that ran by itself took such a file in
- **THEN** doctor names the file and the command that lists them all, until a run a person started has named it once

#### Scenario: A named file that changed

- **WHEN** a file named so is edited and taken in as the current text, or is removed from the vault, before a person started a run
- **THEN** neither doctor nor the next run names it as older
