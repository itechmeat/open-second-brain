# board-dream Specification Delta

## MODIFIED Requirements

### Requirement: The dream finds candidates in this store's sessions

The dream pass SHALL offer session logs on the dream owner's machine that belong to this store (a working directory linked to this store's vault, or a session it already recorded), imported or not, to the launched agent, a bounded number per pass, and SHALL write the candidates of an answer to Inbox only through the verified intake. Dream sessions SHALL be skipped and tool output SHALL be left out of the turns offered. A session the store already recorded SHALL count as recorded when the session lifecycle named its id or when the device-local index of "The transcript path a hook was handed" names it for a session this store recorded; the logs that index names SHALL be enumerated beside the logs under the declared roots.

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

- **GIVEN** the index names a log of a session this store recorded that a declared root also yields, in a working directory no linked folder covers, which no import recorded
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

The index SHALL be neither read nor written when its resolved folder lies inside the vault, the store or the view folder, by the rule the board's HTML page is refused there: an index file there SHALL read as empty, and no lock folder SHALL be made there. While the machine config that may name the view folder cannot be read, where that folder lies is unknown: the index SHALL then be neither read nor written, and no log SHALL be offered from it; the leave and the purge still remove it.

#### Scenario: The folder lies in the vault, the store or the view

- **WHEN** the device state, or the `board/` folder of the index, lies inside the vault, the store root or the view folder
- **THEN** nothing is written, an index file that is there is read as empty, and no lock folder is made there

#### Scenario: A machine config that cannot be read

- **GIVEN** an index that names a log, and a machine config that cannot be read (a folder in its place)
- **WHEN** a hook writes the index, or the enumeration runs
- **THEN** nothing is written, the index reads as empty and no log is offered from it, also when the view folder the environment names holds the log; a leave still removes the file

### Requirement: One lock around the index

A write's read-merge-rename and a removal SHALL each run under one lock beside the file (`board/session-paths.lock`). A hook's write SHALL wait for it only within its deadline, then be skipped. Under the lock, before the write, the step SHALL ask again whether the board is held, reading the store's identity files, not the capture's store handle, and SHALL write nothing when it is not. Writers in several processes at once SHALL lose no entry.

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

An entry SHALL be written when the session has none, when its path differs, or when its stamp is older than a day; otherwise the event reads the index and writes nothing: an unchanged path is refreshed at most once a day and a changed path is written at once. At a write, entries older than thirty days SHALL be dropped and, past two thousand sessions or past one megabyte of text, the oldest SHALL go.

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

#### Scenario: A write past the reader's bound

- **GIVEN** an index file of long paths just under one megabyte
- **WHEN** a new session's first event writes an entry that would carry the text past it
- **THEN** the oldest entries are dropped until the text fits, the newest and the new one are kept, and the file reads back whole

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

The index SHALL be removed by the leave of `private` and by the purge that runs when the private partition is lost without the store, each under the index's lock within a bounded wait, taken also when no file is there yet; only when no file is there and the index's folder refuses the lock's entry to this user (its permissions, a read-only mount) SHALL the index count as removed without the lock, since no writer can publish it into that folder. A removal that fails SHALL refuse the leave as `clear-failed`, the partition still held, never a clean leave with the file in place. The purge SHALL answer as before and try again on its next pass. An indexed path that passes no check SHALL offer nothing and be named nowhere.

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

#### Scenario: A read-only index folder with no file

- **GIVEN** the index's folder exists, holds no index file and refuses this user new entries
- **WHEN** the private partition is left
- **THEN** the index counts as removed without its lock and the leave is not refused for it; with an index file in that folder, the leave is refused with `clear-failed` and the partition still held

#### Scenario: A first write in flight at the leave

- **GIVEN** a hook's first write of the index holds its lock and passed its held check, and no file is there yet
- **WHEN** the private partition is lost and left before the write's rename, and the write still holds the lock when the store's wait for it runs out
- **THEN** the leave is refused with `clear-failed`, the partition still held; the write lands, and the next leave removes the file

#### Scenario: A hook in flight across the leave

- **GIVEN** a hook passed its check while the board was held
- **WHEN** the private partition is lost and left before the hook's write takes the lock
- **THEN** the write asks the disk under the lock, finds the board no longer held, and the index is not brought back

