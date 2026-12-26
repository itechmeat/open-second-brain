# index-unread-paths Specification

## Purpose

What a refresh or a rebuild of the search index does with files it could not read, and how the status tells them from deleted ones.

## Requirements

### Requirement: A refresh keeps the notes it could not look at

A refresh of the index SHALL NOT delete a document whose file, or a folder above it, could not be read, as long as the scope rules still admit it. A path that no longer exists SHALL count as gone, and its documents SHALL be deleted as before. A vault folder that cannot be listed SHALL count as unread, whatever the error.

#### Scenario: A folder loses its permission

- **WHEN** a folder with five indexed notes cannot be read and the index is refreshed
- **THEN** a search on the owner's machine still finds the five notes, and the run names the folder and the number five

#### Scenario: The disk of the vault goes away during a run

- **WHEN** the vault is a mounted disk, and it goes away after a refresh or a rebuild began, also while that run waits for another one to finish
- **THEN** the refresh deletes no note, and the rebuild stops and leaves the live index as it is

#### Scenario: A note was put on the ignore list

- **WHEN** a note below an unreadable folder is on the list of ignored paths
- **THEN** a refresh removes it, and a rebuild is not refused because of it

#### Scenario: A note is deleted in the same run

- **WHEN** one folder cannot be read and a note elsewhere was deleted
- **THEN** the deleted note leaves the index, and the notes of the folder stay

#### Scenario: The folder can be read again

- **WHEN** the permission is back and one of its notes was deleted meanwhile
- **THEN** the next refresh removes that note only

### Requirement: An unread path without indexed notes is no failure

A path that cannot be read and under which the index holds no document SHALL NOT appear among the errors of a run, and SHALL NOT keep the run from being recorded as complete. A rebuild or a forced run that finds no index to ask SHALL treat every unread path as a failure. A path the scope rules leave out SHALL NOT be reported at all.

#### Scenario: A system folder at the root of a disk

- **WHEN** the vault holds an unreadable folder that never held an indexed note
- **THEN** the run has no error for it, and a forced run is recorded as the last full run

#### Scenario: No index to compare with

- **WHEN** a rebuild or a forced run starts while no index is there and a folder of the vault cannot be read
- **THEN** the build is published, names the folder among its errors, and is not recorded as the last full run, because nothing tells which notes the folder holds

### Requirement: A rebuild does not lose notes it could not look at

Before any text is embedded and before anything is published, a rebuild SHALL look for live notes whose file or a folder above it cannot be read. When there is one, it SHALL stop with the code `INDEX_SOURCE_UNREADABLE` and SHALL leave the live index byte-identical. `--skip-unreadable` SHALL publish the build anyway. Records of the brain store SHALL NOT take part in the comparison.

#### Scenario: A folder cannot be read

- **WHEN** a rebuild runs while a folder with five indexed notes cannot be read
- **THEN** it exits with an error that names the folder, the bytes of the live index are the same, and no text was sent to be embedded

#### Scenario: One file cannot be read

- **WHEN** a rebuild runs while one indexed note cannot be read
- **THEN** it is refused and names the note

#### Scenario: The caller accepts the loss

- **WHEN** the same rebuild runs with `--skip-unreadable`
- **THEN** the smaller index is published, and the unread paths are named

#### Scenario: Notes were deleted

- **WHEN** ten of twenty notes were deleted and every path can be read
- **THEN** the rebuild is published without the flag

### Requirement: Self-repair protects an index that still answers

The self-repair SHALL publish a build with unread paths only when this program cannot open the live index for reading, for a reason that does not pass by itself. An older index that still opens and answers SHALL be kept and refreshed in place, and the repair SHALL be recorded as failed.

#### Scenario: The live index is damaged

- **WHEN** the live index is damaged and one folder cannot be read
- **THEN** the repair publishes an index of the readable notes and names the folder

#### Scenario: The live index is only older

- **WHEN** the live index has an older chunk version and one folder cannot be read
- **THEN** the live index is not replaced and keeps the notes of the folder, a refresh in place takes up what changed elsewhere, and the repair is recorded as failed

#### Scenario: The live index is busy

- **WHEN** another program holds the live index and one folder cannot be read
- **THEN** nothing is published, and the next repair tries again

### Requirement: The status tells kept notes from deleted ones

The number of files the index is behind SHALL NOT count a document kept for an unread path, nor a new note that cannot be read. `o2b search status` SHALL name the unread paths whose documents are kept when there are any, and SHALL be unchanged when there are none. No answer of a tool SHALL name them.

#### Scenario: A folder cannot be read

- **WHEN** the status is read while a folder with five indexed notes cannot be read and nothing else changed
- **THEN** no file is counted as behind, and the folder is named

### Requirement: An unread path is named to the operator only

A refresh SHALL name each unread path and the number of documents it kept for it. A refused rebuild SHALL name at most twenty paths and the number of the others on the command line, and every path with `--json`. The message of its error SHALL hold counts only, so that no answer of a tool and no page names a path.

#### Scenario: A search meets a refused repair

- **WHEN** a repair was refused because of an unreadable folder and a caller on another machine searches
- **THEN** no answer names the folder

### Requirement: A run with unread paths is no full run

A run that kept a document for an unread path, or that was published without one, SHALL NOT be recorded as the last full run.

#### Scenario: A forced run beside an unreadable folder

- **WHEN** a forced run keeps five notes of an unreadable folder
- **THEN** the record of the last full run is the one of before
