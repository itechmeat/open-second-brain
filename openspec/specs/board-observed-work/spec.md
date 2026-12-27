# board-observed-work Specification

## Purpose

How work an agent did on a typed request becomes a card of the task board without a call of the agent, and how narrow that permission is.

## Requirements

### Requirement: Observed work becomes a card

When a session does work on a request the person typed, the board SHALL hold a `request` card for it in Doing, with a title and a checked quote from that request. Work SHALL mean a file in a git checkout changed by an edit tool without an error, or a commit the session ran and a branch of the repository gained since the request. No wording SHALL decide it. When a worker captured the end of the turn and git answers in time, the card SHALL be written by the look that follows.

#### Scenario: A request and an edit

- **WHEN** the person types "fix the port in the server settings" and the session edits a file
- **THEN** a card with that title is in Doing before the session ends, without a call of the board tool

#### Scenario: A question

- **WHEN** the person asks what a function does and the session only reads
- **THEN** no card is made

#### Scenario: A long turn

- **WHEN** a turn has edited a file and still runs, and another session on the device sends a prompt
- **THEN** the card of the first session is on the board

#### Scenario: A later request of the session

- **WHEN** the card is still open and a later turn of the session edits files
- **THEN** no second card is made

#### Scenario: A failed edit

- **WHEN** the only edit of a turn was refused by the tool
- **THEN** no card is made

#### Scenario: An edit outside git

- **WHEN** a session edits only files that lie in no git checkout
- **THEN** no card is made

### Requirement: Only a worker looks at the work

The worker that captures an event SHALL look afterwards at the work of the sessions on this device, at each at most once a minute; the session whose turn or whose own end is reported SHALL be looked at at once. A capture inside the hook SHALL NOT look, because a host waits for it. An event that names no transcript, one of a child session or a delegated agent, and the end of a session nobody typed a request in SHALL cause no look.

#### Scenario: The hook captures by itself

- **WHEN** the hand-over is switched off, or no worker can be started, and a session edits files on a typed request
- **THEN** its events are captured and no card is made

#### Scenario: The end of an automated run

- **WHEN** a session ends in which nobody typed a request
- **THEN** its end is captured and the board is not asked

### Requirement: Only a person's typed request counts

A card from observed work SHALL be named only after a request the transcript marks as typed by a person. A child session, a delegated agent, an automated or headless run and a session the capture boundary ignores SHALL make none.

#### Scenario: A brief for an executor

- **WHEN** a headless session is started with a brief and edits files
- **THEN** no card is made

#### Scenario: A background task's notification

- **WHEN** a notification starts a turn and that turn edits files
- **THEN** the quote of the card is the person's last typed request, or no card is made

#### Scenario: A private part in the request

- **WHEN** the person marks a part of the request as private
- **THEN** nothing of that part is in the card, its quote, its notes or the record of the session's work

#### Scenario: A sign-in secret in the request

- **WHEN** the first line of the request holds a one-time code or a credential
- **THEN** no part of that line is in a card

#### Scenario: Two sessions with settings of their own

- **WHEN** a worker started for one session looks at another whose own settings leave a request out
- **THEN** nothing of that request is in a card

#### Scenario: The settings go while the session runs

- **WHEN** settings that leave a request out are gone at the next event of the same session
- **THEN** nothing of that request is in a card, and the session waits until they are back

### Requirement: The card follows the work

A card from observed work SHALL go to Done when the turn that did the work is over, a commit since the request touches a file of the work and none of its files has uncommitted changes in any working tree the work touched, as the transcript stood when it was read; its evidence SHALL be the commit's subject. It SHALL go to To do with a note of what is open when its session ended, or was silent for twelve hours, with the work not done. From To do it SHALL return to Doing when its session works on.

#### Scenario: Work is committed

- **WHEN** the session commits the files it changed
- **THEN** the card is in Done with the commit's subject as evidence

#### Scenario: A commit in the middle of a turn

- **WHEN** a running turn commits a first step and another session on the device sends a prompt
- **THEN** the card stays in Doing until the turn is over

#### Scenario: Older work arrives by a rebase

- **WHEN** a rebase brings in a commit made before the request that touches a file of the work, and the work itself was taken back
- **THEN** the card does not go to Done

#### Scenario: A part is not committed

- **WHEN** a commit holds one of two changed files and the session ends
- **THEN** the card is in To do and its note says that one file is not committed

#### Scenario: A killed session

- **WHEN** a session is killed after an edit
- **THEN** its card is in To do after twelve silent hours, at the next event of any session on the device

