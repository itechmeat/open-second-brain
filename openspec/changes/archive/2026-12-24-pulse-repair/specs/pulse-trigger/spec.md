# pulse-trigger Specification Delta

## MODIFIED Requirements

### Requirement: The command receives one JSON document per batch

The command SHALL run through the platform shell with one JSON document on standard input: `schema` 2, `event` `pulse-changed`, the store id, the device, the board language, `changes` (`op`, `token`, `previous_token`, `item`, `project`, `summary`, `waiting`, `state`, `origin`, `at`, `id`, `text`), `line_changes` (`project`, `session`, `now`, `recent`, `next`), `previous_change_at`, `seconds_since_previous`, the snapshot's path and `counts`. A token SHALL be the item's spelling as the page shows it (`osb4`, `q1`, or a 2.2.0 number for an item raised under 2.2.0). `origin` SHALL be that of the record whose `id` the change carries: `local` (this machine's record), `sync` (another device's) or `time` (no record). `id` SHALL be the identifier of the record that made the change, the same on every machine and for ever, and `text` the sentence the snapshot holds for that change (the agent's `change_text` or a fixed sentence), rendered in the board language of the rebuild that built the document; a payload queued before a change of the board language SHALL keep the language it was built in. A `stale` change, which has no record, SHALL carry `id` `null` and the fixed sentence of the stale mark. The fields `number` and `previous_number` of schema 1 SHALL be gone, and the changelog SHALL name the change for an operator's `pulse_command`.

#### Scenario: One raise
- **WHEN** an agent raises item `osb14`, a blocked question in project `osb`, on a machine with a command, with the change text `Need your choice between the two schemas`
- **THEN** the command's standard input is one JSON document with `schema` 2 and one change with `op` `raised`, `token` `osb14`, `project` `osb`, `kind` `question`, `waiting` `blocked`, `origin` `local`, `id` the raise record's identifier, `at` its time and `text` `Need your choice between the two schemas`

#### Scenario: The payload alone is enough (A22)
- **WHEN** a handler keeps no state of its own and receives the document of an edit
- **THEN** it can show the owner the change's `text` with its `at` from the document alone, and a later document for another edit of the same item carries a different `id`; the product has kept no record of what the handler has seen

#### Scenario: An item changed more than ten times
- **WHEN** an item is changed eleven times between two runs of a handler
- **THEN** the documents carry each change's own `id`, and the item's list in the snapshot holds the ten newest, so a handler that reads the list sees ten

#### Scenario: Work lines listed apart
- **WHEN** a write changes only the work lines of one session of project `osb`
- **THEN** `changes` is empty and `line_changes` holds that session's new `now`, `recent` and `next`

#### Scenario: Previous change time
- **WHEN** the previous board change was at 10:00:00 UTC and a batch starts with a change at 10:05:30 UTC
- **THEN** `previous_change_at` is the 10:00:00 instant and `seconds_since_previous` is 330

### Requirement: Each item change has one op

A rebuild SHALL report at most one change per item it held at the previous snapshot, with the first `op` that holds of `reopened`, `closed` or `withdrawn`, `answered`, `renumbered` or `renamed`, `adopted`, `edited` and `stale`, and at most one line change per session block whose lines differ. A change's `id`, `at` and `text` SHALL be those of the item's entry of that op, the newest such. An item this machine did not hold at the previous snapshot (new to it, or back after its retention) SHALL be one change with its newest entry, that entry's op, id, time and text, `raised` only when the newest entry is the raise. A token whose number and letters both changed between two rebuilds SHALL be two changes, `renumbered` then `renamed`, each with its own record and its own pair of tokens. An item that leaves the board SHALL be one `archived` change that carries the archive record's own id, time and text when a record took it off, and `id` `null`, the instant it took effect and the fixed sentence when a retention or a checkpoint did. Nothing else SHALL be a change: an item that stops being stale, an older round's answers, a newer update time alone.

#### Scenario: Answered and renumbered in one rebuild
- **WHEN** one rebuild finds item `osb5` renumbered from `osb4` and answered by the owner
- **THEN** the command receives one change for it, with `op` `answered`, `token` `osb5` and `previous_token` `osb4`

#### Scenario: Letters renamed
- **WHEN** project `gf` is renamed to `fx`
- **THEN** each of its items is one change with `op` `renamed`, `token` `fx<n>` and `previous_token` `gf<n>`

#### Scenario: Renumbered and renamed between two rebuilds
- **WHEN** one rebuild finds item `gf4` both renumbered and renamed, now `fx5`
- **THEN** the command receives two changes for it, `renumbered` from `gf4` to `gf5` and `renamed` from `gf5` to `fx5`, each with the id, time and text of its own record

#### Scenario: An item new to this machine
- **WHEN** a synced shard brings an item this machine did not hold, raised and edited on the other machine
- **THEN** the command receives one change for it with the newest entry's op `edited`, its id, its time and its text, `previous_token` `null` and `origin` `sync`

#### Scenario: The origin of a change
- **WHEN** an item raised on another device is answered on this machine and a rebuild runs
- **THEN** the `answered` change carries `origin` `local`, and the `raised` change of the same item on another machine carries `origin` `sync`

#### Scenario: An archive record
- **WHEN** a board write appends an archive record for an item and a rebuild runs
- **THEN** the `archived` change carries that record's id, time and text, and when the retention of an item ends with no record the change carries `id` `null` and the fixed sentence

#### Scenario: A fixed sentence in the board language
- **WHEN** a renumber record, which stores no sentence, is folded on a machine with the user's language as the board language
- **THEN** the `renumbered` change of the payload and the item's entry in the snapshot hold the sentence in the user's language; a payload queued before a change of the board language is delivered in the language it was built in

#### Scenario: An item turns stale
- **WHEN** an open item's author wrote its last board record in the project at 09:00 three days ago and a board entry point or a watch tick runs after 09:00 today
- **THEN** the command receives one change with `op` `stale`, `origin` `time` and `at` the 09:00 instant of today

### Requirement: Synced changes fire on every machine that has a command

A change that arrives by sync SHALL fire the command of every machine that has one, once, when that machine's snapshot refresh first notices it, with `origin` `sync`. On the machine that runs the watch loop this SHALL happen within one interval with no session open; on any other machine the next board entry point notices it. No machine is designated; each machine fires for its own snapshot.

#### Scenario: A shard arrives by sync
- **WHEN** another device's shard with a new item arrives and this machine's watch loop refreshes the snapshot within one interval with no session open, or its next board entry point does
- **THEN** the command runs with that item as a change of `origin` `sync`

#### Scenario: Noticed once
- **WHEN** two later entry points or ticks run with no further change
- **THEN** the command does not run again for that item

### Requirement: A queue left behind is delivered by the next board entry point

A dispatcher that gives up on a refresh lock busy past its turns, or a queue write that no read follows, leaves the queue on disk and runs nothing. The next board entry point (a read, a hook, a write or a watch tick) SHALL check the queue and start a dispatcher again, which delivers it: the queue is delayed, not lost, and no dispatcher restarts on its own. A queue written by release 2.2.0 (schema 1) SHALL be left untouched, and nothing delivered from it, until a snapshot of the current schema and its index exist (the first refresh after the update, which then checks the queue as any refresh does); from then on it SHALL be converted change by change when it is read: the index of spellings SHALL name the item a change's number means, through the one resolver (a displaced `n@device` included), and the token the page shows it by, so no device id reaches a payload of schema 2; a change with a record SHALL take its id, time and text from the item's recent changes in the snapshot, the n-th queued change of an item, an op and a time taking the n-th entry of that op at that time; a `stale` or an `archived` change SHALL keep the fixed sentence. A change whose fields do not fit, that names no single item or that has no such entry SHALL be dropped with one line in the trigger log saying how many were dropped and that the others are delivered.

#### Scenario: A lock busy past the dispatcher's turns
- **WHEN** the refresh lock stays busy for about twelve seconds while a batch is queued, so the dispatcher gives up, and the owner or a watch tick then touches the board
- **THEN** that entry point starts a dispatcher, and its call holds the queued batch

#### Scenario: A queue of schema 1
- **WHEN** a queue file written by 2.2.0 is found at the next board entry point
- **THEN** it is delivered in the shape of schema 2: each change names its item by the token the page shows, carries the id, time and text of the matching entry of the item's recent changes, and a work line change of the lines 2.2.0 wrote has no session

#### Scenario: A queued change with no entry
- **WHEN** a change of a queue of schema 1 names no single item, or finds no entry of its op at its time left in the item's recent changes
- **THEN** it is dropped, the trigger log holds one line saying how many were dropped, and the other changes are delivered