#### Scenario: A writer still holds the index's lock at the purge

- **WHEN** the purge runs and the index's lock is held
- **THEN** the purge removes the page as before, leaves the index file, and the next pass removes it

### Requirement: An indexed session this store recorded

An index entry SHALL be offered only when this store holds a session lifecycle record of its session, besides passing every check of its file. The session lifecycle SHALL append that record before it writes the entry. The records SHALL be read at most once a pass, never once per entry.

#### Scenario: An entry of a session this store never recorded

- **GIVEN** the index names a log, outside every root, named for its session and with a head naming it, of a session this store holds no lifecycle record of
- **WHEN** the enumeration runs
- **THEN** no log is offered from it and neither `unreadable` nor `withheld` names it; once the store records the session, the log is offered

#### Scenario: The record comes first

- **WHEN** a hook event writes the index entry of its session
- **THEN** the store already holds the event's lifecycle record of that session

### Requirement: The judged file is the file read

A log the index names SHALL be read at the real path its checks judged: offered at that path, or under a root's spelling when a root also finds it. Its head, its dream-session check, its size, its hash, its turns and the hash of the offer made of them SHALL be those of that real path, never read through the entry's spelling or the root's again.

#### Scenario: A parent link retargeted after the checks

- **GIVEN** an entry names its log through a link to a profile folder
- **WHEN** the link is pointed at another folder holding a log of the same session after the checks and before the log is hashed
- **THEN** the offered log's path, size, hash and turns are those of the file the checks judged

#### Scenario: A root that finds the log through the same link

- **GIVEN** a sibling profile folder that is a link to the folder of a log, and an entry naming the log through that link
- **WHEN** the link is pointed at another folder holding a log of the same session after the checks and before the log is hashed
- **THEN** the log is offered under the root's spelling, and its size, hash and turns are those of the file the checks judged

### Requirement: One deadline for a hook's write

A hook's write of the index SHALL have one deadline, a quarter of a second from its call, which the wait for the lock, the lock's holder record and the publication spend together. Once it has passed nothing more SHALL start and the write SHALL be skipped, the capture going on.

#### Scenario: A slow step before the publication

- **WHEN** the lock's holder record or the index's temporary file takes the write past its deadline
- **THEN** the index is not renamed into place, no temporary file stays, the lock is released, and the next event of the session writes the entry

#### Scenario: Sharing violations on Windows

- **WHEN** every rename of the write meets a sharing violation
- **THEN** the write ends within a second, not after two seconds of retries for each rename

### Requirement: A log keeps the spelling its progress was recorded under

The board's import admission, its scan window (seen logs, open offers, offered sizes) and its offer production (ledger entries, finished and open offers) SHALL match a log to a key recorded under another spelling of the same real path: the key itself first, then every stored key resolved at most once a pass after a first miss. Nothing SHALL be rewritten. An offer made under a kept spelling SHALL hash the file its turns were read from, not the kept spelling: the serve, which reads the kept spelling, then finds a change of that spelling as a changed log.

#### Scenario: An imported log a sibling folder now spells

- **GIVEN** a log imported under the spelling of a root the operator declared, in a folder linked nowhere and named by no lifecycle record, and a sibling profile folder that now spells it first
- **WHEN** the enumeration runs
- **THEN** the log is admitted, and the import ledger keeps its spelling

#### Scenario: An answered log a sibling folder now spells

- **GIVEN** a log whose offer was answered under the declared root's spelling, which a sibling profile folder now spells first, and new turns written to it
- **WHEN** the next pass runs
- **THEN** one offer of the new turns only is made, under the spelling the ledger entry keeps, and no entry is written under the new spelling

#### Scenario: A log with an open offer a sibling folder now spells

- **WHEN** a log with an open offer is spelled anew by a sibling profile folder and grows
- **THEN** no second offer is made

#### Scenario: A kept spelling retargeted while the offer is made

- **GIVEN** a log whose offer was answered under a declared root reached through a link, which a sibling profile folder now spells first, and new turns written to it
- **WHEN** the declared link is pointed at another folder holding a longer log of the same session while the next offer is made
- **THEN** the offer is kept under the declared spelling, and its size and hash are those of the file whose turns it offers
