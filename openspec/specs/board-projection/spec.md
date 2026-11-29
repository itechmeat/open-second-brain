# board-projection Specification

## Purpose

How the board is computed: which existing records appear in which column, how each item is identified, what this machine's board reads, what "ready" means, and how deferral, waits, deadline collisions and "looks done" behave, with completion always going through the record that owns it, once.

## Requirements

### Requirement: The board is computed from the records, not stored

The board SHALL be computed on every read from this device's cards, open pledges, obligation occurrences, and open topic milestones. No snapshot of the board SHALL be stored, and no card SHALL ever be stored for a pledge, an obligation or a milestone. A read that could not read a source SHALL say which, and SHALL not be taken as proof that an item is gone.

#### Scenario: A pledge fulfilled elsewhere

- **WHEN** a pledge shown in To do is fulfilled through its own tool and the board is read again
- **THEN** the pledge is in Done on that read, with no board write in between

#### Scenario: No twin card

- **WHEN** a pledge is shown, moved to Doing, and completed through the board
- **THEN** the store holds no card record with the pledge's title, due date or completion, and the pledge itself is fulfilled

#### Scenario: Something placed and then completed outside the board

- **WHEN** an obligation occurrence is placed in Doing and then completed through the obligation's own command
- **THEN** the occurrence is in Done and its placement no longer shows it in Doing

### Requirement: The board's reader refuses below local reach

The board's reader and its session check SHALL refuse inside a caller's scope below local reach before any read, as its writer does, whichever surface reached them.

#### Scenario: A read inside a scope below local reach

- **WHEN** a surface that does not apply the tool's own refusal, such as a hook, reaches the board's reader, a show, a why, an export or the session check inside a caller's scope below local reach
- **THEN** each answers that the board is served at local reach only, and nothing is read

### Requirement: The board is read at local reach and says when it is partial

The board SHALL be computed only at local reach, from this device's board records, the pledges, the obligations and the milestones of active topics (private ones included), and SHALL derive every value (collisions, counts, the portfolio, capture health) from those items only; another device's board record SHALL change nothing. A source read that is not whole (an unreadable shard, an unlisted pledge folder, a lane fold that may miss a record) SHALL make the answer partial, naming the sources.

#### Scenario: Private pledges and milestones on the local board

- **WHEN** a pledge whose page only the local reach can read, a milestone of a private topic and a milestone added privately to a shared topic are open, and the local user shows the board and places the second milestone in Doing
- **THEN** all three are on the board, and the placement is in the private partition

#### Scenario: A card of another device changes nothing

- **GIVEN** a card due tomorrow that another device wrote, which arrived through the private partition's sync, and a pledge of the same debtor due tomorrow
- **WHEN** the local user reads the board, its slices and its portfolio
- **THEN** the other device's card is neither listed, counted nor named in the pledge's collision note

#### Scenario: A lane fold that may miss a record

- **WHEN** a shard of the lane records cannot be read on that machine and the board is read
- **THEN** the answer says that it is partial and names the lane records as the source

### Requirement: Project and topic are independent

Every item SHALL have an optional project, which decides the project board it is on, and an optional topic, which decides the topic board; neither SHALL imply the other. Pledges and obligations, which have no project, SHALL be on the common board and the "no project" board and on no project board.

#### Scenario: A pledge on the boards

- **WHEN** a pledge exists and the user looks at a project's board, the "no project" board and the common board
- **THEN** the pledge is on the common board and the "no project" board, and not on the project's board

#### Scenario: A topic's cards of several projects

- **GIVEN** a topic with a card of the project `app`, a card of the project `site` and a card without a project
- **WHEN** the topic's board, the board of `app` and the "no project" board are shown
- **THEN** the topic's board holds all three cards, the board of `app` holds only its card, and the "no project" board holds only the card without a project

### Requirement: A topic's scope decides only the project of its milestones

A topic's scope SHALL decide only the project of that topic's milestones. A `personal` scope SHALL not mean that an item has no topic, and SHALL not change a card's project.

#### Scenario: A card on a personal topic

- **GIVEN** a topic whose scope is `personal`, and a card of the project `app` whose topic it is
- **WHEN** the local user shows the board of `app` and the topic's board
- **THEN** the card is on both, with the project `app` and that topic

