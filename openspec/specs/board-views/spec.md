# board-views Specification

## Purpose

The board on request, in chat and in the CLI, on the machine that holds it and at local reach only: one projection behind every surface, board levels (common, project, no project, topic), the ready list, slices, the reason a card is there, management with exact identities, project and portfolio views, a snapshot export, a check before declaring work done, the one refusal every entry point gives below local reach, and the answer of a machine that holds no board.

## Requirements

### Requirement: One projection behind every surface

Every surface that shows the board (chat, CLI text and JSON, the HTML page, the session-start block, the briefs at local reach) SHALL read it from one projection of this device's board computed at read time, so all show the same items, identities and columns at one moment; the vault board files SHALL use that projection under the view's rule for private content. JSON and HTML SHALL carry every item; the text and the vault board a capped subset with counts of what they left out.

#### Scenario: Text and JSON agree

- **WHEN** `o2b brain board` and `o2b brain board --json` are run one after the other on an unchanged store with sixty items in one column
- **THEN** the JSON lists all sixty, the text lists the first twenty and says forty more are hidden, and every identity the text lists is in the JSON in the same column, pledges and obligations included

### Requirement: The board as text

Showing the board as text SHALL list each column with its items, each with identity, title, project, topic and the facts that apply (due, overdue, waiting for, looks done, conflict, claims), cap long columns with a count of what is hidden and how to see it, and start with the capture defaults line, then the capture-health line and the time it was computed.

#### Scenario: A long column

- **WHEN** To do holds sixty items
- **THEN** twenty are listed and the column says forty more are hidden and how to see them

### Requirement: What should I do next

Asking what to do next SHALL return the first five ready items of the current project, or of the whole common board when there is no current project, in ready order.

#### Scenario: Next in a project

- **WHEN** the current project has eight ready items and two are overdue, and another project has an item overdue for longer
- **THEN** five items of the current project are returned, its two overdue first

#### Scenario: No project

- **WHEN** the caller is in no project
- **THEN** the five come from the whole common board

### Requirement: Board levels

The board SHALL be shown at four levels: the common board, a project's board, the "no project" board and a topic's board, which holds the topic's cards of any project and of none and its milestones. Without a level named, a call with a current project SHALL show that project's board with one line counting the items elsewhere, and a call without one the common board.

#### Scenario: In a project

- **WHEN** the user asks for the board in a session in project A, while project B has three open items and the user has two items without a project
- **THEN** the answer is project A's board and one line saying five more items are elsewhere

#### Scenario: A topic's board across projects

- **GIVEN** a topic holding a card of project A, a card of project B and a card without a project, and an open milestone
- **WHEN** the user asks for the board of that topic in a session in project A
- **THEN** the answer holds all three cards and the milestone by column, and nothing of other topics

#### Scenario: The "no project" board

- **WHEN** the local user asks for the "no project" board
- **THEN** the answer holds the cards and the projected items without a project, pledges and obligations included, and no item of any project

### Requirement: A project board names its key and how projects are named

The header of a project's board SHALL name the project key, how its visible cards got it, and that a project is named by its directory's key, so two directories with one name are one project.

#### Scenario: A project board names how its cards got the project

- **WHEN** the board of the unlinked repository project `app` is shown
- **THEN** its header names the project `app`, that its cards got it from the git repository, and that a project is named by its directory's key, so directories with one name are one project

### Requirement: Project and portfolio views

The board SHALL offer a project view that groups a project's items by whatever topic each item has, a `personal` topic included and items without a topic last, and a portfolio view that gives, for every project and for "no project", the counts in To do, Doing, Waiting and Inbox and the overdue count, each counted from the items of this device's board.

#### Scenario: Portfolio rows

- **WHEN** the local user asks for the portfolio while project `app` has two cards in To do and one overdue, and three cards and one pledge have no project
- **THEN** the `app` row counts two in To do and one overdue, and the "no project" row counts the three cards and the pledge

### Requirement: Ready-made slices

The board SHALL offer the slices: what is owed and to whom (pledges by counterparty, cards owed by each agent), what waits on the user (Waiting items whose ball is with the user), what is stuck (waiting, in conflict even when the card ended in a history state, overdue, quiet), what changed in the last seven days (opened, moved, closed, and completions of projected items), and what was done in the done window.

