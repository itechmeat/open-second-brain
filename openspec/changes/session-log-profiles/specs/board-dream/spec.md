# board-dream Specification Delta

## MODIFIED Requirements

### Requirement: The dream finds candidates in this store's sessions

The dream pass SHALL offer session logs on the dream owner's machine that belong to this store (a working directory linked to this store's vault, or a session it already recorded), imported or not, to the launched agent, a bounded number per pass, and SHALL write the candidates of an answer to Inbox only through the verified intake. Dream sessions SHALL be skipped and tool output SHALL be left out of the turns offered. A session the store already recorded SHALL count as recorded when the session lifecycle named its id or when the device-local index of "The transcript path a hook was handed" names it; the logs that index names SHALL be enumerated beside the logs under the declared roots.

#### Scenario: A new session log

- **WHEN** a session log of this store appeared since the last pass and the launched agent answers it with two candidates whose quotes occur in it
- **THEN** two Inbox cards exist with that session as source, and the next pass does not offer the log again

#### Scenario: An imported log and an unrelated one

- **WHEN** the machine holds an already imported log of this store's project and a log of a project of no store
- **THEN** the first is offered and the second is never offered

#### Scenario: A session of a profile no root names

- **GIVEN** a hook on this machine was handed the transcript path of session `s` under `/srv/claude/projects/p/s.jsonl`, a folder no root names, and a later pass runs
- **WHEN** the enumeration runs
- **THEN** the log is found, admitted and offered like a log under a declared root, once, and the summary counts it among the admitted logs

#### Scenario: A log under a root and in the index

- **GIVEN** the index names a log that a declared root also yields
- **WHEN** the enumeration runs
- **THEN** the log is found once, under the root's spelling

#### Scenario: The index is a hint, not an authority

- **WHEN** the enumeration runs and an index entry names a path that is not absolute, or whose file name is not `<session id>.jsonl` for the entry's session id, or whose own name is a symbolic link, or whose real path is not a regular file (a folder or a FIFO in its place), or lies inside the vault, the store or the view folder, or whose head is not a Claude Code head naming that session id
- **THEN** no log is offered from it, `unreadable` and `withheld` do not name it, and nothing of the file is read beyond the bounded head its check needs

#### Scenario: Membership is the index's own

- **GIVEN** the index names a log that a declared root also yields, in a working directory no linked folder covers, which the vault never recorded
- **WHEN** the enumeration runs, with a vault and without one
- **THEN** the log is admitted, once, under the root's spelling, and is not counted as withheld

#### Scenario: Two entries naming one file

- **GIVEN** index entries name the same file, by the same path or through two spellings of its folder, or name a file a declared root yields through an alias
- **WHEN** the enumeration runs
- **THEN** the log is offered once, takes one place of the limit, and an entry whose session id is not the file's offers nothing

#### Scenario: A path that climbs with `..`

- **GIVEN** an absolute indexed path with `..` segments
- **WHEN** the enumeration runs
- **THEN** the file the path reaches is judged by every check above, and only a Claude Code log of the entry's own session outside the vault, the store and the view is offered

#### Scenario: The summary says where candidates come from

- **WHEN** the pass offers two logs of this machine
- **THEN** the board part of the dream summary says that two logs of this machine were offered for this machine's board, names no log path, and says that other machines' sessions reach their own boards through live capture only

## ADDED Requirements

### Requirement: The transcript path a hook was handed

The session lifecycle SHALL keep, per session id, the absolute transcript path its hook payload named, in a device-local file of the per-store device state (`board/session-paths.json`), written atomically, never as a store record and never synced, holding paths, session ids and times only. It SHALL write only for an event that may write, is not a dry run and names a session id and an absolute path, on a machine whose store holds the private partition, and SHALL never stop the capture.

#### Scenario: The first event of a session

- **WHEN** a hook event of session `s` names the absolute transcript path `/srv/claude/projects/p/s.jsonl`, the board is held, and the index has no entry for `s`
- **THEN** the index holds `s` with that path and the event's time, and the file is written atomically

#### Scenario: A relative path, a dry run, a dream session, a machine without the board

- **WHEN** the event names a relative path, or the capture is a dry run, or the session is a dream session, or the configured store does not hold the private partition
- **THEN** nothing is written

#### Scenario: A store that cannot be opened

- **WHEN** the configured store's held private partition is lost
- **THEN** the capture goes on and the index is not written

### Requirement: The index stays out of synced folders

The index SHALL be neither read nor written when its resolved folder lies inside the vault, the store or the view folder, by the rule the board's HTML page is refused there: an index file there SHALL read as empty, and no lock folder SHALL be made there.

#### Scenario: The folder lies in the vault, the store or the view

- **WHEN** the device state, or the `board/` folder of the index, lies inside the vault, the store root or the view folder
- **THEN** nothing is written, an index file that is there is read as empty, and no lock folder is made there