### Requirement: A milestone carries no project of its own

A milestone SHALL be on the common board and on its topic's board. A topic has one scope: when it is `project:<name>`, the milestone SHALL also be on the board of that project and on no other project board; when it is `personal`, the milestone SHALL have no project and SHALL be on the "no project" board and on no project board.

#### Scenario: A personal topic whose records span projects

- **GIVEN** a topic whose scope is `personal` because its records name the projects `app` and `site`, with an open milestone
- **WHEN** the boards of `app` and `site`, the "no project" board, the topic's board and the common board are shown
- **THEN** the milestone is on the topic's board, the common board and the "no project" board, and on neither project board

#### Scenario: A topic whose scope is a project

- **GIVEN** a topic whose scope is `project:app`, with an open milestone
- **WHEN** the boards of `app` and `site` are shown
- **THEN** the milestone is on the board of `app` and not on the board of `site`

#### Scenario: A personal topic of records without a project

- **WHEN** a topic's scope is `personal`, its records name no project, and it has an open milestone
- **THEN** the milestone is on the common board, the "no project" board and the topic's board

### Requirement: A pledge appears as itself

An open pledge SHALL appear in To do with its due date and with overdue computed on read; a fulfilled pledge SHALL appear in Done for the done window and then leave the board; an archived pledge SHALL not appear.

#### Scenario: An overdue pledge

- **WHEN** a pledge was due yesterday and is not fulfilled
- **THEN** it is in To do marked overdue by one day

### Requirement: An obligation occurrence appears before it is due and returns after completion

Each obligation SHALL contribute its next occurrence, identified by its due date, to To do from the lead days before that date onwards, with overdue computed on read. The obligation's latest completed occurrence SHALL appear in Done for the done window under the identity of the occurrence it completed, even when it was completed after its due date; earlier completions SHALL be listed by "why", not as rows. The following occurrence SHALL appear when its own lead date arrives.

#### Scenario: Within the lead window

- **WHEN** an obligation is due in five days and the lead is seven days
- **THEN** its occurrence is in To do

#### Scenario: Outside the lead window

- **WHEN** an obligation is due in twenty days and the lead is seven days
- **THEN** it is not on the board

#### Scenario: Completed late

- **WHEN** a weekly occurrence due on the 10th is completed on the 13th through the board
- **THEN** Done shows the occurrence of the 10th, and the next occurrence is not shown until its own lead date

#### Scenario: Two completions inside the done window

- **WHEN** a daily obligation was completed yesterday and today
- **THEN** Done shows one row for it, today's occurrence, and "why" lists both completions

### Requirement: A topic milestone appears as itself

An open milestone of an active topic SHALL appear in To do; of a waiting or blocked topic in Waiting with that status as its condition; of an on-hold topic as deferred history; a done milestone SHALL appear in Done for the done window; milestones of done or closed topics SHALL not appear. A milestone SHALL be identified by the topic that holds it, so that two milestones with one item id on merged topics stay two items.

#### Scenario: A blocked topic

- **WHEN** a topic is blocked and has an open milestone
- **THEN** the milestone is in Waiting with the condition "topic blocked"

#### Scenario: Two merged topics with the same item id

- **WHEN** two topics that each hold a milestone with the same item id are merged and one of the two is completed through the board
- **THEN** both appear as two items before, and only the one completed is in Done after

### Requirement: Completing a projected item goes through its own record, once

Done on a pledge SHALL fulfil it; done on an obligation occurrence SHALL complete the obligation only when, under the obligation's own write lock, its next due date still equals that occurrence; done on a milestone SHALL write the topic's own completion under the topic's rules. An item already completed SHALL be answered as already done with nothing written, whether it was completed by the board, its own command, a concurrent caller or another machine through the item's own tool.

#### Scenario: Two callers at once

- **WHEN** two callers send done for the same obligation occurrence at the same moment
- **THEN** the obligation is completed once, its next due date advances one period, its completion list gains one date, and one of the answers is already done

#### Scenario: Completed through its own command first

- **WHEN** an occurrence is completed with the obligation's own command and done is then sent for it on the board
- **THEN** the board answers already done and the obligation does not advance again