#### Scenario: What changed this week

- **WHEN** three cards were opened, two moved, one closed and one pledge completed through the board in the last seven days
- **THEN** the changed slice lists those seven changes with their identities

#### Scenario: Waiting on me

- **WHEN** one Waiting card waits for the user's approval and another for a delivery
- **THEN** the waiting-on-me slice lists the first only, with its condition

#### Scenario: Stuck

- **WHEN** one card is quiet, one is overdue, and one ended cancelled in a conflict with a done
- **THEN** the stuck slice lists all three with the reason for each

### Requirement: Why is this on the board

Asking why an item is on the board SHALL return its source pointer, its evidence quotes with each one's role, session and whether it was checked, and its history with authority, agent, reason and whether each record was applied or refused; for a projected item, the record it comes from and the rule that put it in its column.

#### Scenario: Why for an obligation

- **WHEN** why is asked for an obligation occurrence in To do
- **THEN** the answer names the obligation, its cadence, the due date, the completions on its page and that it is shown because it is within the lead days

#### Scenario: Why for a native card

- **WHEN** why is asked for a card with one relayed quote and one checked quote
- **THEN** the answer shows both quotes, marks which was checked against a transcript, and lists every record of its history

### Requirement: Management from chat names the identities it changed

Accepting, dismissing, merging, moving, closing, reopening, deferring, editing, claiming, releasing, acknowledging and undoing SHALL be possible from chat through the agent, and every answer SHALL name the exact identities it changed with each one's column before and after, or say that nothing changed. A short identity that matches more than one item of the board SHALL be refused with those matches listed.

#### Scenario: A merge answer

- **WHEN** the user asks to merge two candidates and the agent does it
- **THEN** the answer names the merged card, the card it went into, and both columns before and after

#### Scenario: An ambiguous short identity

- **WHEN** a short identity matches two cards
- **THEN** nothing changes and the answer lists both

#### Scenario: Nothing to change

- **WHEN** a card in Doing is moved to Doing
- **THEN** the answer says nothing changed and no record is written

### Requirement: A server older than the install refuses board calls

An MCP server that outlived its install SHALL refuse every board call, reads included, with the message to restart the agent session, and SHALL write nothing.

#### Scenario: A server older than the install

- **WHEN** Open Second Brain was updated while an agent session's MCP server kept running, and the agent calls the board tool to show or to move a card
- **THEN** the call is refused with the message to restart the agent session, and nothing is written

### Requirement: The CLI verb offers every chat action

`o2b brain board` SHALL show the board and offer every action of the chat tool (show, open, why, export, check, capture, accept, dismiss, move, close, reopen, defer, edit, merge, claim, release, note, ack, undo) with human authority, and every subcommand SHALL accept `--json`, which SHALL print the same answer the text is rendered from.

#### Scenario: Human authority from the CLI

- **WHEN** the user accepts a candidate with `o2b brain board accept <id>`
- **THEN** the card is in To do and its history shows human authority

#### Scenario: Every action

- **WHEN** each action is run once with `--json` on a prepared store
- **THEN** each prints the answer object its text is rendered from, and the identities in the two agree

### Requirement: A snapshot export

Any slice SHALL be exportable as text, JSON or CSV from the same projection, at local reach only, with every item of the slice and no option that includes or leaves out private items, since every board record is private. Only the CLI SHALL write an export to a path, under the rules of the other exports; the chat tool SHALL return it in its answer only, saying the export holds this machine's private board. CSV fields SHALL be quoted so commas, quotes and line breaks survive.

#### Scenario: A CSV export

- **WHEN** the user exports the stuck slice as CSV with five items in it, cards and a pledge
- **THEN** the file holds the five items with fixed columns, and the command says the export holds this machine's private board
- **AND** a secret-shaped string in a card title is redacted in the file, as in every other export of the product

#### Scenario: A field with a comma, a quote and a line break

- **WHEN** a title holds `a, "b"` and a line break and is exported as CSV
- **THEN** a CSV reader gets the title back unchanged

#### Scenario: No private option

- **WHEN** an export is asked with an option to include or leave out private items
- **THEN** the call is refused as an unknown option and nothing is exported

### Requirement: A check before all done

