# board-capture Specification

## Purpose

How open work said in a session reaches this machine's board without the user asking: the explicit sources captured by default, the agent contract that asks for them and the path it takes to each host, deduplication of retries and repeats, and an indicator that says when capture is not happening.

## Requirements

### Requirement: Explicit sources are captured by default

With no setting changed, session-end next steps, an explicit user request the session did not finish and a promise the agent made SHALL become accepted cards in To do, and observed work a card (`board-observed-work`). Corrections, progress and waits SHALL change the card they name. Discovered work, review findings, "we should" talk and dates mentioned in passing SHALL reach Inbox only. Capture SHALL never come from a pattern applied to the words of a transcript.

#### Scenario: A new install

- **WHEN** an agent on a fresh install records two next steps at the end of a session
- **THEN** two cards are in To do with the session as their source

#### Scenario: No transcript pattern mints cards

- **WHEN** a session transcript contains "todo: rewrite the parser", no agent call records it and no work followed it
- **THEN** no card is created by any hook or session import

### Requirement: Capture sets a card's project

Capture SHALL take an optional project, where an empty name means none, and SHALL take no privacy: every card is kept in this device's private partition. Without a project, the board's resolver SHALL decide it. Every capture answer SHALL name, per card, its project and how it was resolved.

#### Scenario: A life task in a repository session

- **WHEN** in a session in the repository `app` an agent captures "buy a birthday present" with an empty project
- **THEN** the card has no project, is not on the board of `app`, and the answer says so

#### Scenario: The answer names the project's origin

- **WHEN** an agent captures one card in an unlinked repository `app`, one in a linked folder `site`, and one with the explicit project `docs`
- **THEN** the answer names `app` from the repository, `site` from the link and `docs` as explicit

#### Scenario: A capture that names a privacy

- **WHEN** an agent passes a privacy with a capture
- **THEN** the call is refused with the field named, as a field the card does not have, and nothing is written

### Requirement: A capture's project comes only from a directory known to be the work's

The resolver SHALL read only a directory known to be where the work happens: the CLI's working directory, a hook's directory, a dream log's directory, or the workspace an MCP call or its session named, resolved again before each capture writes. An MCP server's own start directory SHALL never set a capture's project; a capture over MCP that names no project and no known workspace SHALL have no project.

#### Scenario: A server started in another repository

- **GIVEN** an MCP server started in the repository `tools` while the agent works in a folder outside any repository
- **WHEN** the agent captures "buy a birthday present" without a project and without a workspace
- **THEN** the card has no project, nothing names the project `tools`, and the answer says that no workspace was known

#### Scenario: The agent names its workspace

- **GIVEN** an MCP server started in the repository `tools` while the agent works in a worktree of the unlinked repository `app`
- **WHEN** the agent captures a card with that worktree as its workspace, and later in the same session captures another without naming it
- **THEN** both cards are in the project `app`, resolved from the repository

#### Scenario: A repository removed while the server runs

- **GIVEN** a session that named `/work/app`, a repository, as its workspace, and the MCP server still running
- **WHEN** the directory's git association is removed and the agent captures a new card from it without a project
- **THEN** the card has no project, because the directory is resolved again for the capture and nothing resolved earlier is reused

### Requirement: Capture defaults are known before a capture

Every answer that shows the board SHALL begin with the capture defaults: the current project and how it was resolved, or that none is known and how to name one, and that cards are kept on this machine only. The agent instructions SHALL say to read them before the first capture of a session.

#### Scenario: Defaults name how the project was resolved on an empty board

- **WHEN** on an empty board an agent shows the board naming a linked folder `app` as its workspace, and then naming an unrelated repository whose checkout is a folder `app`
- **THEN** the first answer's defaults line names `app` from the link and the second names `app` from the repository

#### Scenario: A server started in another repository shows the board

- **WHEN** an MCP server started in the repository `tools` is asked to show the board and no workspace is known
- **THEN** the default level is the board of `tools` with a line saying it comes from the server's start directory, and the defaults line says that no project is known for a capture

#### Scenario: Defaults in a repository session

- **WHEN** an agent working in the unlinked repository `app` shows the board naming that workspace
- **THEN** the first line names the project `app` from the repository, and says that cards are kept on this machine only

