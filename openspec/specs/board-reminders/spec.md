# board-reminders Specification

## Purpose

The board without a request, on the machine that holds it and at local reach only: a few ready titles when a session starts in a project, board sections in the today and weekly briefs, and due-soon triggers capped per day for projected items, without ever putting board content into anything shared or into an answer served below local reach.

## Requirements

### Requirement: Session start shows up to three ready titles

When a session starts in a project (linked, or resolved from its git repository by the board's resolver) on a machine that holds the board, the agent SHALL receive at most the configured number (three by default, zero switches it off) of ready items of that project from this device's board, cards included, as titles only, fenced as untrusted content, inside the injection budget, and again after a compaction. No project, nothing ready or a spent budget share SHALL add nothing.

#### Scenario: Three of eight

- **WHEN** a session starts in a project with eight ready cards
- **THEN** the session-start text holds a fenced block with three titles and nothing else of the cards

#### Scenario: No project

- **WHEN** a session starts in a folder outside any repository and any linked directory, while ready cards without a project exist
- **THEN** no board block is added, since there is no current project

#### Scenario: An unlinked repository

- **WHEN** a session starts in a worktree of the unlinked repository `app`, which has two ready cards of `app` and one ready card without a project
- **THEN** the session-start text holds a fenced block with the two titles of `app` only

#### Scenario: Inbox is never injected

- **WHEN** the project has Inbox candidates and no ready items
- **THEN** no board block is added

#### Scenario: The budget is spent

- **WHEN** topic heads and pinned context fill their share of the budget, fences included
- **THEN** no board block is added and the topic heads and pinned context are unchanged

### Requirement: The board is injected only at local reach

The board block, the dream digest's board questions and the board notices SHALL be injected only to a reader at local reach: at session start, which a local hook performs, and in the initialize instructions of a local transport, on Claude Code the writer server's. The initialize instructions of a transport below local reach SHALL hold no card, no question, trigger or warning about one and no digest announcement caused by one. A machine that holds no board SHALL inject nothing about it.

#### Scenario: A quiet card at session start
- **WHEN** a card of the project has a quiet question pending and a session starts in that project
- **THEN** the session-start notice names the pending board question as the digest notice does, once a day

#### Scenario: The initialize instructions of a remote transport
- **WHEN** a card has a quiet question pending and a client initializes a session over a transport below local reach
- **THEN** the instructions hold no digest announcement caused by it and nothing about the card

#### Scenario: The initialize instructions of a local transport
- **WHEN** the same card's question is pending and a client initializes a session over a local transport
- **THEN** the instructions announce the pending digest as session start does, on Claude Code those of the writer server alone

### Requirement: Board content stays out of shared and remote answers

A board section SHALL be added only to an answer for a caller at local reach, after anything that answer persists or shares is built: the weekly synthesis SHALL add it after the week's report snapshot is taken, so no card enters the stored snapshot. The briefs and the full digest SHALL carry no board section below local reach. The morning brief's page-writing callers (the profile document, idea discovery) SHALL get none. No trigger SHALL name a card.

#### Scenario: The weekly report snapshot

- **WHEN** report snapshots are on, four cards were closed in the week, and the local user reads the weekly brief
- **THEN** the answer's board part counts and lists the four, and the stored weekly report snapshot of that week holds no card identity, title or count and no board key

#### Scenario: Briefs and the digest below local reach

- **WHEN** a card has a quiet question pending and is due tomorrow, and a caller below local reach reads the today brief, the morning brief, the weekly brief and the full digest
- **THEN** none of these answers holds a board section, the card, its question or a count of cards, and the local user reading the same briefs sees the card and its question

#### Scenario: The profile document and idea discovery

- **WHEN** a card is ready and due tomorrow, and the profile document and idea discovery run
- **THEN** neither the profile document nor idea discovery holds the card's title or any board section

### Requirement: The digest holds board questions in its Markdown form only

The full digest SHALL hold the board's quiet questions in its Markdown form only, for a caller at local reach, and never in its JSON form, which is the form a digest report snapshot stores.

#### Scenario: The digest report snapshot

- **WHEN** report snapshots are on, two cards have quiet questions pending, and the local user reads the full digest
- **THEN** the Markdown answer holds both questions, while the digest in JSON form and the stored digest report snapshot of that day hold no board question, card identity, title or count, and the snapshot is byte-identical with and without the quiet cards

### Requirement: The today brief shows overdue and upcoming items

The today brief at local reach, in chat and in the CLI text and JSON, SHALL include a board section listing overdue items and items due within the due-soon days (three by default), with the ready and Inbox counts; pledges SHALL be present in the JSON as well as the text; Inbox candidates SHALL be counted, never listed. When the section lists a card, it SHALL end with one fixed line saying that cards raise no reminder and are shown there instead.

#### Scenario: Today in JSON

- **WHEN** `o2b brain today --json` runs with one overdue card and one pledge due tomorrow
- **THEN** the JSON has a board key listing both by identity

#### Scenario: The edge of the window

- **WHEN** one item is due in exactly the due-soon days and another one day later
- **THEN** chat, CLI text and JSON list the first and not the second

#### Scenario: An overdue card

- **WHEN** a card without a project is overdue
- **THEN** the local today brief lists it and ends its board section with the line that cards raise no reminder and are shown there instead

### Requirement: The weekly brief shows what moved

The weekly brief at local reach SHALL include what was opened, closed and moved on the board in its window, by column, completions of projected items routed through the board included, and nothing from outside the window.

#### Scenario: A week of work

- **WHEN** the weekly brief covers a week in which four cards were closed and one pledge was completed through the board
- **THEN** its board part counts five completed and lists their identities

### Requirement: A due-soon item raises a trigger, capped per day

The dream pass SHALL raise a trigger for each projected item (pledge, obligation occurrence, milestone) overdue or due within the due-soon days whose own page or topic the view's rule for private content admits, at most once per item and due date and at most the daily cap (three by default) per UTC day. A trigger SHALL hold only the item's identity, title, due date and project from its own record, never a board record. A card SHALL raise no trigger.

#### Scenario: Ten items due tomorrow

- **WHEN** ten pledges are due tomorrow and the cap is three
- **THEN** three triggers are created that day and the others wait for later days

#### Scenario: Two passes on one day

- **WHEN** the pass runs twice on one day with different items due
- **THEN** no more than three triggers are created that day in total

#### Scenario: Not again after the cooldown

- **WHEN** a trigger for an item and due date was acted on, the cooldown passed, and the item is still overdue
- **THEN** no second trigger is created for that item and due date

#### Scenario: A card

- **WHEN** a card is overdue and a pledge placed in Doing on the board is due tomorrow
- **THEN** no trigger is created for the card, the pledge's trigger holds its own title and due date and nothing of the placement

#### Scenario: A private pledge

- **WHEN** a pledge whose entry the view's lane rule leaves out is due tomorrow
- **THEN** no trigger is created for it, and the local today brief lists it