Before saying everything is done, the agent SHALL be able to list the open cards of its task: cards whose source session shares its session's lineage, cards it claimed or noted in that lineage (by the session its claim or note records), and their open children. The check SHALL answer whether any is open, SHALL never close or move anything, and a card it lists stays open until closed under the transition rules.

#### Scenario: A check with an open card

- **WHEN** an agent runs the check and one card it captured is still in Doing
- **THEN** the check answers that work is open, lists the card with its column, and the card is still in Doing afterwards

#### Scenario: A handed-over card

- **WHEN** a new session claims a card captured in an earlier session, adds a child, and runs the check
- **THEN** the card and its open child are listed

#### Scenario: A claim made in another lineage

- **WHEN** an agent claimed a card in a session of another lineage, the claim recording that session, and runs the check in its current session
- **THEN** the card is not listed for that claim

#### Scenario: A claim with no session

- **WHEN** an agent claimed a card through a caller with no session id, so the claim records no session, and runs the check
- **THEN** the claim counts for any lineage: the card is listed, and the check says that its claim names no session

### Requirement: Another agent on this machine reads the same board

Cards SHALL be kept in the store of the machine that holds the board, so that another agent or a later session on that machine reads the same cards, claims and notes and continues the work. A second machine SHALL not show them: its board folds only its own device's records, and a card record that arrives there through the private partition's sync SHALL be left alone.

#### Scenario: A handoff between sessions

- **WHEN** an agent writes progress to a card and claims it, and a later session of another agent on the same machine shows the board
- **THEN** that agent reads the card with that progress and the first agent's claim

#### Scenario: A second machine that holds the private partition

- **WHEN** the private partition syncs a card record of the first machine to a second machine of the owner, and the board is shown there
- **THEN** the card is not on the second machine's board, is not counted, and cannot be moved there by its identity

### Requirement: Every board entry point refuses below local reach

Every action of the board tool, and any other board entry point a server offers, called below local reach SHALL be refused with one fixed line, `BOARD_LOCAL_REACH_ONLY` ("brain_board: the board is served at local reach only"), an invalid-parameters error decided from the transport's reach before anything is read or written. The CLI, hooks and a loopback transport are local. The checkpoint below local reach SHALL run no board step and answer `board` as `{ "skipped": "local-only" }`.

#### Scenario: A remote show

- **WHEN** a caller below local reach shows the board while the board holds cards
- **THEN** the answer is the fixed line, it names no card, count or local path, and nothing is opened or rendered

#### Scenario: A remote capture

- **WHEN** a caller below local reach captures an item
- **THEN** the answer is the fixed line and no record of any stream is written

#### Scenario: A remote export

- **WHEN** a caller below local reach asks for an export with a destination
- **THEN** the answer is the fixed line, nothing is written on the host and no item is in the answer

#### Scenario: The same answer with and without cards

- **WHEN** a caller below local reach asks "why" for a short identity of a card, and then for one that matches nothing
- **THEN** both answers are the same fixed line

### Requirement: A machine without the private partition has no board

On a machine that does not hold the store's `private` partition, or has no store, every board entry point SHALL answer one fixed line, `BOARD_NEEDS_PRIVATE` ("brain_board: the board lives in this machine's private partition, which this machine does not hold"), before it reads anything, and write nothing; the session-start block and the briefs SHALL leave the board out silently. Pledges, obligations and milestones SHALL keep their own tools, unchanged.

#### Scenario: The CLI on a shared-only machine

- **WHEN** `o2b brain board` runs on a machine that holds only the shared partition
- **THEN** it prints the fixed line, exits with an error and writes nothing

#### Scenario: The tool and the checkpoint without a store

- **WHEN** a local agent on a machine with no store shows the board and then sends a checkpoint with next steps
- **THEN** the board answer is the fixed line, the checkpoint completes as before with the fixed line in its `board` field, and no card exists

#### Scenario: Session start and briefs

- **WHEN** a session starts in a project on a machine that holds only the shared partition, and the today brief is read there
- **THEN** no board block is injected, the today brief has no board section, and neither names the board

#### Scenario: Pledges keep their tool

- **WHEN** an open pledge exists and the board is refused on that machine
- **THEN** the pledge tool still lists and fulfils the pledge
