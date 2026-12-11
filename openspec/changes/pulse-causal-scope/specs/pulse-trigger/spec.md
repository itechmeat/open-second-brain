# pulse-trigger Specification Delta

## ADDED Requirements

### Requirement: A change is made at the scope of its cause

Every change the command receives SHALL have one cause, a record or a time boundary, and SHALL be made at the scope of that cause at most once. A record that names an item SHALL make at most one change, of that item. A record of a project or of the board SHALL make at most one change, in `project_changes`, and no change of any item; what it did to the items SHALL stay in their recent changes and on the page. An item first seen already closed or withdrawn, a renumber of a closed or withdrawn item, a notice its successor's `replaces` ended and an item a reached checkpoint archived SHALL make no change.

#### Scenario: A rename of letters over a project of many items
- **WHEN** the owner or the agent's tool renames the letters of a project of 100 items, open, closed, withdrawn and archived
- **THEN** the rebuild makes exactly one change, a `letters_changed` in `project_changes` with `previous_letters` and `letters`, the rename record's `id` and `spoken` `null`, and no change of any item

#### Scenario: A rename of a project with no item
- **WHEN** the owner renames the letters of a project that has no item
- **THEN** the rebuild makes exactly one `letters_changed`

#### Scenario: Any single record
- **WHEN** one record of any kind the board folds is appended to a board of one hundred items that already holds stale items, an adopted 2.2.0 group, displaced tokens and ended items
- **THEN** the rebuild makes at most one change

#### Scenario: A sync of items already over
- **WHEN** a sync brings ten items raised and ended on another machine and three live asks
- **THEN** the rebuild makes one `raised` change for each live ask and none for the ten

### Requirement: A silent op never hides a spoken one

When two records of one item land between two rebuilds, the item SHALL make one change, chosen by rank: an end of the item in the step (`closed` or `withdrawn`, its state changed or it was reopened and ended again) SHALL win outright; otherwise the change SHALL be the first of `reopened`, `answered`, `edited`, `moved`, `renumbered` whose record of this step is spoken, and the first of them that holds when none is. The change SHALL carry the chosen record's `op`, `id`, `text` and `spoken_text`, the token the item holds now and the token it held before the step. An item first seen SHALL be told by its newest own entry that is neither a renumber nor a move.

#### Scenario: A renumber and an edit in one step
- **WHEN** an agent edits an item and the board renumbers it before the next rebuild
- **THEN** the rebuild makes one `edited` change with the edit's id and spoken text, the new `token` and the former token as `previous_token`

#### Scenario: The owner's reopen and an agent's edit in one step
- **WHEN** the owner reopens an item from a terminal and an agent edits it before the next rebuild
- **THEN** the rebuild makes one `edited` change with the agent's spoken text

#### Scenario: An agent's edit and the owner's close in one step
- **WHEN** an agent edits an item and the owner closes it before the next rebuild
- **THEN** the rebuild makes one `closed` change, silent

#### Scenario: A first sight of an item the owner moved
- **WHEN** a sync brings an item another machine raised and the owner moved
- **THEN** the rebuild makes one `raised` change, spoken

### Requirement: An agent's silence is one change

When the open items an agent raised in a group turn stale, the rebuild SHALL make one `agent_stale` project change for the agent and the group, with `id` `null`, `origin` `time`, `actor` `product` and `at` the instant they turned stale, and no `stale` change of any item. The rebuild SHALL make it only when at least one open item of the agent in the group, by its immutable id, was not stale in the previous snapshot and its boundary passed after that snapshot was built.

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
- **WHEN** the owner reopens an item whose agent went silent in its project while it was closed, or a sync brings an open item raised four days ago
- **THEN** the rebuild makes that record's one item change and no `agent_stale`

### Requirement: A queue is compacted to its causes before it is sent

Before a queue is sent, the dispatcher SHALL send each change of a project's cause that an earlier release queued per item as the one project change of that cause, SHALL leave out the changes of an item raised inside the queue whose last change in it leaves it closed, withdrawn or archived, and SHALL name what it left out or made in one line of the trigger log. An item a later reopen brought back SHALL keep every change, the reopen included. A queue left with nothing to send SHALL run no command.

#### Scenario: The queue of the incident
- **WHEN** a queue an earlier release left holds 53 `renamed` changes of one rename record
- **THEN** the command receives one document with no item change and one `letters_changed`, and the trigger log says 53 item changes of 1 letters rename were sent as 1 project change

#### Scenario: An item raised, closed and reopened before sending
- **WHEN** a queue holds an item's `raised`, `closed` and `reopened` changes
- **THEN** the command receives all three, the reopen with its spoken text

#### Scenario: An item raised, closed, reopened and closed again before sending
- **WHEN** a queue holds an item's `raised`, `closed`, `reopened` and `closed` changes
- **THEN** the command receives none of them

### Requirement: The document carries the project changes

Beside `changes` and `line_changes`, the document SHALL carry `project_changes`, always present, each with `op` (`letters_changed`, `group_adopted` or `agent_stale`), `project`, `project_name`, `project_spoken_name`, `letters`, `previous_letters`, `group`, `agent`, `actor`, `origin`, `at`, `id`, `text`, `spoken_text` (always `null`) and `spoken` (`null` on `letters_changed` and `group_adopted`). The schema SHALL stay 2. Every `archived` and every `renumbered` change SHALL carry `spoken` `null`.

#### Scenario: A queue without the field
- **WHEN** the dispatcher reads a queue an earlier release wrote, which holds no `project_changes`
- **THEN** it reads the field as empty and the document it sends carries `project_changes` `[]`
