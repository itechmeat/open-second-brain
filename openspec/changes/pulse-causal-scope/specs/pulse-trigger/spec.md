# pulse-trigger Specification Delta

## ADDED Requirements

### Requirement: A change is made at the scope of its cause

Every change the command receives SHALL have one cause, a record or a time boundary, and SHALL be made at the scope of that cause at most once. A record that names an item SHALL make at most one change, of that item. A record of a project or of the board SHALL make at most one change, in `project_changes`, and no change of any item; what it did to the items SHALL stay in their recent changes and on the page. An item first seen already closed or withdrawn, a renumber of a closed or withdrawn item and a notice its successor's `replaces` ended SHALL make no change. The board's housekeeping SHALL make no change at all: an item that leaves the board by its retention end (with or without an archive record), by an archive record from another machine or by a reached checkpoint SHALL make no change, and a rebuild whose only difference is housekeeping SHALL send no document; the snapshot, its `counts` and the item's own history SHALL still show it.

#### Scenario: A retention end
- **WHEN** the retention of a closed item ends, before or after its archive record is written, on this machine or on another
- **THEN** the item leaves the board, the snapshot and its counts show it gone, and the rebuild makes no change and the command receives no document

#### Scenario: A rename of letters over a project of many items
- **WHEN** the owner or the agent's tool renames the letters of a project of 100 items, open, closed, withdrawn and archived
- **THEN** the rebuild makes exactly one change, a `letters_changed` in `project_changes` with `previous_letters` and `letters`, the rename record's `id` and `spoken` `null`, and no change of any item

#### Scenario: A rename of a project with no item
- **WHEN** the owner renames the letters of a project that has no item
- **THEN** the rebuild makes exactly one `letters_changed`

#### Scenario: A rename of a project with no item before the first rebuild after an upgrade
- **WHEN** the previous snapshot was built by a release that showed no group for a project with no item and no session, the project was made before that snapshot, and the owner renames its letters before the next rebuild
- **THEN** the rebuild makes exactly one `letters_changed`, its `previous_letters` the letters the first rename after that snapshot renamed from; an upgrade with no such rename, a project made after that snapshot and a rename that snapshot already showed make none

#### Scenario: An adoption a sync moves to another project
- **WHEN** this machine told a 2.2.0 group's adoption into one project, and a sync brings an earlier adoption of the same group into another project, which holds
- **THEN** the rebuild makes one `group_adopted` of the project that now holds the group, with the winning record's `id`, once

#### Scenario: An edit whose only act is a replacement
- **WHEN** an agent edits a notice with `replaces` naming an open notice and changes no other field
- **THEN** the rebuild makes one `edited` change of the successor, with the edit's record `id` and `changed` `null`, and no change of the notice it ended; a later rebuild does not make it again

#### Scenario: Any single record
- **WHEN** one record of any kind the board folds is appended to a board of one hundred items that already holds stale items, an adopted 2.2.0 group, displaced tokens and ended items
- **THEN** the rebuild makes at most one change

#### Scenario: A sync of items already over
- **WHEN** a sync brings ten items raised and ended on another machine and three live asks
- **THEN** the rebuild makes one `raised` change for each live ask and none for the ten

### Requirement: A silent op never hides a spoken one

When two records of one item land between two rebuilds, the item SHALL make one change, chosen by rank: an end of the item in the step (`closed` or `withdrawn`, its state changed or it was reopened and ended again) SHALL win outright; otherwise the change SHALL be chosen from the records of the item's live round (after its newest close or withdrawal), every record of an op counted: the first of `reopened`, `answered`, `edited`, `moved`, `renumbered` with a spoken record of this step, its newest spoken record, and the newest record of the first of them that holds when none is spoken. A silent record of an op SHALL NOT hide a spoken record of the same op, and the records of a round the step closed SHALL NOT be told after a later reopen. The change SHALL carry the chosen record's `op`, `id`, `text` and `spoken_text`, the token the item holds now and the token it held before the step. An item first seen SHALL be told by its newest own entry that is neither a renumber nor a move.

#### Scenario: A renumber and an edit in one step
- **WHEN** an agent edits an item and the board renumbers it before the next rebuild
- **THEN** the rebuild makes one `edited` change with the edit's id and spoken text, the new `token` and the former token as `previous_token`

#### Scenario: The owner's reopen and an agent's edit in one step
- **WHEN** the owner reopens an item from a terminal and an agent edits it before the next rebuild
- **THEN** the rebuild makes one `edited` change with the agent's spoken text

#### Scenario: An agent's edit and the owner's close in one step
- **WHEN** an agent edits an item and the owner closes it before the next rebuild
- **THEN** the rebuild makes one `closed` change, silent

#### Scenario: An answer an agent relayed and the owner's answer in one step
- **WHEN** an agent relays the owner's answer and the owner answers from a terminal before the next rebuild, in either order
- **THEN** the rebuild makes one `answered` change with the agent's spoken text

#### Scenario: An agent's edit, the owner's close and the owner's reopen in one step
- **WHEN** an agent edits an item, the owner closes it and reopens it before the next rebuild
- **THEN** the rebuild makes one `reopened` change, the owner's, silent

#### Scenario: A first sight of an item the owner moved
- **WHEN** a sync brings an item another machine raised and the owner moved
- **THEN** the rebuild makes one `raised` change, spoken

#### Scenario: A first sight of an item moved more often than its recent changes hold
- **WHEN** a sync brings an item another machine raised and the owner moved ten times, so its ten recent changes are all moves
- **THEN** the rebuild makes one `raised` change, the raise's, not a `moved`

### Requirement: An agent's silence is one change

