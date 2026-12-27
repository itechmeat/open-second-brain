# pulse-trigger Specification Delta

## MODIFIED Requirements

### Requirement: The command receives one JSON document per batch

The command SHALL run through the platform shell with one JSON document on standard input: `schema` 2, `event` `pulse-changed`, the store id, the device, the board language, `changes` (`op`, `token`, `previous_token`, `item`, `project`, `summary`, `waiting`, `state`, `origin`, `at`, `id`, `text`), `line_changes` (`project`, `session`, `now`, `recent`, `next`, `text`), `previous_change_at`, `seconds_since_previous`, the snapshot's path and `counts`. A token SHALL be the item's spelling as the page shows it (`osb4`, `q1`, or a 2.2.0 number for an item raised under 2.2.0). `origin` SHALL be that of the record whose `id` the change carries: `local` (this machine's record), `sync` (another device's) or `time` (no record). `id` SHALL be the identifier of the record that made the change, the same on every machine and for ever, and `text` the sentence the snapshot holds for that change (the agent's `change_text` or a fixed sentence), rendered in the board language of the rebuild that built the document; a payload queued before a change of the board language SHALL keep the language it was built in. A `stale` change, which has no record, SHALL carry `id` `null` and the fixed sentence of the stale mark. The fields `number` and `previous_number` of schema 1 SHALL be gone, and the changelog SHALL name the change for an operator's `pulse_command`. The `text` of a line change SHALL be as "A line change carries the sentence of its write" states.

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
- **WHEN** a write changes only the work lines of one session of project `osb`, with the sentence `The index build has started`
- **THEN** `changes` is empty and `line_changes` holds that session's new `now`, `recent`, `next` and `text` `The index build has started`

#### Scenario: Previous change time
- **WHEN** the previous board change was at 10:00:00 UTC and a batch starts with a change at 10:05:30 UTC
- **THEN** `previous_change_at` is the 10:00:00 instant and `seconds_since_previous` is 330

### Requirement: A queue left behind is delivered by the next board entry point

A dispatcher that gives up on a refresh lock busy past its turns, or a queue write that no read follows, leaves the queue on disk and runs nothing. The next board entry point (a read, a hook, a write or a watch tick) SHALL check the queue and start a dispatcher again, which delivers it: the queue is delayed, not lost, and no dispatcher restarts on its own. A queue written by release 2.2.0 (schema 1) SHALL be left untouched, and nothing delivered from it, until a snapshot of the current schema and its index exist (the first refresh after the update, which then checks the queue as any refresh does); from then on it SHALL be converted change by change when it is read: the index of spellings SHALL name the item a change's number means, through the one resolver (a displaced `n@device` included), and the token the page shows it by, so no device id reaches a payload of schema 2; a change with a record SHALL take its id, time and text from the item's recent changes in the snapshot, the n-th queued change of an item, an op and a time taking the n-th entry of that op at that time; a `stale` or an `archived` change SHALL keep the fixed sentence. A change whose fields do not fit, that names no single item or that has no such entry SHALL be dropped with one line in the trigger log saying how many were dropped and that the others are delivered. A line change of a queue a release before 2.5.0 wrote, which carries no `text`, SHALL be delivered with `text` `null`.

#### Scenario: A lock busy past the dispatcher's turns
- **WHEN** the refresh lock stays busy for about twelve seconds while a batch is queued, so the dispatcher gives up, and the owner or a watch tick then touches the board
- **THEN** that entry point starts a dispatcher, and its call holds the queued batch

#### Scenario: A queue of schema 1
- **WHEN** a queue file written by 2.2.0 is found at the next board entry point
- **THEN** it is delivered in the shape of schema 2: each change names its item by the token the page shows, carries the id, time and text of the matching entry of the item's recent changes, and a work line change of the lines 2.2.0 wrote has no session

#### Scenario: A queued change with no entry
- **WHEN** a change of a queue of schema 1 names no single item, or finds no entry of its op at its time left in the item's recent changes
- **THEN** it is dropped, the trigger log holds one line saying how many were dropped, and the other changes are delivered

#### Scenario: A queue 2.4.0 left
- **WHEN** a queue whose line changes carry no `text`, written by 2.4.0, is delivered after the update
- **THEN** each of its line changes is delivered with `text` `null`, and a line change this release queued behind them carries its own sentence

## ADDED Requirements

### Requirement: A line change carries the sentence of its write

Each line change of the queue and of the document SHALL carry `text`, the sentence the writing agent gave with the lines (`lines.change_text`). It SHALL be `null` for a block a release before 2.5.0 wrote and for the lines 2.2.0 wrote. The `at` of a line change SHALL be the time of the block's last board write, the clock of the newest record of the session, which may be later than the record that set the lines. A write that clears a session's block SHALL raise no line change, since the block left the board. The schema SHALL stay 2, and the changelog SHALL name the field for an operator's `pulse_command`.

#### Scenario: A write of the lines with its sentence
- **WHEN** a session writes its lines with `change_text` `The index build has started` on a machine with a command
- **THEN** the queue holds one line change with the new lines and `text` that sentence, and the document delivers it with `schema` 2

#### Scenario: The time of a line change
- **WHEN** a session writes its lines at 09:01 with a sentence and raises an item at 09:06, and both records reach one rebuild
- **THEN** the line change carries the sentence of 09:01 with `at` 09:06, the time of the block's last board write

#### Scenario: A block 2.4.0 wrote
- **WHEN** a rebuild reports a line change for a block whose record carries no `text`
- **THEN** the line change carries `text` `null`

#### Scenario: Lines that are the same
- **WHEN** a snapshot of 2.4.0 is the previous one and a session block holds the same lines as before the update, with `text` `null` on one side and a sentence on the other
- **THEN** no line change is reported for that block

#### Scenario: A cleared block
- **WHEN** a session writes lines that clear its block, with a sentence
- **THEN** no line change is queued for it, and the sentence stays on the record

#### Scenario: Named in the changelog
- **WHEN** the release notes of 2.5.0 are read
- **THEN** they name the `text` of a line change as a change for an operator's `pulse_command` and say that the schema stays 2