#### Scenario: Two machines apart

- **WHEN** two machines complete the same occurrence while apart, and their stores meet by sync
- **THEN** the obligation shows one completion of that occurrence and one period advanced

#### Scenario: A pledge already fulfilled

- **WHEN** done is sent for a pledge that is already fulfilled
- **THEN** the answer is already done and nothing is written

### Requirement: The grounds of a board completion stay on the board

After a projected item's own completion is written, the board SHALL write one private record naming the item, the actor and the evidence or the user's words, shown by "why"; the grounds SHALL never be written to the pledge's, the obligation's or the topic's own records.

#### Scenario: The grounds of a pledge's completion

- **WHEN** an agent completes a shared pledge through the board with evidence
- **THEN** the pledge is fulfilled, its page holds neither the agent's evidence nor a board identity, "why" of the pledge names the agent and the evidence, and the shared partition holds no record of the grounds

### Requirement: A completion through the board rests on the kept standing of 2.0.5

The board SHALL be built on release 2.0.5, whose change `tool-lane-write-keeps-standing` keeps the standing of a lane entry a tool rewrites, refuses visibly a read-modify-write whose version changed or could not be read whole, and reads every lane write back. The board's completion of a pledge or an obligation SHALL call that item's own completion as that release leaves it; a refusal of that release SHALL be answered with its reason, and the board SHALL then write no record of the completion.

#### Scenario: A person's obligation completed through the board

- **GIVEN** a machine that keeps its pages in the store, and an obligation a person added through the command line
- **WHEN** an agent completes its current occurrence through the board's tool with evidence, the board is read again from a fresh fold, and the same done is sent again
- **THEN** the fresh read shows the occurrence done and the next due date advanced, "why" names the agent and the evidence, and the second answer is already done with nothing written

#### Scenario: A person's pledge fulfilled through the board

- **GIVEN** a machine that keeps its pages in the store, and a pledge whose current version a person wrote through the command line
- **WHEN** an agent fulfils it through the board's tool with the user's words, the pledge is read again from a fresh fold, and the same done is sent again
- **THEN** the fresh read shows the pledge fulfilled, "why" names the agent and the user's words, and the second answer is already done with nothing written

#### Scenario: A version that changed or a read that is not whole

- **GIVEN** a machine that keeps its pages in the store
- **WHEN** another device's version of an obligation arrives between the board's read and its write, or a shard of the lane records cannot be read, and an agent completes the obligation through the board
- **THEN** the completion is refused with the reason the obligation's own completion gives, and neither the obligation nor the board gains a record

### Requirement: A pledge or an obligation is completed through the configured store

The board SHALL complete a pledge or an obligation through the configured store, as those two completions write; its own records and a milestone SHALL use the store handle in use. A completion asked on a store handle that is not the configured store SHALL refuse a pledge or an obligation and write nothing.

#### Scenario: A store handle that is not the configured store

- **GIVEN** a store handle that no machine config names, holding an open pledge, an obligation and a topic milestone
- **WHEN** the board is asked to complete each of the three on that handle
- **THEN** the pledge and the obligation are refused as needing the configured store with nothing written to either store, and the milestone is completed on that handle with its grounds

### Requirement: An obligation's next occurrence follows the one completed

Every completion of an obligation, through the board or its own command, SHALL set its next due date strictly after the occurrence it completed, also when it is completed before its due date; a completion on or after the due date SHALL keep the next due date it has today.

#### Scenario: Completed early through the board, then retried

- **WHEN** a daily obligation is due tomorrow, done is sent for that occurrence today through the board, and the same done is sent again
- **THEN** the obligation's next due date is the day after tomorrow, its completion list gains one date, and the second answer is already done

#### Scenario: Completed early through its own command, then on the board

- **WHEN** a daily obligation is due tomorrow, it is completed today with the obligation's own command, and done is then sent on the board for tomorrow's occurrence
- **THEN** the obligation's next due date is the day after tomorrow, its completion list gains one date, and the board answers already done

### Requirement: Every item has a stable identity

Every item SHALL have an identity that stays the same across reads and surfaces: a card by its id, a pledge by its slug, an obligation occurrence by its slug and due date, and a milestone by the topic that holds it and its item.

