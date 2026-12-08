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

#### Scenario: The summary says where candidates come from

- **WHEN** the pass offers two logs of this machine
- **THEN** the board part of the dream summary says that two logs of this machine were offered for this machine's board, names no log path, and says that other machines' sessions reach their own boards through live capture only

## ADDED Requirements

### Requirement: The transcript path a hook was handed

The session lifecycle SHALL keep, per session id, the absolute transcript path its hook payload named, in a device-local file of the per-store device state (`board/session-paths.json` beside the board's scan ledger), written atomically, never as a store record and never synced. The file SHALL hold paths, session ids and times, never the text of a session. The step SHALL run only for an event that may write and is not a dry run, whose payload names a session id and an absolute path, on a machine whose configured store holds the private partition; it SHALL never stop the capture, whatever fails.

#### Scenario: The first event of a session

- **WHEN** a hook event of session `s` names the absolute transcript path `/srv/claude/projects/p/s.jsonl`, the board is held, and the index has no entry for `s`
- **THEN** the index holds `s` with that path and the event's time, and the file is written atomically

#### Scenario: A relative path, a dry run, a dream session, a machine without the board

- **WHEN** the event names a relative path, or the capture is a dry run, or the session is a dream session, or the configured store does not hold the private partition
- **THEN** nothing is written

#### Scenario: A store that cannot be opened

- **WHEN** the configured store's held private partition is lost
- **THEN** the capture goes on and the index is not written

### Requirement: The index is a cache the hooks learn again

An entry SHALL be written when the session has none, when its path differs, or when its stamp is older than a day; otherwise the event reads the index and writes nothing. At a write, entries older than thirty days SHALL be dropped and, past two thousand sessions, the oldest SHALL go. A file that is present and cannot be parsed SHALL read as an empty index and be replaced at the next write.

#### Scenario: The same path again

- **GIVEN** the index holds `s` with its path, stamped an hour ago
- **WHEN** the next event of `s` names the same path
- **THEN** the file is not rewritten

#### Scenario: A resumed session in another file

- **GIVEN** the index holds `s` with one path
- **WHEN** an event of `s` names another absolute path
- **THEN** the entry names the new path

#### Scenario: A file that cannot be parsed

- **GIVEN** the index file holds text that is not its schema
- **WHEN** the enumeration reads it, and a later event writes it
- **THEN** the enumeration finds no indexed log and fails nothing, and the write replaces the file with a valid one

#### Scenario: The cap

- **GIVEN** the index holds two thousand sessions
- **WHEN** a new session's first event writes an entry
- **THEN** the entry with the oldest stamp is dropped and the new one is kept

### Requirement: The index leaves with the private partition

The index SHALL be removed by the leave of `private` and by the purge that runs when the private partition is lost without the store. An indexed path that is no longer a regular file SHALL offer nothing and SHALL be named nowhere.

#### Scenario: A log that moved or was deleted

- **GIVEN** the index names a path that is no longer a regular file
- **WHEN** the enumeration runs
- **THEN** no log is offered from it and `unreadable` does not name it

#### Scenario: The file leaves with the private partition

- **WHEN** the private partition is left with `o2b store partition leave private`, or its store marker is gone and a board command, a session start, a dream pass or the leave runs the purge
- **THEN** the index is removed

