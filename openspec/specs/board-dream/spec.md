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

#### Scenario: The summary says where candidates come from

- **WHEN** the pass offers two logs of this machine
- **THEN** the board part of the dream summary says that two logs of this machine were offered for this machine's board, names no log path, and says that other machines' sessions reach their own boards through live capture only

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