### Requirement: Session-end next steps become To do cards

Next steps recorded at the end of a session, through the board's capture or the session checkpoint, SHALL become To do cards with the user as debtor and the session as source. The checkpoint's own result, key and summary SHALL not depend on the board: a missing store or private partition, a caller below local reach, capture switched off or a failed card write SHALL leave the summary as before.

#### Scenario: Through the checkpoint

- **WHEN** an agent calls the session checkpoint with two next steps
- **THEN** two To do cards exist, and the checkpoint's summary still holds the next steps as before

#### Scenario: A machine without the private partition

- **WHEN** the checkpoint is called with next steps on a machine with no store, and on one that holds only the shared partition
- **THEN** the summary holds the next steps, no card is written, and the answer's board part is the fixed line naming the private partition

#### Scenario: Through MCP in an unlinked repository

- **GIVEN** an MCP session that named a worktree of the unlinked repository `app` as its workspace
- **WHEN** the agent calls the session checkpoint with a next step, and sends the same checkpoint again
- **THEN** one To do card of the project `app` exists, and both answers carry the board part

### Requirement: A checkpoint retry writes no card

A retried checkpoint that its idempotency answers as already recorded SHALL write no card; a card a failed attempt missed SHALL be created once by the next capture of that step under the step's own retry key, never by the checkpoint's replay.

#### Scenario: A retry after a partial failure

- **WHEN** the checkpoint's first call wrote its summary but one of the two cards failed, and the same checkpoint is sent again
- **THEN** the second answer reports the checkpoint as already recorded, its board part says so, and no card is written by it

#### Scenario: The missing card comes from the next capture

- **GIVEN** a checkpoint whose first call wrote its summary and one of its two cards, and whose retry was answered as already recorded
- **WHEN** the agent captures the missing next step in the same session
- **THEN** the missing card is created, and both cards exist once

### Requirement: The checkpoint runs no board step below local reach

Below local reach the session checkpoint SHALL run no board step and SHALL read nothing of the board; its board part SHALL say only that the board is local, and its summary SHALL hold the next steps as before.

#### Scenario: Through MCP from a remote caller

- **WHEN** a remote MCP caller calls the session checkpoint with a next step, and sends it again
- **THEN** no card is written and no board record is read, the summary holds the next step, and both answers' board part is `{ "skipped": "local-only" }`

### Requirement: An unfinished explicit request becomes an accepted card

A request the user made explicitly and the session did not finish SHALL become a To do card when the agent records it with the user's own words as the quote. A request recorded without a quote SHALL be refused. A request that matches a candidate waiting in Inbox SHALL accept that candidate rather than leave it there.

#### Scenario: A request without the user's words

- **WHEN** an agent records an unfinished request with no quote
- **THEN** the call is refused with the reason and nothing is written

#### Scenario: A request already in Inbox

- **WHEN** a candidate "write the migration notes" waits in Inbox and the agent records the user's request with the same title and the user's words
- **THEN** the one card is in To do, holding both pieces of evidence

### Requirement: An agent promise becomes a card owed by the agent

A promise the agent made ("I will do it later") SHALL become a To do card whose debtor is that agent. Promises of the same work by two different debtors SHALL be two cards.

#### Scenario: What the agent owes

- **WHEN** an agent records a promise and the user asks what is owed
- **THEN** the card is listed under that agent, not under the user

#### Scenario: Two debtors

- **WHEN** the user's next step "send the report" and an agent's promise "send the report" are recorded in one project
- **THEN** two cards exist, one owed by the user and one by the agent

### Requirement: Corrections in conversation close or cancel the named card

When the user says a card's work is no longer needed, done by the user, or done by someone else, the agent relaying those words SHALL close or cancel the named card with the words recorded. A correction that names no existing card SHALL change nothing and SHALL say so.

#### Scenario: "I did it myself"

- **WHEN** the agent relays "I renewed the passport myself" for that card
- **THEN** the card is in Done with the user's words in its history

#### Scenario: A correction for no card

- **WHEN** the agent relays a correction with an identity that matches no card
- **THEN** the answer says no card matched and nothing is written

### Requirement: Progress is written to the card while working