### Requirement: One lock around the index

A write's read-merge-rename and a removal SHALL each run under one lock beside the file (`board/session-paths.lock`). A hook's write SHALL wait for it at most a quarter of a second, then be skipped. Under the lock, before the write, the step SHALL ask again whether the board is held, reading the store's identity files rather than the partitions of the capture's store handle, and SHALL write nothing when it is not. Writers in several processes at once SHALL lose no entry.

#### Scenario: The lock is another holder's

- **WHEN** a hook event finds the index's lock held
- **THEN** within a quarter of a second the event goes on, nothing is written, and the next event of the session writes the entry

#### Scenario: The board is lost under the lock

- **WHEN** the board is held at the capture's check and the private partition is lost before the lock is taken, while the capture's store handle still names it
- **THEN** nothing is written

#### Scenario: Many writers at once

- **WHEN** hooks of several sessions in several processes write their entries at the same time
- **THEN** the index holds every one of them

### Requirement: The index is a cache the hooks learn again

An entry SHALL be written when the session has none, when its path differs, or when its stamp is older than a day; otherwise the event reads the index and writes nothing: an unchanged path is refreshed at most once a day and a changed path is written at once. At a write, entries older than thirty days SHALL be dropped and, past two thousand sessions, the oldest SHALL go.

#### Scenario: The same path again

- **GIVEN** the index holds `s` with its path, stamped an hour ago
- **WHEN** the next event of `s` names the same path
- **THEN** the file is not rewritten

#### Scenario: A resumed session in another file

- **GIVEN** the index holds `s` with one path
- **WHEN** an event of `s` names another absolute path
- **THEN** the entry names the new path

#### Scenario: The cap

- **GIVEN** the index holds two thousand sessions
- **WHEN** a new session's first event writes an entry
- **THEN** the entry with the oldest stamp is dropped and the new one is kept

### Requirement: The index is read within bounds

The index SHALL be read as a regular file of its own name of at most one megabyte. A file that cannot be parsed, is not schema 1, holds `sessions` that is no plain object, is larger, or is a folder or a FIFO SHALL read as empty and be replaced at the next write. A session id over 256 bytes, a path over 4096 bytes and a stamp over 64 bytes SHALL be refused on the write and dropped on the load, and the cap SHALL hold on the load too, the oldest dropped.

#### Scenario: A file that cannot be parsed

- **GIVEN** the index file holds text that is not its schema
- **WHEN** the enumeration reads it, and a later event writes it
- **THEN** the enumeration finds no indexed log and fails nothing, and the write replaces the file with a valid one

#### Scenario: A file past its bounds

- **WHEN** the index file is past one megabyte, or `sessions` is an array, or an entry's id, path or stamp runs past its bound, or a folder or a FIFO stands in its place
- **THEN** the index reads as empty or without that entry, nothing blocks, nothing is named, and the next write replaces the file

#### Scenario: The cap on load

- **GIVEN** an index file written with more sessions than the cap
- **WHEN** the index is read
- **THEN** the newest two thousand sessions are kept and the others are dropped

### Requirement: The index leaves with the private partition

The index SHALL be removed by the leave of `private` and by the purge that runs when the private partition is lost without the store, each under the index's lock within a bounded wait. A removal that fails, for any cause, SHALL refuse the leave as `clear-failed`, the partition still held, never a clean leave with the file in place. The purge SHALL answer as before and try again on its next pass. An indexed path that passes no check SHALL offer nothing and be named nowhere.

#### Scenario: A log that moved or was deleted

- **GIVEN** the index names a path that is no longer a regular file
- **WHEN** the enumeration runs
- **THEN** no log is offered from it and `unreadable` does not name it

#### Scenario: The file leaves with the private partition

- **WHEN** the private partition is left with `o2b store partition leave private`, or its store marker is gone and a board command, a session start, a dream pass or the leave runs the purge
- **THEN** the index is removed

#### Scenario: A writer still holds the index's lock at the leave

- **WHEN** the operator leaves `private` and the index's lock stays held past the store's wait
- **THEN** the leave is refused with `clear-failed`, the index file stays and the partition is still held, and the next leave removes it

#### Scenario: The removal itself fails

- **WHEN** the operator leaves `private` and the removal of the index fails (a sharing violation on Windows, a folder that refuses it)
- **THEN** the leave is refused with `clear-failed`, the file stays and the partition is still held; the purge leaves the file and answers as before, and a later pass of the purge, or the next leave, removes it

#### Scenario: A hook in flight across the leave

- **GIVEN** a hook passed its check while the board was held
- **WHEN** the private partition is lost and left before the hook's write takes the lock
- **THEN** the write asks the disk under the lock, finds the board no longer held, and the index is not brought back

#### Scenario: A writer still holds the index's lock at the purge

- **WHEN** the purge runs and the index's lock is held
- **THEN** the purge removes the page as before, leaves the index file, and the next pass removes it
