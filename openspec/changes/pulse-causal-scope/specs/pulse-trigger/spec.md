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
- **WHEN** one record of any kind the board folds is appended to a board of one hundred items
- **THEN** the rebuild makes at most one change

#### Scenario: A sync of items already over
- **WHEN** a sync brings ten items raised and ended on another machine and three live asks
- **THEN** the rebuild makes one `raised` change for each live ask and none for the ten

### Requirement: An agent's silence is one change

When the open items an agent raised in a group turn stale, the rebuild SHALL make one `agent_stale` project change for the agent and the group, with `id` `null`, `origin` `time`, `actor` `product` and `at` the instant they turned stale, and no `stale` change of any item.

#### Scenario: Four agents go silent
- **WHEN** three days pass with no board record on a board where four agents and groups hold open items
- **THEN** the rebuild makes four `agent_stale` changes and no item change

### Requirement: A queue is compacted to its causes before it is sent

Before a queue is sent, the dispatcher SHALL send each change of a project's cause that an earlier release queued per item as the one project change of that cause, SHALL leave out the changes of an item raised and ended before sending, and SHALL name what it left out or made in one line of the trigger log. A queue left with nothing to send SHALL run no command.

#### Scenario: The queue of the incident
- **WHEN** a queue an earlier release left holds 53 `renamed` changes of one rename record
- **THEN** the command receives one document with no item change and one `letters_changed`, and the trigger log says 53 item changes of 1 letters rename were sent as 1 project change

### Requirement: The document carries the project changes

Beside `changes` and `line_changes`, the document SHALL carry `project_changes`, always present, each with `op` (`letters_changed`, `group_adopted` or `agent_stale`), `project`, `project_name`, `project_spoken_name`, `letters`, `previous_letters`, `group`, `agent`, `actor`, `origin`, `at`, `id`, `text`, `spoken_text` (always `null`) and `spoken` (`null` on `letters_changed` and `group_adopted`). The schema SHALL stay 2. Every `archived` and every `renumbered` change SHALL carry `spoken` `null`.

#### Scenario: A queue without the field
- **WHEN** the dispatcher reads a queue an earlier release wrote, which holds no `project_changes`
- **THEN** it reads the field as empty and the document it sends carries `project_changes` `[]`