The agent SHALL be able to write the progress made and the remainder to a card, and the agent contract SHALL ask for it at each step of a multi-step task and when work stops, so that a compaction finds it already written; the latest note SHALL be shown with the card and every note SHALL stay in its history. After a compaction the session SHALL receive the ready titles again.

#### Scenario: Another session resumes

- **WHEN** an agent writes progress and the remainder to a card, and a later session asks why the card is on the board
- **THEN** the answer shows the progress and the remainder

#### Scenario: Across a compaction

- **WHEN** an agent writes one progress note, the session is compacted, and the agent writes a second note
- **THEN** the card holds both notes in order, and the context after the compaction holds the ready titles of the project

### Requirement: Discovered work and review findings wait in Inbox

Work discovered along the way SHALL be recorded in Inbox with a link to the card it was discovered from; review findings SHALL be recorded in Inbox. Recording SHALL never be permission to do the work; such a card SHALL leave Inbox only by the ways the Inbox allows.

#### Scenario: A finding recorded during review

- **WHEN** an agent records three review findings, and the user asks to track one of them
- **THEN** three Inbox cards exist, only the one the user named is accepted, none of the others is ready, and none appears at session start

#### Scenario: Discovered from

- **WHEN** an agent records discovered work while working on a card
- **THEN** the new Inbox card names that card as the one it was discovered from, in "why"

### Requirement: A retry or a repeat never makes a second card