#### Scenario: The person commits the next day

- **WHEN** the person commits the open file by hand within seven days
- **THEN** the card goes to Done at the next event

#### Scenario: History was rewritten

- **WHEN** the commit is amended or rebased before the board looks
- **THEN** the card still goes to Done

### Requirement: What was not checked is not called done

A card from observed work SHALL NOT go to Done while a child card is open, when the work changed a file or made a commit in another repository, or when git does not know a linked working tree of the work any more. When the work changed more files than its record names, no file of the checkout SHALL have uncommitted changes. When its session ended the card SHALL go to To do with a note that names the cause. Files in no repository SHALL be left out.

#### Scenario: Work in two repositories

- **WHEN** the session changed files in two repositories, committed all of them and ends
- **THEN** the card is in To do and its note says that work in another repository was not checked

#### Scenario: A child card is open

- **WHEN** the work is committed, a child of the card is open and the session ends
- **THEN** the card is in To do with a note that says a child card is open, and in Done at a look after the child was closed

### Requirement: A removed folder or a slow git loses no card

When the folder of the work is gone, the commits SHALL be asked in the repository's common folder, nothing SHALL count as uncommitted, and a commit since the request that touches a file of the work SHALL close the card. All that git is asked in one run SHALL share one time budget; when it is used up nothing SHALL move, a last look aside, and the next run SHALL begin with the sessions not looked at.

#### Scenario: A linked working tree was committed, merged and removed

- **WHEN** the work was committed in a linked working tree and the tree was removed before the board looks
- **THEN** the card is in Done with the commit's subject as evidence

#### Scenario: A linked working tree was removed without a commit

- **WHEN** a linked working tree with uncommitted work was removed and the session ends
- **THEN** the card is in To do and its note says that the folder is gone

#### Scenario: Git takes too long

- **WHEN** git used up the time of a run before every session was looked at, and no look was a last one
- **THEN** no card moves without an answer, and the next run looks at the sessions left out first

### Requirement: The rule has a narrow permission

The permission table SHALL let the rule of observed work create only a request in Doing with a checked quote, move only between Doing and To do, and close only as done with evidence. It SHALL refuse the rule every other transition and every card the rule did not create, whoever wrote the record.

#### Scenario: A card of an agent

- **WHEN** a record naming the rule closes a card an agent captured
- **THEN** the record is refused and the card stays in its column

### Requirement: A card another hand moved is left alone

The rule SHALL change only cards it made whose column nobody else changed. When a move of the rule and a record of another hand that had not read it stand beside each other, the result SHALL be the same whichever is ordered first: the card, its claims, its proposals and what a later undo gives back. Once a session captured or claimed a card through the board tool, it SHALL get no new card from observed work.

#### Scenario: The person reopens the card

- **WHEN** the person undoes Done and a further commit touches the files
- **THEN** the rule leaves the card where it is

#### Scenario: The person cancels the card

- **WHEN** the person cancels the card and the session works on
- **THEN** the card stays cancelled and the session gets no further card for that request

#### Scenario: A hand and the rule at the same moment

- **WHEN** the person moves the card while the rule closes it, and neither had read the other's record
- **THEN** the card is where the person put it, with the claim it had, whichever record is ordered first

#### Scenario: The agent keeps its own card

- **WHEN** an agent captured the request itself and then edits files
- **THEN** there is one card

### Requirement: Observed work stays on the device

The record of a session's work SHALL lie in this device's state, SHALL hold no text of a request and at most 64 changed paths, beside those of edits without an answer yet. Without the private partition nothing SHALL be recorded, and leaving or losing the partition SHALL remove the records. With capture off nothing SHALL be observed, and the next event a worker looks after SHALL remove the records.

#### Scenario: A machine without the private partition

- **WHEN** a session works on a machine that holds no private partition
- **THEN** neither a card nor a record is written

#### Scenario: The device leaves the private partition

- **WHEN** the private partition is taken off a machine that observed work
- **THEN** no record of observed work is left on it

### Requirement: A record goes after a last look

The record of a session's work SHALL go seven days after its last change. When its card is still in Doing it SHALL get one last look first, which takes the session as ended. When git is asked at that look and gives no answer, for want of time or because its run failed, the card SHALL go to To do with a note that says so. A last look that fails otherwise, or that lost its record to another worker, SHALL be repeated for at most seven more days.

#### Scenario: Nothing happened for more than seven days

- **WHEN** the first event comes after the seven days and the card is still in Doing
- **THEN** one last look takes it to Done or To do, and then the record goes
