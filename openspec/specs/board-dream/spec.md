# board-dream Specification

## Purpose

The board's share of the dream pass: deterministic upkeep that needs no model, model work sent through the dream work queue to the user's own launched agent, the rule that this work stays private and on the device whose board it serves, and the rule that every part fails open.

## Requirements

### Requirement: The dream finds candidates in this store's sessions

The dream pass SHALL offer session logs on the dream owner's machine that belong to this store (a working directory linked to this store's vault, or a session it already recorded), imported or not, to the launched agent, a bounded number per pass, and SHALL write the candidates of an answer to Inbox only through the verified intake. Dream sessions SHALL be skipped and tool output SHALL be left out of the turns offered.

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

#### Scenario: A path that climbs with `..`

- **GIVEN** an absolute indexed path with `..` segments
- **WHEN** the enumeration runs
- **THEN** the file the path reaches is judged by every check above, and only a Claude Code log of the entry's own session outside the vault, the store and the view is offered

#### Scenario: The summary says where candidates come from

- **WHEN** the pass offers two logs of this machine
- **THEN** the board part of the dream summary says that two logs of this machine were offered for this machine's board, names no log path, and says that other machines' sessions reach their own boards through live capture only

### Requirement: A recorded session counts by either name

A session the store already recorded SHALL count as recorded when the session lifecycle named its id or when the device-local index of "The transcript path a hook was handed" names it for a session this store recorded; the logs that index names SHALL be enumerated beside the logs under the declared roots.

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

### Requirement: The dream's board work is private