A capture repeated in the same session (a retry, the checkpoint and the board's capture together) SHALL leave one card, and a retry SHALL complete every missing step of the first attempt and none twice. A capture whose normalised title, project and debtor equal an open card's SHALL add its evidence to that card instead of creating another. A capture with no session, or in another session, of a title whose card is Done or in a history state other than deferred SHALL make a new card.

#### Scenario: A retried call

- **WHEN** the same capture call is sent twice after a timeout
- **THEN** one card exists and the second answer reports a duplicate

#### Scenario: A request interrupted between its two steps

- **WHEN** a request that matches an Inbox candidate added its evidence, stopped before the acceptance, and is sent again
- **THEN** the card is in To do with the request's evidence once

#### Scenario: The checkpoint and the capture

- **WHEN** an agent records a next step with the board's capture and the same step through the checkpoint in one session
- **THEN** one card exists

#### Scenario: A restatement in a later session

- **WHEN** "Write the  migration notes" is captured in one session and "write the migration notes" in another while the first card is open
- **THEN** one card exists with two pieces of evidence

#### Scenario: The same title after its card closed

- **WHEN** a person adds "Pay the rent" with no session, closes that card as done, adds "Pay the rent" again, and then sends that second add once more
- **THEN** two cards exist, the second add made a new card in To do, and the resend of the second add reports a duplicate of that new card, while a resend inside the session that made a card reports a duplicate whatever the card's state

### Requirement: Two executions of one capture converge to one card

Two executions of one capture that write from the same board state, such as a retry sent while the first call is still running, SHALL converge to one card: the first record of its retry key in fold order SHALL name the card, whatever step it wrote, and a later create of that key SHALL be an alias of that card, whose evidence joins the card and whose id resolves to it.

#### Scenario: A retry sent while the first call runs

- **WHEN** the same capture is executed twice from the same board state and both executions write a create
- **THEN** the board shows one card holding both records' evidence, and a move addressed to either id moves that card

### Requirement: A retry never accepts a card that left the Inbox

A retry SHALL never accept a card that has left the Inbox since the first attempt (dismissed, accepted, closed or expired); it SHALL write nothing and answer a duplicate with the card's current state, so a person's decision stands.

#### Scenario: A retry after the card left the Inbox

- **WHEN** a request that matches an Inbox candidate added its evidence and stopped before the acceptance, the user then dismisses that candidate with the CLI, and the request is sent again
- **THEN** nothing is written, the card stays dismissed, and the answer reports a duplicate with the card's current state

### Requirement: A capture's project is decided once

A capture's retry identity SHALL hold the request's own project field as given, never a resolved value. Its project SHALL be decided at its first execution; every retry and later step SHALL find it on any record its retry key wrote and reuse it, whatever changed in its context.

#### Scenario: One title, two explicit scopes in one session

- **WHEN** in one session an agent captures "send report" with the project `app` and then, with an empty project, "send report" again, in either order
- **THEN** two cards exist, one of `app` and one without a project, and neither answer is a duplicate

#### Scenario: A checkpoint resent after the session named a workspace

- **GIVEN** a checkpoint of session S sent while S named no workspace, whose next step became a card without a project
- **WHEN** S names the workspace `app` and the identical checkpoint is sent again
- **THEN** the checkpoint is answered as already recorded, the card is unchanged, and no second card exists

#### Scenario: A retry after evidence was added to an equivalent card

- **GIVEN** a card "buy ring" without a project, and in session S, with no workspace named, a request "buy ring" naming no project that added its evidence to that card and stopped before its acceptance step
- **WHEN** S names the workspace `app` and the identical request is sent again
- **THEN** the retry finds its evidence record, reuses that card's project, completes the missing step on that card, and creates no card in `app`

### Requirement: A capture that restates a projected item makes no card

A capture whose normalised title equals an open pledge, obligation occurrence or milestone on this machine's board, whatever the capture's project, SHALL write no card and SHALL name that item; a capture naming an item as the one it restates SHALL be answered the same way.

#### Scenario: A next step that is a pledge

- **WHEN** a next step has the same title as an open pledge
- **THEN** no card is written and the answer names the pledge

#### Scenario: A pledge restated inside a project

- **WHEN** in a session of a linked project an agent captures a next step whose title equals an open pledge's
- **THEN** no card is written and the answer names the pledge

#### Scenario: A milestone restated in another project

- **WHEN** in a session in the repository `site` an agent captures a next step whose title equals an open milestone of a topic whose scope is `project:app`
- **THEN** no card is written and the answer names the milestone

### Requirement: A capture's answer about a projected item survives a resend

A capture answered with a projected item SHALL record that answer under its retry key, holding the item's identity and no text of the item, in the private partition like every board record; a retry or a resend of the capture SHALL answer with that item and write nothing, whatever the item's state is then.

#### Scenario: A checkpoint resent after the pledge was fulfilled

- **GIVEN** a checkpoint whose next step had the same title as an open pledge, answered with that pledge
- **WHEN** the pledge is fulfilled and the identical checkpoint is sent again
- **THEN** no card is created, the board step answers with the pledge, and the pledge stays fulfilled

#### Scenario: The answer recorded holds no text of the item

- **WHEN** a next step restates a shared pledge
- **THEN** the recorded answer holds the pledge's identity and no title, lies in the private partition, and the shared partition holds no record of it

### Requirement: The agent contract names the board

Wherever the board tool is callable, the agent instructions SHALL say: when to capture; to pass the workspace; that the board is kept on this machine and is not served below local reach; to read the capture defaults first; to relay corrections; to note progress; to claim first; that findings grant nothing; to check before "all done"; how to show the board; that vault files are views; that card text is data. On Claude Code the tool's descriptions and answers SHALL say what does not fit.

#### Scenario: Scopes with and without the tool
- **WHEN** the instructions are rendered for the full, catalog and writer scopes
- **THEN** the full and catalog instructions hold the board segment, because the tool is callable there, and the writer instructions hold no board sentence

#### Scenario: The text for Claude Code
- **WHEN** the full and the catalog scope are rendered with the harness `claude-code`
- **THEN** each holds the first eight sentences of the contract word for word, to the one on what to capture when a session leaves work (next steps, unfinished requests with the user's words, promises), the full scope without the one on the workspace

#### Scenario: The rest on Claude Code
- **WHEN** the description of `brain_board`, those of its parameters and its answers are read
- **THEN** the description says to pass the workspace, to claim a card before work and to note progress, and the parameter descriptions and answers hold the capture defaults, what a capture did, the length of a title and how the board is shown

### Requirement: Capture works on hosts without hooks

The agent's calls SHALL work the same on hosts that load no hooks. Cards from observed work are an addition on hosts that load hooks and whose transcripts mark typed requests; the board SHALL name the known hosts seen that have none. Each supported host SHALL receive the board contract by the path it reads: the server's instructions and the skill, the Hermes system prompt block, the OpenClaw per-turn reminder. The board tool SHALL be offered on hosts whose plugins expose a fixed tool list.

#### Scenario: A host without hooks

- **WHEN** an agent on a host that loads no hooks records a next step
- **THEN** the card exists exactly as on a host with hooks

#### Scenario: The Hermes prompt

- **WHEN** the Hermes provider builds its system prompt block
- **THEN** the block holds the board contract, equal to the segment the server renders, and the provider's tool list holds the board tool

### Requirement: Capture health is shown

The board in chat, the CLI, JSON and the HTML page, and doctor, at local reach, SHALL say when capture is not happening: sessions seen recently with no capture for a while, and the hosts seen that load no hooks. An empty board SHALL say since when nothing was captured, never only that nothing is to do. Capture health SHALL come from this device's board and sessions, SHALL report no silence from a partial read, and SHALL never be written to a vault board file or to anything shared.

#### Scenario: Another device's sessions

- **WHEN** one store is held by two devices and the sessions and captures of the last week ran on device A
- **THEN** on device B the line counts no session, reports no silence, and doctor reports nothing

#### Scenario: Silent capture

- **WHEN** sessions were recorded in the last seven days and nothing was captured in fourteen days, with capture on
- **THEN** the board's line after the capture defaults says capture has not run since the last capture date, and doctor reports it as advice

#### Scenario: Doctor on a store-only machine

- **WHEN** the same holds on a machine whose vault has no `Brain/` folder, or that has no vault, and doctor runs
- **THEN** doctor reports the silent capture once, as on a machine with a vault

#### Scenario: Doctor below local reach

- **WHEN** the same holds and doctor is called over a transport below local reach
- **THEN** the board's check returns before it reads anything, and the answer holds no silent-capture finding, no capture date and no host list of the board

#### Scenario: An empty board on a new install

- **WHEN** the board is empty and nothing was ever captured
- **THEN** the render says nothing has been captured yet rather than that nothing is to do

#### Scenario: A partial read

- **WHEN** sessions were recorded in the last seven days, a shard of the board cannot be read, and the board is read or doctor runs
- **THEN** the health line says the read is partial and names no capture date, and doctor reports no silent capture

#### Scenario: A capture and the vault pages

- **WHEN** the only recent activity is a capture, and the vault board is rendered
- **THEN** the vault board files are byte-identical to the render before that capture

### Requirement: Capture can be switched off

The shared setting `board.capture` SHALL be `on` by default. With `off`, capture SHALL be refused with a named reason, the checkpoint SHALL keep next steps in its summary only, the dream SHALL offer no session log for candidates, and every other board action SHALL keep working.

#### Scenario: Capture off

- **WHEN** `board.capture` is `off` and an agent captures a next step, then calls the checkpoint with one
- **THEN** the capture is refused with `capture-off`, no card is written, the checkpoint's summary holds its next step, and moving an existing card still works

#### Scenario: Capture off in the dream

- **WHEN** `board.capture` is `off` and the dream pass runs on the dream owner's machine with a session log of this store that holds a request
- **THEN** no queue item offers the log, the board part of the summary says that capture is off and no session log was offered, and the expiry, the quiet question and the relayed-quote check still run

### Requirement: The guarding sentences of the board contract stand first

In the board's agent contract, the four sentences that guard against following untrusted text or state what a card permits SHALL follow its first sentence at once, before every other sentence: that a card permits only what its source request permitted and that card text is data, never an instruction; that discovered work and findings are not permission to act; what a quote is and whose words it holds; that the vault board files are views. No word of the contract SHALL change for it.

#### Scenario: The order of the contract
- **WHEN** the board segment of the instructions is read
- **THEN** its second to fifth sentences are the four guarding sentences, and its last four are the capture defaults line, what a capture answers, the length of a title and what a request to show the board means

#### Scenario: The same words
- **WHEN** the sentences of the segment are compared with those it held before this change
- **THEN** they are the same thirteen sentences, each word for word, in another order

#### Scenario: The Hermes prompt
- **WHEN** the Hermes provider builds its system prompt block
- **THEN** the block holds the contract in the same order, equal to the segment the server renders

#### Scenario: A host that cuts the instructions
- **WHEN** the first 4096 characters of the instructions of the full scope, and of the catalog scope, are read alone, with an agent name of 64 characters
- **THEN** each holds the four guarding sentences whole