#### Scenario: The same identity everywhere

- **WHEN** the same board is read by chat, by the CLI as text and as JSON, on the HTML page and on the vault board
- **THEN** each item carries the same identity on every surface that shows it

### Requirement: Ready is computed

An item SHALL be ready when it is in To do, not deferred, has no "waiting for" condition and no open child. Ready items SHALL be ordered overdue first, then by due date, then undated by age, then by identity. Being ready SHALL not mean urgent, assigned or authorised beyond the original request.

#### Scenario: A parent is not ready

- **WHEN** a To do card has an open child in To do
- **THEN** the child is ready and the parent is not

#### Scenario: Equal dates

- **WHEN** three items are due the same day and two undated items were created the same second
- **THEN** every read lists them in the same order

### Requirement: A deferred card hides until its condition

A deferred card SHALL leave the columns. Deferred until a date, it SHALL be back in the column it had before on that date with no write; deferred until a condition in words, it SHALL stay deferred until a human or a relayed request returns it.

#### Scenario: Deferred until a date

- **WHEN** a Doing card is deferred until the first of January and the board is read on that day
- **THEN** the card is back in Doing, and the store holds no record written that day for it

#### Scenario: Deferred until a condition

- **WHEN** a card is deferred "until after the move" and thirty days pass with nothing said
- **THEN** it stays deferred and the quiet-card question asks whether the condition is met

### Requirement: Colliding deadlines get a conflict note

Two or more accepted items of one board read, with the same debtor and due on the same date, SHALL each carry a note naming the others. An item that read does not hold SHALL be neither named nor counted. Items of different debtors and undated items SHALL never collide.

#### Scenario: Two items due the same day

- **WHEN** a project card and a pledge of the same debtor are both due on the same date
- **THEN** each shows "also due that day" with the other's identity

#### Scenario: A card in the collision and the vault board

- **WHEN** a shared pledge collides with a card and the vault board is rendered
- **THEN** the local board shows the note on both, and the vault board's pledge carries no collision note naming the card

### Requirement: Waiting carries its condition

An item SHALL enter Waiting with a "waiting for" condition in words (an external reply, a delivery, an approval, a missing access or credential named concretely) and who holds the ball: the user, the agent, or someone else (the default). Both SHALL be shown; a waiting item is not ready; leaving Waiting SHALL clear the condition.

#### Scenario: Waiting without a condition

- **WHEN** a move to Waiting is requested from chat or the CLI with no condition
- **THEN** it is refused and the item stays where it was

#### Scenario: A missing credential

- **WHEN** an agent moves its card to Waiting because it needs the user's access token
- **THEN** the card waits with that condition and the ball with the user, and the waiting-on-me slice lists it

#### Scenario: Back to To do

- **WHEN** a Waiting card is moved back to To do
- **THEN** it shows no condition and is ready again

### Requirement: Looks done is a mark, never a close

When a completion of accepted work (an item in To do, Doing or Waiting, or a projected item) is proposed without the evidence or authority to close (by a model, or by an agent without evidence or the user's words), the item SHALL stay in its column with the mark "looks done, confirm". Only a human, or an agent with evidence or the user's words, SHALL close it. An agent's done of an Inbox card without the user's words SHALL be refused as needing the user's words, with no mark, on every path.

#### Scenario: An agent reports done without evidence

- **WHEN** an agent sends done for a To do card with no evidence, through the board tool
- **THEN** the card stays in its column with the mark, and its status is unchanged until someone confirms

#### Scenario: An agent reports an Inbox card done

- **WHEN** an agent sends done for an Inbox card with evidence and without the user's words, through the board tool and through the routed completion alike
- **THEN** the call is refused as needing the user's words, the card stays in Inbox, and no mark or proposal is written

### Requirement: Vault notes never make an item

The board SHALL read no vault note for work: no plain checkbox, no task line and no `@osb task` line in any note SHALL make an item, close one or change one. Work reaches the board only through the board's tool, its CLI verb, the session checkpoint and the dream's verified intake.

#### Scenario: Plain checkboxes and a typed marker

- **WHEN** a note holds fifty `- [ ]` lines and a line `@osb task Buy milk`
- **THEN** none of them appears on the board, and nothing is written to the store