Everything the dream derives from a session transcript for the board (the queue item, the agent's answer, the candidate and its card) SHALL be written to the private partition, always. On a machine that does not hold the private partition the board's dream step SHALL not run, SHALL write nothing and SHALL add no board part to the summary. A candidate card SHALL keep the project of its log's directory.

#### Scenario: The birthday present captured in a project session

- **GIVEN** in a session in the repository `app` the user asked for a birthday present, and the agent captured it with no project
- **WHEN** that night the pass offers the session's log and the launched agent answers with the candidate "buy a birthday present"
- **THEN** the queue item, the answer and the candidate are in the private partition, and no shared record holds the user's words

#### Scenario: The private partition left before the first scan

- **GIVEN** the same session and its retained local transcript
- **WHEN** the machine leaves the private partition and the pass then runs
- **THEN** the log is not offered, no queue item exists in any partition, and the summary has no board part

#### Scenario: A candidate of a project session

- **WHEN** a candidate comes from a log whose directory resolves to the project `app`
- **THEN** its card is in Inbox of the project `app` on this machine's board, and absent from the vault board and from every answer below local reach

### Requirement: A board queue item holds a pointer, not the session's text

A queue item offering a session log SHALL hold a pointer to the log (its path, the range of turns, their byte count and hash) and never the text of a turn. The text SHALL be read from the log when the item is served to the launched agent, and the apply SHALL take the turns from a read of the log made before the pass, never from the item.

#### Scenario: A queue item holds no session text

- **GIVEN** a session log of this store whose turns hold a word found nowhere else
- **WHEN** the pass offers the log and the launched agent has not answered yet
- **THEN** no file of the store, of the vault or of the device's state holds the word, and the item served to the agent holds the log's turns with the word, read from the log

#### Scenario: A log changed before the apply

- **WHEN** the agent's answer was accepted and the log was rewritten before the next pass
- **THEN** the pass writes no card for the answer, the item ends as rejected with a fixed reason, and the log's turns are offered again

### Requirement: A board queue item stays on the device that produced it

Every board item of the dream work queue SHALL name the device that produced it. On any other device it SHALL never be leased, served or rechecked, its listing SHALL hide its subject and any answer's text, that device's waiting and ready counts SHALL leave it out, and its apply SHALL write no board record, so a role move never writes one device's board work onto another's board.

#### Scenario: The dream owner role moves before the apply

- **GIVEN** a candidate item produced and answered on device A, the dream owner, and not yet applied
- **WHEN** the dream owner role moves to device B, which also holds the private partition, and B's pass rechecks and applies the queue
- **THEN** B neither leases nor serves the item, B's board gains no card, and A's board is unchanged

#### Scenario: Another device's item in the queue status

- **GIVEN** a candidate item produced on device A and waiting
- **WHEN** device B, which holds the private partition, lists its dream work queue and shows its status
- **THEN** the listing names the item's operation and hides its subject, and B's waiting and ready counts leave it out and show it apart

### Requirement: Board queue items are built in one place

Every board item of the dream work queue SHALL get its partition, payload, producing device and input from one builder, which the producer and the queue's recheck both use; a board item whose input changed SHALL be cancelled, never superseded by a successor the queue builds.

#### Scenario: A changed input is dropped, not superseded

- **GIVEN** a routing question for a card that also holds a progress note
- **WHEN** the card is retitled and the queue rechecks the item
- **THEN** the item is cancelled, no successor item is produced, and no queue record holds the note's text

### Requirement: Every board operation has an executor

What an executor needs to know about a queue operation (who may answer it, its question and the shape of its answer) SHALL be registered with the operation and read from there by every executor and by the queue's status view. The board's closed questions SHALL be answered by the user's launched agent; a board item SHALL never wait as having no executor while a launched agent is configured. The questions and answer shapes of the existing topic operations SHALL not change.

#### Scenario: A similarity question reaches the agent

- **GIVEN** a launched agent is configured and no decision model
- **WHEN** the pass produces a question whether two open cards are the same work
- **THEN** the queue status lists the item as waiting for the agent, the agent is offered it with its question and answer shape, and its answer is applied by the next pass

#### Scenario: No agent configured

- **WHEN** neither a launched agent nor a decision model is configured and a routing question for a card is queued
- **THEN** the queue status says the item waits for an agent, not that it has no executor

#### Scenario: Topic questions are unchanged

- **WHEN** the board's operations are registered
- **THEN** every topic question is asked with the same text and answer shape, and taken by the same executors, as before

### Requirement: An answer that cannot be applied ends its item

A board answer that cannot be applied (a quote that is not in its log, a card or topic changed since the question, a topic no longer active) SHALL end its item as rejected, writing no board record, so no later pass applies or fails it again. A failure of the apply itself (a write that could not be made) SHALL leave the item for the next pass. An item of a partition this machine does not hold SHALL be skipped with nothing written and no failure recorded.

#### Scenario: A stale routing answer ends the item

- **WHEN** a routing answer arrives after the card was retitled, and the pass applies answers twice
- **THEN** the card's topic is unchanged, the item is finished as rejected after the first pass, and the second pass does nothing with it

#### Scenario: A write that fails

- **WHEN** the apply of an accepted answer fails because the board's shard folder cannot be written, and the folder is writable again at the next pass
- **THEN** the answer is applied once by that next pass

#### Scenario: The private partition left before the apply

- **WHEN** a candidate answer was accepted and the machine then leaves the private partition before the pass applies it
- **THEN** the pass writes nothing for it, records no failure, and the item stays accepted

### Requirement: A dream candidate joins a card only on the same capture

A dream candidate SHALL join a card only on the same source span: the card has its debtor and a quote of the same session and turn overlapping its quote that no other candidate of the answer overlaps, or the candidate's retry key is already recorded. Two dream candidates of one title, project and debtor SHALL be one card only when their quotes come from independent sessions or overlap. Every other title match SHALL leave a separate Inbox candidate.

#### Scenario: The captured card from the same turn

- **WHEN** a card "renew the passport" was captured from a user turn of a session, and the launched agent answers that session's log with the candidate "renew the passport" quoting the same turn
- **THEN** no new card is created, and the card gains the quote as evidence

#### Scenario: An agent's promise and the user's request of one title

- **GIVEN** an agent's promise "send report" owed by the agent
- **WHEN** the dream finds the user's own request "send report" in another turn
- **THEN** the promise is unchanged, and a separate Inbox candidate owed by the user exists

#### Scenario: Two commitments in one user turn

- **GIVEN** a user turn asking to renew the house policy and, in a second clause, the car policy, and a card "renew insurance" captured live from the house clause with that clause as its quote
- **WHEN** the launched agent answers the session's log with two candidates "renew insurance", one quoting each clause
- **THEN** the house clause's candidate is added to the card as evidence, and the car clause's candidate is a separate Inbox candidate, so both requests are on the board

#### Scenario: One quote covering both clauses

- **WHEN** the captured card's quote covers both clauses of the turn, and the agent's answer has one candidate for each clause
- **THEN** neither candidate joins the card, and both are separate Inbox candidates

#### Scenario: The same title said twice in one session

- **WHEN** one answer holds two candidates of one title whose quotes lie in two different turns of the same session
- **THEN** they are two candidates, and a merge question may ask about them later

#### Scenario: The same title from another capture

- **WHEN** an accepted card "write the docs" exists from one session, and the dream finds "write the docs" in a different session
- **THEN** a separate Inbox candidate exists, and the accepted card gains nothing

### Requirement: A log is scanned once for its content

A log's turns SHALL count as scanned only up to the last turn of an offer whose answer was applied or rejected. An offer SHALL hold a range of turns that later appends do not cancel; a cancelled offer's turns SHALL be offered again; a log SHALL have at most one open offer. Every item SHALL be private, and its cards SHALL take the project the board's resolver gives the log's directory when the pass runs.

#### Scenario: An answer with a quote that is not in the log

- **WHEN** the agent's answer for a log includes one quote that does not occur in it
- **THEN** no candidate of that answer is written, the item ends as rejected and is not applied or failed again by later passes, and the log is not offered again until it changes

#### Scenario: An answer held for review

- **WHEN** drafts are applied only after review and a person has not yet approved the agent's answer for a log
- **THEN** the log stays queued, later passes neither offer it again nor queue a second item for it, and the answer is applied once it is approved

#### Scenario: A crash after the first write

- **WHEN** the apply of an answer stops after writing its first candidate, and the pass runs again
- **THEN** every candidate of the answer exists once

#### Scenario: Turns appended while an offer is out

- **GIVEN** turns 1 to 10 of a log offered in one item, turn 6 holding a request of the user
- **WHEN** turn 11 is appended before the agent answers, the answer is then applied, and the next pass runs
- **THEN** the item was not cancelled, the request of turn 6 reached the intake, and the next pass offers turn 11 alone

#### Scenario: An offer cancelled before its answer

- **WHEN** the offered turns of a log change before the answer is applied, so the item is cancelled
- **THEN** the next pass offers the log again from its first turn not yet scanned, the cancelled item's turns included

#### Scenario: An offer cancelled with its turns unchanged

- **GIVEN** turns 1 to 10 of a log offered in one item
- **WHEN** the item is cancelled before its answer while those turns stay as they were, by a person or by a recheck that found the log missing for a moment, and the next pass runs
- **THEN** turns 1 to 10 are offered again in a new item, and once its answer is applied they count as scanned

#### Scenario: The queue cannot be read in full

- **WHEN** a shard of the dream queue that may hold a log's open offer cannot be read, and the pass runs
- **THEN** the log's offer stays outstanding and no second item is queued for it

#### Scenario: A log longer than one offer

- **WHEN** a log holds more turns than one offer carries
- **THEN** its turns are offered in consecutive ranges, and no turn beyond an applied offer counts as scanned

### Requirement: Similarity and routing are closed questions

Whether two open cards are the same work, and which topic an unrouted card belongs to, SHALL be closed questions of the dream work queue. A yes to "same" SHALL add a merge proposal; a routing answer SHALL set only the card's topic, only when card and topic are unchanged since the question and the topic is still active; projects, topic scopes and the topic's privacy SHALL play no part, and routing SHALL write no topic record. The card's topic SHALL be its one assignment.

#### Scenario: Routing a card

- **WHEN** a routing answer names a topic for a card
- **THEN** the card's topic is set, and its column and status are unchanged

#### Scenario: A route across projects

- **WHEN** a card of the project `app` fits an active topic whose scope is `project:site`
- **THEN** the routing question is asked, and a yes sets the card's topic while its project stays `app`

#### Scenario: A stale routing answer

- **WHEN** the card was retitled or the topic closed after the routing question was asked, and the answer arrives
- **THEN** the answer changes nothing

#### Scenario: A question holds identities only

- **WHEN** a similarity or a routing question is queued for cards whose titles hold a word found nowhere else
- **THEN** the queue item holds the cards' identities and the topic's id and no title, and the titles are handed to the agent only on the device that produced the item, read when it is served

#### Scenario: At most twenty similarity questions

- **WHEN** a pass finds more than twenty pairs of open cards that may be the same work and none of the questions is answered
- **THEN** at most twenty similarity questions of this device are open after the pass, the oldest pairs first

#### Scenario: Capture switched off

- **WHEN** `board.capture` is off and two open cards of one project share most of their title words
- **THEN** the pass still asks whether they are the same work, and offers no session log

### Requirement: Cards stay out of topic planning

Topic planning SHALL never read a card, route it to an existing topic or count it toward a new topic, and no topic record SHALL name a card.

#### Scenario: Cards stay out of topic planning

- **WHEN** the board holds open cards with no topic that share a subject, and topic planning runs and the store status is read
- **THEN** no topic is proposed from the cards, no topic record names a card, and the count of records that no topic holds is the same as without the cards

### Requirement: Routing candidates follow the board's own rule

Which topics a card is asked about SHALL be the board's own rule, needing no function of the topic planner: active topics, read at local reach, whose name, goal or open milestone titles share a word of at least four characters with the card's title, at most three per card and twenty questions per pass; a pair answered no SHALL not be asked again until the card's title or the topic's name changes.

#### Scenario: No shared word

- **WHEN** an unrouted card "renew the passport" and an active topic "parser rewrite" with no shared word of four characters or more exist
- **THEN** no routing question pairs them

#### Scenario: Asked once

- **WHEN** a routing question for a card and a topic was answered no, and the next pass runs with neither changed
- **THEN** the pair is not asked again

### Requirement: A quiet card raises a question

An accepted card, or one deferred until a condition, with no record for the quiet days (default 30) SHALL get one question per quiet period in the digest notice, the full digest and the morning brief, with the commands to keep, defer or close it, at local reach only. Keeping SHALL acknowledge it, change nothing else and start a new quiet period. The question SHALL change no card's status, and SHALL wait while the card's records cannot all be read.

#### Scenario: A quiet card

- **WHEN** a To do card has had no record for thirty-one days and the pass runs
- **THEN** the brief asks about it with the exact commands, and the card is still in To do

#### Scenario: Asked once, then kept

- **WHEN** the next day's pass runs with nothing changed, and then the user keeps the card
- **THEN** the card is not asked about again in that quiet period, stays in To do, and is asked again only after another full quiet period

#### Scenario: Activity after the question

- **WHEN** a card's quiet question is pending and a person or an agent then writes any record on the card that is not itself a proposal (a move, an edit, a note, progress, a claim)
- **THEN** the question is answered and no longer pending, and the card is asked again only after a full quiet period from that record

#### Scenario: A quiet card whose records cannot all be read

- **WHEN** a card looks quiet for the quiet days, a shard of this device's board that may hold a later record of it cannot be read, and the pass runs
- **THEN** no question is raised for it until the shard can be read

### Requirement: A deferred card's quiet question offers keep and bring back

The quiet question on a card deferred until a condition SHALL offer the commands to keep it and to bring it back, and SHALL offer neither defer nor close, since such a card is closed only after it is back.

#### Scenario: A quiet card deferred until a condition

- **WHEN** a card deferred until a condition has had no record for thirty-one days and the pass runs
- **THEN** the brief asks about it with the commands to keep it and to bring it back, and offers neither defer nor close

### Requirement: Deterministic board steps need no model

Inbox expiry, the quiet-card question, due-soon triggers, the check of relayed quotes against session logs, the enumeration of session logs and the production of queue items SHALL run without any model, on the dream owner's device, where the store is in use, over that device's own board; a dry run SHALL change nothing. A board kept on a device that is not the dream owner SHALL get no dream work in the first version.

#### Scenario: No decision model and no launched agent

- **WHEN** neither a decision model nor a launched agent is configured
- **THEN** expiry, quiet questions and triggers still happen, and the queued items wait with the existing advice naming them

#### Scenario: Not the dream owner

- **WHEN** the pass runs on a machine that is not the dream owner, or as a dry run
- **THEN** the board step writes nothing, and a board kept on that machine gets no expiry, quiet question, relayed-quote check or candidate from it

### Requirement: A brain with no dream owner gets the deterministic board steps only

On a brain with no dream owner, whose live passes run on any device without a queue pass, the board step SHALL run expiry, the quiet-card question and the relayed-quote check for the board of the device that runs the pass, SHALL produce no queue item, and SHALL raise due-soon triggers only on the view writer's device.

#### Scenario: A brain with no dream owner

- **WHEN** no device of the store has claimed the dream owner role, and a live pass runs on a device that holds a board and is not the view writer
- **THEN** that device's Inbox candidates past the threshold expire and its quiet cards get their question, no board queue item is produced, and no due-soon trigger is raised by that pass

### Requirement: Board work in the dream fails open

A failure in any board part SHALL be reported as a warning in the dream summary naming the part, carrying a code of the board's and never the failure's own message, and SHALL not stop the pass, the board parts after it, or the parts of the pass after the board. The dream SHALL promise no time of day: it runs when the first session of the day starts.

#### Scenario: A board step throws

- **WHEN** the board's first part fails on an unreadable record
- **THEN** the later board parts still run, the pass completes, the view is rendered, and the summary carries a board warning naming the failed part and quoting nothing of the error, even when the error quotes a transcript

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

The index SHALL be removed by the leave of `private` and by the purge that runs when the private partition is lost without the store, each under the index's lock within a bounded wait, taken also when no file is there yet; only when no file is there and the index's folder refuses the lock's entry to this user (its permissions, a read-only mount) SHALL the index count as removed without the lock, since no writer can publish it into that folder.

#### Scenario: The file leaves with the private partition

- **WHEN** the private partition is left with `o2b store partition leave private`, or its store marker is gone and a board command, a session start, a dream pass or the leave runs the purge
- **THEN** the index is removed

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

### Requirement: A removal of the index that fails is not a clean leave

A removal that fails SHALL refuse the leave as `clear-failed`, the partition still held, never a clean leave with the file in place. The purge SHALL answer as before and try again on its next pass. An indexed path that passes no check SHALL offer nothing and be named nowhere.

#### Scenario: A writer still holds the index's lock at the leave

- **WHEN** the operator leaves `private` and the index's lock stays held past the store's wait
- **THEN** the leave is refused with `clear-failed`, the index file stays and the partition is still held, and the next leave removes it

#### Scenario: The removal itself fails

- **WHEN** the operator leaves `private` and the removal of the index fails (a sharing violation on Windows, a folder that refuses it)
- **THEN** the leave is refused with `clear-failed`, the file stays and the partition is still held; the purge leaves the file and answers as before, and a later pass of the purge, or the next leave, removes it

#### Scenario: A writer still holds the index's lock at the purge

- **WHEN** the purge runs and the index's lock is held
- **THEN** the purge removes the page as before, leaves the index file, and the next pass removes it

#### Scenario: A log that moved or was deleted

- **GIVEN** the index names a path that is no longer a regular file
- **WHEN** the enumeration runs
- **THEN** no log is offered from it and `unreadable` does not name it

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

The board's import admission, its scan window (seen logs, open offers, offered sizes) and its offer production (ledger entries, finished and open offers) SHALL match a log to a key recorded under another spelling of the same real path: the key itself first, then every stored key resolved at most once a pass after a first miss. Nothing SHALL be rewritten.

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

### Requirement: An offer hashes the file its turns were read from

An offer made under a kept spelling SHALL hash the file its turns were read from, not the kept spelling: the serve, which reads the kept spelling, then finds a change of that spelling as a changed log.

#### Scenario: A kept spelling retargeted while the offer is made

- **GIVEN** a log whose offer was answered under a declared root reached through a link, which a sibling profile folder now spells first, and new turns written to it
- **WHEN** the declared link is pointed at another folder holding a longer log of the same session while the next offer is made
- **THEN** the offer is kept under the declared spelling, and its size and hash are those of the file whose turns it offers

### Requirement: Accepted answers are read first and every pass gets on

Before a live pass the logs its accepted board answers point to SHALL be read first, apart from the search for new logs and without a limit on their number, the smallest first, and each only up to the last turn of its offer. When a part of the reads fails, what was read before SHALL be used.

#### Scenario: The search for new logs does not end

- **GIVEN** three accepted answers whose logs can be read
- **WHEN** the search of this machine's logs outlasts the time of the reads or fails
- **THEN** the pass applies the three answers and says that the session logs were not read

#### Scenario: A log that has grown

- **WHEN** a log holds many turns after the last turn of its offer
- **THEN** the read for the answer ends at the offer's last turn

### Requirement: The time of the reads follows from the pass

The time of the reads before a pass SHALL be derived from what the pass has left, and never be a fixed figure where the pass has a limit. When it ends, what was read before SHALL be used. An answer whose log was not read for lack of time SHALL stay accepted, and SHALL NOT count as one whose log cannot be read.

#### Scenario: More answers than the time allows

- **WHEN** the time of the reads ends before the logs of all accepted answers were read
- **THEN** the pass applies those that were read, the others stay accepted, and following passes apply them until none is left

#### Scenario: One log hangs

- **WHEN** the log of the first accepted answer does not answer a read
- **THEN** the logs of the other answers are read and applied in the same pass

### Requirement: A long log keeps none of the others waiting

The turns of one new log SHALL take at most half of the time that is left when its turn comes, on the clock of the reads and not by a timer alone. The first log of a pass whose read was cut, by the clock or by a timer, SHALL be offered as far as it was read, and the following passes SHALL offer the rest. A later log whose read was cut SHALL be offered only when what was read fills an offer.

#### Scenario: The oldest new log is very long

- **GIVEN** a new log of several thousand turns, and five short ones after it
- **WHEN** a pass has time for a part of the long one only
- **THEN** the five short logs are offered in that pass, and the long one as far as it was read

#### Scenario: A short new log every day

- **GIVEN** a long log of which a part was offered, and a new log of four turns before each pass
- **WHEN** several passes run
- **THEN** the long log is offered on from pass to pass, or a pass that cannot reach its next turn says so

### Requirement: A log no pass has time for is named

A pass that reaches no new turn of the first log whose read was cut SHALL say so with the warning `board-log-not-reached`, which names the setting `safeguard_timeout_dream_seconds` and no path. The next pass SHALL read the other logs of its kind before that one.

#### Scenario: No pass reaches the next turn

- **WHEN** half of the time of the search ends before the first turn of the log that was not offered yet
- **THEN** the pass gives the warning `board-log-not-reached`

#### Scenario: An older long log beside it

- **GIVEN** a log no pass has time for, and an older one that fits in half of the time
- **WHEN** several passes run
- **THEN** the older one is offered to its last turn

### Requirement: A search of the logs that ends early goes on in the next pass

When the time of the reads ends during the search of this machine's logs, the pass SHALL use the logs found so far, SHALL say that a part of the logs was read, and SHALL keep the place it reached in the device's scan ledger. The next search SHALL begin after that place and wrap around, and SHALL look at one log at least. A search that ends whole SHALL drop the place, unless its first long log reached no new turn.

#### Scenario: Many logs of other folders come first

- **GIVEN** more logs of other folders than one pass has time to look at, before the logs of this store
- **WHEN** several passes run
- **THEN** each looks further than the one before, and the logs of this store are offered

### Requirement: Only a whole search checks a relayed quote

A search that ended early SHALL NOT mark a relayed quote as missing, and what several such searches found of a session SHALL NOT be put together: while every search ends early, relayed quotes stay unchecked.

#### Scenario: A quote whose log was not looked at

- **WHEN** the search ended before the log of a relayed quote's session was found
- **THEN** the card gets no `quote-missing` mark in that pass