When the open items an agent raised in a group turn stale, the rebuild SHALL make one `agent_stale` project change for the agent and the group, with `id` `null`, `origin` `time`, `actor` `product` and `at` the instant they turned stale, and no `stale` change of any item. An `agent_stale` for an agent and a project SHALL be made only when time passed over the agent's silence boundary in this step for an item the previous snapshot already showed live, not stale and in that project (or in a 2.2.0 group adopted into it), that was still live when the boundary passed, and only when the previous snapshot showed no stale item of that agent there.

#### Scenario: Four agents go silent
- **WHEN** three days pass with no board record on a board where four agents and groups hold open items
- **THEN** the rebuild makes four `agent_stale` changes and no item change

#### Scenario: An adoption of a group whose agents went silent
- **WHEN** the owner adopts a 2.2.0 group whose items of three agents were already stale
- **THEN** the rebuild makes one `group_adopted` change and no `agent_stale`

#### Scenario: A move of a stale item
- **WHEN** the owner moves an item that was already stale
- **THEN** the rebuild makes one `moved` change and no `agent_stale`

#### Scenario: A record that makes an item stale at once
- **WHEN** the owner reopens an item whose agent went silent in its project while it was closed, the owner moves a fresh item into a project where its agent went silent, or a sync brings an open item raised long ago, whether the boundary passed before or after the previous snapshot was built
- **THEN** the rebuild makes that record's one item change and no `agent_stale`

#### Scenario: A late raise of an agent whose silence was told
- **WHEN** an agent's silence in a project was told, and a sync then brings a raise of that agent written later than its last record, whose new boundary passed after the previous snapshot
- **THEN** the rebuild makes one `raised` change and no second `agent_stale`

#### Scenario: A boundary that passed while the item was closed
- **WHEN** the owner closes an agent's only live item in a project before its silence boundary and reopens it after the boundary, both between two rebuilds
- **THEN** the rebuild makes one `reopened` change and no `agent_stale`; a live item of the same agent that crossed the boundary in the step still makes its `agent_stale`

#### Scenario: Time and a record in one step
- **WHEN** an agent's open item in a project turns stale by time, and the owner's reopen of another item of the agent lands in the same step
- **THEN** the rebuild makes one `reopened` change and one `agent_stale`

### Requirement: A queue is compacted to its causes before it is sent

Before a queue is sent, the dispatcher SHALL send each change of a project's cause that an earlier release queued per item as the one project change of that cause, SHALL leave out every `archived` change an earlier release queued, SHALL leave out the changes of an item raised inside the queue whose last change in it leaves it closed, withdrawn or archived, or that the snapshot it is sent against shows withdrawn by a successor's `replaces`, and SHALL name what it left out or made in one line of the trigger log. An item a later reopen brought back SHALL keep every change, the reopen included. A project's cause an earlier release queued on the row of an item (a rename, an adoption, a silence) SHALL be sent as its project change whatever became of that item. Rows of one silence SHALL be one `agent_stale` when they name the same project, agent and instant, the agent read from the board's records when the item left the board; a row whose agent no record names SHALL stay its own change. A queue left with nothing to send SHALL run no command.

#### Scenario: The queue of the incident
- **WHEN** a queue an earlier release left holds 53 `renamed` changes of one rename record
- **THEN** the command receives one document with no item change and one `letters_changed`, and the trigger log says 53 item changes of 1 letters rename were sent as 1 project change

#### Scenario: An item raised, closed and reopened before sending
- **WHEN** a queue holds an item's `raised`, `closed` and `reopened` changes
- **THEN** the command receives all three, the reopen with its spoken text

#### Scenario: An archive an earlier release queued
- **WHEN** a queue an earlier release left holds 41 `archived` changes of items whose retention ended in one step
- **THEN** the command receives no document for them, and the trigger log says 41 archives were left out

#### Scenario: An item raised, closed, reopened and closed again before sending
- **WHEN** a queue holds an item's `raised`, `closed`, `reopened` and `closed` changes
- **THEN** the command receives none of them

#### Scenario: A notice replaced while its raise waits in the queue
- **WHEN** a queue holds a notice's `raised` change, and a successor's raise that replaces it is queued before the queue is sent
- **THEN** the command receives the successor's `raised` change and none of the replaced notice; when a reopen of the replaced notice is queued before sending, the command receives its `raised` and its `reopened` changes too

#### Scenario: A rename row of an item raised and closed in an old queue
- **WHEN** a queue an earlier release left holds `raised`, `renamed` and `closed` changes of a project's only item
- **THEN** the command receives one `letters_changed` and no item change

#### Scenario: Silences of items that left the board
- **WHEN** a queue an earlier release left holds `stale` changes at one instant of items no longer on the board
- **THEN** the command receives one `agent_stale` per agent the board's records name for them, and one per item whose agent no record names

### Requirement: The document carries the project changes

Beside `changes` and `line_changes`, the document SHALL carry `project_changes`, always present, each with `op` (`letters_changed`, `group_adopted` or `agent_stale`), `project`, `project_name`, `project_spoken_name`, `letters`, `previous_letters`, `group`, `agent`, `actor`, `origin`, `at`, `id`, `text`, `spoken_text` (always `null`) and `spoken` (`null` on `letters_changed` and `group_adopted`). The schema SHALL stay 2. Every `renumbered` change SHALL carry `spoken` `null`. No `archived` change SHALL be sent; the op SHALL stay valid in a queue an earlier release left.

#### Scenario: A queue without the field
- **WHEN** the dispatcher reads a queue an earlier release wrote, which holds no `project_changes`
- **THEN** it reads the field as empty, and the document it sends carries in `project_changes` only the project changes the compaction made from the queue's item changes (`[]` when it made none)
