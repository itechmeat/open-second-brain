# pulse-trigger Specification

## Purpose

Lets the operator of each machine run a command of their own whenever the pulse board changes, with the changes as one JSON document, so outside tooling can re-render or announce them, without ever slowing down or failing a board write.

## Requirements

### Requirement: The change command is set only by the operator of the machine

The command SHALL be read only from the key `pulse_command` of the machine's own configuration file. It SHALL NOT be a shared setting, SHALL NOT be synced, SHALL have no environment variable twin, and no MCP tool and no argument of `brain_pulse` SHALL set or read it. With the key unset or empty, nothing SHALL be started. A configuration that cannot be read at a moment SHALL NOT be taken for one that sets no command: nothing SHALL be removed for it.

#### Scenario: No command configured
- **WHEN** the board changes on a machine whose configuration has no `pulse_command`
- **THEN** no process is started for the change and no trigger state is written

#### Scenario: A configuration that cannot be read
- **WHEN** a batch is queued and the machine's configuration cannot be read, while a dispatcher starts or makes a step, and while a refresh runs
- **THEN** the dispatcher logs one line naming the read failure and ends, the refresh starts no dispatcher, the queue stays whole (a change the refresh notices is appended), and once the configuration reads again the next dispatcher delivers the whole batch once

#### Scenario: Not a shared setting
- **WHEN** someone runs `o2b brain settings set pulse_command "x"`
- **THEN** the command is refused and no settings record is written

#### Scenario: Not reachable over MCP
- **WHEN** an agent calls `brain_pulse` with any property naming a command
- **THEN** the call fails as invalid parameters

### Requirement: The operator sets the time limit and the batching window

The time limit and the batching window SHALL be read only from the keys `pulse_command_timeout_ms` (a whole number from 100 to 600000, default 30000) and `pulse_command_window_ms` (a whole number from 0 to 60000, default 2000) of the machine's own configuration file, under the same rules as `pulse_command`. A value that is not a whole number in its range SHALL be replaced by its default and named in the trigger log.

#### Scenario: A time limit out of range
- **WHEN** the configuration sets `pulse_command_timeout_ms` to `5`
- **THEN** the command runs with the 30000 ms limit and the trigger log names the ignored value

### Requirement: The command receives one JSON document per batch

The command SHALL run through the platform shell with one JSON document on standard input: `schema` 2, `event` `pulse-changed`, the store id, the device, `language`, `changes`, `line_changes`, `project_changes`, `previous_change_at`, `seconds_since_previous`, the snapshot's path and `counts`. The fields `number` and `previous_number` of schema 1 SHALL be gone, and the changelog SHALL name the change for an operator's `pulse_command`.

#### Scenario: One raise
- **WHEN** an agent raises item `osb14`, a blocked question in project `osb`, on a machine with a command, with the change text `Need your choice between the two schemas`
- **THEN** the command's standard input is one JSON document with `schema` 2 and one change with `op` `raised`, `token` `osb14`, `project` `osb`, `project_spoken_name` `osb`, `kind` `question`, `actor` `agent`, `waiting` `blocked`, `origin` `local`, `id` the raise record's identifier, `at` its time and `text` `Need your choice between the two schemas`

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

### Requirement: An item change has fixed fields

Each entry of `changes` SHALL carry `op`, `token`, `previous_token`, `item`, `kind`, `project`, `project_name`, `project_spoken_name`, `actor`, `summary`, `waiting`, `state`, `origin`, `at`, `id`, `text`, `sentence_key`, `sentence_values`, `spoken_text`, `spoken`, `spoken_summary`, `language`, `details`, `changed`, `answer` and `reason`. A token SHALL be the item's spelling as the page shows it (`osb4`, `q1`, or a 2.2.0 number for an item raised under 2.2.0).

#### Scenario: Every field is present
- **WHEN** an agent raises an item with a summary, a change text and a spoken text only
- **THEN** its change carries every field of the list, and those with no value are `null`

### Requirement: A line change has fixed fields

Each entry of `line_changes` SHALL carry `project`, `project_name`, `project_spoken_name`, `session`, `now`, `recent`, `next`, `text`, `spoken_text`, `spoken`, `language`, `origin` and `at`. `spoken` SHALL be `spoken_text`, else `text`. The `text` of a line change SHALL be as "A line change carries the sentence of its write" states.

#### Scenario: A line change of another device
- **WHEN** a sync brings new work lines of a session of project `osb` with a change text and no spoken text
- **THEN** the line change carries every field of the list, `origin` `sync`, `spoken_text` `null` and `spoken` its `text`

### Requirement: A change names its record and its sentence

`origin` SHALL be that of the record whose `id` the change carries: `local` (this machine's record), `sync` (another device's) or `time` (no record). `id` SHALL be the identifier of that record, the same on every machine and for ever, and `null` when no record made the change. `text` SHALL be the sentence the snapshot holds for the change: the agent's `change_text` or a fixed sentence in English.

#### Scenario: One record seen on two machines
- **WHEN** an agent edits an item and the record reaches a second machine by sync, both with a command
- **THEN** both changes carry the same `id` and `text`, one with `origin` `local` and the other with `sync`

### Requirement: A change names its project for the ear

`project_spoken_name` SHALL be the label the page shows for the project of the change, and never `null`: the display name when one is set, else the group's own name, for a 2.2.0 group its key, and the name of "Outside projects" for that group.

#### Scenario: A project with and without a display name
- **WHEN** one change is of project `alpha`, which has no display name, and another of project `my-app`, named `My App`
- **THEN** their `project_spoken_name` is `alpha` and `My App`

### Requirement: A change names who made it

`actor` SHALL be `owner` when a record of the owner's authority made the change, `product` when no record made it, and `agent` otherwise. A rename made through the agent's tool and an automatic renumber keep the authority their records carry, and their `actor` SHALL follow it.

#### Scenario: Three makers
- **WHEN** an agent relays the owner's answer to one item, the owner closes another from a terminal, and an agent's silence is reported
- **THEN** the `actor` of the three changes is `agent`, `owner` and `product`

### Requirement: A change carries the writer's spoken sentence

`spoken_text` SHALL be the short sentence for the ear the writing agent gave, and `null` when the record holds none, as a record of an earlier release. A mark of a notice seen SHALL be known by the marker `via` `seen` of its record and never by its sentence; its change SHALL carry `spoken` and `spoken_summary` `null`, with `text` unchanged.

#### Scenario: The owner marks a notice seen
- **WHEN** the owner marks a notice seen on the page
- **THEN** its `closed` change carries `text` `Marked as seen by the owner on the page.` with `spoken` and `spoken_summary` `null`

### Requirement: A change carries the details of its item

`details` SHALL hold the item's details exactly as the snapshot item holds them, uncut, and `null` when it holds none. Every other field of the item SHALL stay whole as well.

#### Scenario: Long details
- **WHEN** an agent raises an item with details of 1500 characters in several lines
- **THEN** the change carries them character for character

### Requirement: An edit names the fields it changed

`changed` SHALL hold, on an `edited` change only, the names of the item fields whose value differs between the previous and the current snapshot item, in the order `kind`, `summary`, `details`, `waiting`, `meanwhile`, `deadline`. It SHALL be `null` on every other op, on an item the previous snapshot did not hold, and when no such field differs: there `null` means that the change is not known or that nothing editable differs.

#### Scenario: Two fields edited
- **WHEN** an agent edits the deadline and the summary of an item in one change
- **THEN** the `edited` change carries `changed` `["summary", "deadline"]`

### Requirement: A change carries the answer and the reason of its own record

`answer` SHALL be the answer text the record of an `answered` change holds, or of a `closed` or `withdrawn` change that ends with an answer. `reason` SHALL be the reason the record of a `reopened` change holds. Both SHALL be read from the record the change's `id` names and SHALL be `null` on every other op and where that record carries none, so a later change of the item does not leak into an earlier one.

#### Scenario: An answer and a later edit
- **WHEN** an item is answered, and is edited after the document of the answer was sent
- **THEN** the `answered` change carries the answer, and the `edited` change carries `answer` and `reason` `null`

### Requirement: A queued change gets the fields its release did not write

A queued change of a release before a field existed SHALL be delivered with the field filled by the same rules. `actor`, `answer` and `reason` SHALL come from the record's entry in the snapshot, found by its `id`; without that entry `actor` SHALL be `product` for a change without `id`, else `agent`, and the other two `null`. `details` SHALL come from the snapshot item while the item is on the board, else be `null`, and `changed` SHALL be `null`.

#### Scenario: A queue without the fields
- **WHEN** a queue an earlier release left holds the owner's answer to an item still on the board and an edit of an item that left it, both without these fields
- **THEN** the answer is delivered with `actor` `owner`, its `answer` and the item's `details`, and the edit with `actor` `agent` and `details`, `changed`, `answer` and `reason` `null`

### Requirement: Each item change has one op

A rebuild SHALL report at most one change per item, with one `op` of `raised`, `reopened`, `closed`, `withdrawn`, `answered`, `edited`, `moved` and `renumbered`, chosen as "A silent op never hides a spoken one" states, and at most one line change per session block whose lines differ. The change's `id`, `at` and `text` SHALL be those of the chosen record. Nothing else SHALL be a change of an item: an item that leaves the board or stops being stale, an older round's answers, a newer update time alone.

#### Scenario: Answered and renumbered in one rebuild
- **WHEN** one rebuild finds item `osb5` renumbered from `osb4` and answered by the owner
- **THEN** the command receives one change for it, with `op` `answered`, `token` `osb5` and `previous_token` `osb4`

#### Scenario: The origin of a change
- **WHEN** an item raised on another device is answered on this machine and a rebuild runs
- **THEN** the `answered` change carries `origin` `local`, and the `raised` change of the same item on another machine carries `origin` `sync`

#### Scenario: A fixed sentence is English
- **WHEN** a renumber record, which stores no sentence, is folded on a machine whose last board write stated another language than English
- **THEN** the `renumbered` change of the payload and the item's entry in the snapshot hold the English sentence

### Requirement: An item new to this machine is one change

An item this machine did not hold at the previous snapshot, new to it or back after its retention, SHALL be one change with the op, id, time and text of its newest own entry that is neither a renumber nor a move, `raised` only when that entry is the raise. An item first seen already closed or withdrawn SHALL make no change.

#### Scenario: An item new to this machine
- **WHEN** a synced shard brings an item this machine did not hold, raised and edited on the other machine
- **THEN** the command receives one change for it with the newest entry's op `edited`, its id, its time and its text, `previous_token` `null` and `origin` `sync`

### Requirement: Letters, adoptions and silences are no change of an item

A rename of a project's letters, an adoption of a 2.2.0 group and an agent's silence SHALL each be one entry of `project_changes` (`letters_changed`, `group_adopted`, `agent_stale`) and no change of any item. No change of an item SHALL have the `op` `renamed`, `adopted`, `stale` or `archived`.

#### Scenario: Letters renamed
- **WHEN** project `gf` with several items is renamed to `fx`
- **THEN** the command receives one `letters_changed` with `previous_letters` `gf` and `letters` `fx`, and `changes` is empty

#### Scenario: Renumbered and renamed between two rebuilds
- **WHEN** one rebuild finds item `gf4` both renumbered and its project's letters renamed, now `fx5`
- **THEN** the command receives one `renumbered` change with `token` `fx5`, `previous_token` `gf4` and the id of the renumber record, and one `letters_changed` with the id of the rename record

#### Scenario: An archive record
- **WHEN** an archive record takes an item off the board, or its retention ends with no record, and a rebuild runs
- **THEN** no change is made for it

#### Scenario: An item turns stale
- **WHEN** an open item's author wrote its last board record in the project at 09:00 three days ago and a board entry point or a watch tick runs after 09:00 today
- **THEN** the command receives one `agent_stale` in `project_changes` with `id` `null`, `origin` `time`, `actor` `product` and `at` the 09:00 instant of today, and `changes` is empty

### Requirement: Change times are the times the changes took effect

`at` SHALL be the clock of the record that made the change or, for a change no record made, the instant it took effect (the start of an agent's silence). `seconds_since_previous` SHALL be the whole seconds from `previous_change_at` to the earliest `at` of the batch, never below 0, and `null` when there is no previous change.

#### Scenario: A synced record from a clock that runs behind
- **WHEN** a local change at 10:05 was sent, and a record another device stamped 09:50 then arrives by sync
- **THEN** the next call has that change with `at` 09:50 and `seconds_since_previous` 0

#### Scenario: An item leaves by its retention date
- **WHEN** a closed item kept until 2026-12-01 is folded on 2026-12-02 with nothing else changed
- **THEN** the command receives no document, and the instant is no change time

### Requirement: The first snapshot on a machine is a baseline

A rebuild with no usable previous snapshot (none, unreadable, or of another schema, store or device) SHALL run no command; later changes SHALL be taken against it.

#### Scenario: A new machine with a synced board
- **WHEN** a machine whose store already holds 40 items and a configured command runs its first board entry point, and an item is raised afterwards
- **THEN** the command does not run for the first entry point, and runs once for the raise, with that one change and `previous_change_at` the newest change time of the board it first saw

### Requirement: Changes close together make one call

Changes noticed within the batching window after the first change of a batch SHALL make one call. Changes noticed while the command runs SHALL make the next call after it ends. At most one call SHALL run at a time on a machine, however long the command runs, and no queued change SHALL wait for a later change while the machine runs no dispatcher.

#### Scenario: A burst of four writes
- **WHEN** four writes each raise one item within one second, with the default window
- **THEN** the command runs once, with four changes, and `previous_change_at` is the time of the change before the first of the four

#### Scenario: A change during a run
- **WHEN** a change is noticed while the command is still running
- **THEN** a second call follows after the first ends, holding only that change

#### Scenario: Long runs are never doubled
- **WHEN** the time limit is 30 seconds, every run of the command takes 25 seconds, and changes keep arriving for two minutes
- **THEN** no two runs of the command overlap, and every change is sent in exactly one call

#### Scenario: A change as the dispatcher ends
- **WHEN** the dispatcher finds the queue empty and exits, and a change is noticed at that moment
- **THEN** the command runs for that change without waiting for another change

#### Scenario: A refresh lock held for a few seconds
- **WHEN** a refresh or another writer holds the refresh lock for three seconds while a change is queued, with the store's lock wait set to 200 ms for hooks
- **THEN** the dispatcher keeps waiting and its call is made once the lock is released, by the same dispatcher

#### Scenario: A refresh lock busy when the command starts
- **WHEN** the refresh lock is held by another writer when the dispatcher's command starts, for longer than the dispatcher's lock wait, and is released while the command still runs
- **THEN** the liveness file names the command within about a second of the release, written under the lock and never without it, and the record is still removed when the run ends

#### Scenario: A dispatcher that died
- **WHEN** the dispatcher was killed during a run with changes still queued, and a new change is noticed
- **THEN** a new dispatcher starts and its call holds the queued changes and the new one

#### Scenario: A command left running by a dispatcher that died
- **WHEN** the dispatcher is killed while its command runs, and a new dispatcher starts, by a change or by a board entry point
- **THEN** the new dispatcher stops the command left running, with the processes of its process group (its process tree on Windows), before its own first call; a process that left the group is not stopped; and the log names the command and the dispatcher that died

#### Scenario: A command left running with nothing queued
- **WHEN** the dispatcher is killed while its command runs after it took the queue, and a board entry point then runs with no board change
- **THEN** a new dispatcher starts, stops the command left running, removes the liveness file and makes no call

#### Scenario: A dispatcher stopped by a signal
- **WHEN** the dispatcher receives `SIGTERM` or `SIGINT` while its command runs
- **THEN** the command is stopped with the processes of its process group and the dispatcher exits, leaving no liveness file and the queue for the next entry point

#### Scenario: A queue left with no later change
- **WHEN** the dispatcher was killed during a run with changes still queued, and a board entry point then runs with no board change
- **THEN** a new dispatcher starts and its call holds the queued changes

#### Scenario: A dead dispatcher's pid taken by another process
- **WHEN** the liveness file names a pid that another, unrelated process now holds, with a beat older than the window plus the time limit, and a change is noticed
- **THEN** a new dispatcher starts and its call holds the change, and no hook or write runs a process start identity query to decide it

#### Scenario: A dispatcher alive but stuck
- **WHEN** the liveness file names a live dispatcher with its own process start identity whose beat is older than twice the window plus the time limit plus 30 seconds, and a change is noticed
- **THEN** a new dispatcher takes the queue over instead of handing the liveness file back, and its call holds the change

#### Scenario: A command removed while the dispatcher runs
- **WHEN** a change is queued during a run and the operator removes `pulse_command` from the machine config before the run ends
- **THEN** no call is made for the queued change, the queue is removed and the log says why

#### Scenario: A queue file that cannot be read
- **WHEN** the queue file is there and cannot be read (an error other than its absence), and a change is queued or a dispatcher runs
- **THEN** the file is left as it is, the read failure is logged, nothing runs, and only content that was read and does not parse is removed as corrupt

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

### Requirement: A takeover on Windows stops the recorded shell's tree

On Windows a takeover SHALL stop the process tree of the recorded shell only while that shell is alive. A program that shell started may outlive it: the takeover cannot reach it through the recorded pid, so it may run beside the next call, and the one-call-at-a-time rule does not cover it.

#### Scenario: The shell is gone, its program runs on
- **WHEN** a dispatcher is killed during a run on Windows, the command's shell has exited, and a program it started runs on
- **THEN** the dispatcher that takes over stops nothing of that program and starts its own call

### Requirement: A stop at the time limit is bounded and its failure is logged

The tree stop at the time limit (`taskkill` on Windows) SHALL be given up after five seconds, and the run SHALL settle as after any stop. A stop that fails or is given up, at the limit or at a takeover, SHALL be logged as such, naming the command.

#### Scenario: `taskkill` hangs
- **WHEN** the command reaches its time limit on Windows and `taskkill` neither ends the tree nor returns within five seconds
- **THEN** the run settles within the settle grace after that, the log names the command and the given-up stop, and the dispatcher serves what is queued next

### Requirement: The command never slows or fails a write

The command SHALL run in a detached process, so the write never waits for it and a host that ends a hook's process tree does not end it. At its time limit it SHALL be stopped with the processes of its process group (its process tree on Windows); a process that left the group (a new session) is not stopped, and the run SHALL end shortly after the limit. A non-zero exit, a stop at the limit or a failure to start SHALL be logged in a bounded device-local log, never reaching the write.

#### Scenario: A failing command
- **WHEN** the configured command exits with status 3
- **THEN** the board write answered `ok` before the command ran, and the device-local trigger log holds one line naming the exit status

#### Scenario: A hanging command
- **WHEN** the configured command sleeps far longer than a time limit of 500 ms set in the machine configuration
- **THEN** the board write returns within its usual time, the command is stopped after the time limit, and the log names the time limit

#### Scenario: A command that leaves a child or ignores the termination signal
- **WHEN** the configured command starts a background child and sleeps, or ignores the termination signal and sleeps, past a time limit of a few hundred milliseconds
- **THEN** the command and its child are gone shortly after the limit, the dispatcher serves the next batch, and `trigger test` stops such a command the same way

#### Scenario: A process that left the command's group holds its output
- **WHEN** `trigger test` runs a command, with a time limit of a few hundred milliseconds, that starts a process in a session of its own holding the captured output and then sleeps
- **THEN** the run ends at most about a second after the limit, reported as stopped at the limit

#### Scenario: A command that cannot start
- **WHEN** the configured command names a program that does not exist
- **THEN** the write succeeds and the log names the failure

### Requirement: Synced changes fire on every machine that has a command

A change that arrives by sync SHALL fire the command of every machine that has one, once, when that machine's snapshot refresh first notices it, with `origin` `sync`. On the machine that runs the watch loop this SHALL happen within one interval with no session open; on any other machine the next board entry point notices it. No machine is designated; each machine fires for its own snapshot.

#### Scenario: A shard arrives by sync
- **WHEN** another device's shard with a new item arrives and this machine's watch loop refreshes the snapshot within one interval with no session open, or its next board entry point does
- **THEN** the command runs with that item as a change of `origin` `sync`

#### Scenario: Noticed once
- **WHEN** two later entry points or ticks run with no further change
- **THEN** the command does not run again for that item

### Requirement: The operator can test the command

`o2b brain pulse trigger test` SHALL run the configured command once, synchronously and within its time limit, with a sample payload of the same schema whose `event` is `pulse-test`, and print its exit status and the first 2000 characters of its output. Without a configured command it SHALL exit 1 and name the configuration key.

#### Scenario: Test run
- **WHEN** the operator runs `o2b brain pulse trigger test` with a command that prints `ok`
- **THEN** the verb prints exit status 0 and `ok`, and writes no board record

#### Scenario: Output past the capture bound
- **WHEN** the configured command prints more than 1 MiB and exits 0
- **THEN** the verb reports exit status 0 and that output was cut, in a field of its own (`truncated` with `--json`), never as a failure to start

#### Scenario: No command to test
- **WHEN** no `pulse_command` is configured
- **THEN** the verb exits 1 and names the `pulse_command` key of the machine configuration

### Requirement: A change names its project's display name

Each change of `changes` and each line change of `line_changes` SHALL carry `project_name` beside `project`: the display name in force for that project in the rebuild that built the document, or `null` when none is set, for an old group and for "Outside projects". Every other field, the ops reported and their precedence, and the archival contract SHALL be as before this field, and the changelog SHALL name `project_name` for an operator's `pulse_command`.

#### Scenario: One raise
- **WHEN** an agent raises item `al14`, a blocked question in project `alpha`, which has no display name, on a machine with a command
- **THEN** the change carries `project` `alpha` and `project_name` `null`, and every other field is what it was before this change

#### Scenario: A named project
- **WHEN** the display name `My App` is set for the project of key `my-app`, an item of it is answered and a session of it writes its lines
- **THEN** the `answered` change carries `project` `my-app` and `project_name` `My App`, and the line change carries the same pair

#### Scenario: A change with no record
- **WHEN** the open items of an agent in the named project `my-app` turn stale
- **THEN** the `agent_stale` project change carries `id` `null`, `project` `my-app` and `project_name` `My App`

#### Scenario: Changes of an adoption by the owner
- **WHEN** the owner binds the 2.2.0 group `zz` to `my-app`, named `My App`, with `adopt`
- **THEN** the rebuild reports one `group_adopted` project change with `group` `zz`, `project` `my-app` and `project_name` `My App`, and no change of an item of `zz`

#### Scenario: Named in the changelog
- **WHEN** the release notes of 2.3.1 are read
- **THEN** they name the added `project_name` as a change for an operator's `pulse_command`

### Requirement: A queue an earlier release left gets the display name at delivery

A change or a line change of a queue release 2.3.0 wrote (schema 2, no `project_name`), also one a rebuild of this release queued behind, SHALL get `project_name` when it is dispatched: the display name the snapshot read for the delivery shows for its project, or `null` when the project has none or names no project of the board.

#### Scenario: A queue release 2.3.0 left
- **WHEN** a machine updated from 2.3.0 holds that release's queue of a raise of `my-app`, named `My App` since, a raise of `alpha` and the work lines of `my-app` and of a project the board no longer holds, and the dispatcher delivers it
- **THEN** the raise of `my-app` and its line change carry `project_name` `My App`, the raise of `alpha` and the other line change carry `null`, and a change a rebuild queued behind them carries its own

### Requirement: A notice is never reported stale

The change command's document SHALL carry no `agent_stale` for an agent whose only open items in a project are notices, however long the agent is silent, and the `stale` count of its `counts` SHALL count no notice. Every other change of a notice SHALL be reported as before, with its `kind`: its raise, an edit, the owner's answer, and the close the owner's mark writes, whose `text` is the fixed sentence of that mark.

#### Scenario: A silent agent
- **WHEN** an agent raised a notice and a blocked question three days ago at 09:00, wrote no board record in the project since, and a board entry point runs after 09:00 today on a machine with a command
- **THEN** the command receives one `agent_stale` project change, no change of either item, and the document's `counts.stale` is 1

#### Scenario: A notice raised
- **WHEN** an agent raises a notice with the change text `The import fix is merged`
- **THEN** the command receives one change with `op` `raised`, `kind` `notice` and that text

#### Scenario: A notice marked seen
- **WHEN** the owner marks that notice seen on the page
- **THEN** the command receives one change with `op` `closed` and the text `Marked as seen by the owner on the page.`

#### Scenario: A snapshot an earlier release built
- **WHEN** the previous snapshot was built by 2.3.1 and marks a notice stale, and the next rebuild marks it not stale
- **THEN** the command receives no change for that difference

### Requirement: A moved item is reported with operation moved

When an item is moved to another project with `o2b brain pulse move`, the change command's document SHALL report one change with `op` set to `moved`, `project` set to the target project, `token` set to the item's new token, and `previous_token` set to the token it held before the move.

#### Scenario: Item moved to another project
- **WHEN** item `al1` of project `alpha` is moved to project `beta` as `be1`
- **THEN** the trigger document carries one change with `op` `moved`, `project` `beta`, `token` `be1`, and `previous_token` `al1`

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

### Requirement: A fixed sentence carries its key and its values

Every item change and every project change SHALL carry `sentence_key`, the stable key of the fixed sentence of its `text`, `null` exactly when `text` is its writer's own words, and `sentence_values`, the values that sentence takes as strings in the form the English sentence prints them, `null` exactly when the key is. For a change this release makes, the English template of the key with each value put in SHALL equal `text`.

#### Scenario: The owner's close from a terminal
- **WHEN** the owner closes an item from a terminal
- **THEN** its change carries `sentence_key` `item.closed_by_owner_terminal`, `sentence_values` `{}`, `text` the English template of that key, `spoken_summary` the first sentence of the item's summary, and `spoken` `null` (change pulse-writing-language: no fixed sentence is spoken)

#### Scenario: An agent's own words
- **WHEN** an agent closes an item with its own change text and spoken text
- **THEN** its change carries `sentence_key` `null`, `sentence_values` `null` and `spoken_summary` `null`

#### Scenario: A new pair of letters for a project
- **WHEN** the owner gives a project the letters `sx` in place of `so`
- **THEN** the project change carries `sentence_key` `project.letters_changed` and `sentence_values` `{ "previous_letters": "so", "letters": "sx" }`

### Requirement: A spoken fixed sentence names its summary

Every item change SHALL carry `spoken_summary`. With a key, `spoken_summary` SHALL be the first sentence of the item's summary as the product cuts it for the ear, except on a `renumbered` change and on the mark of a notice seen, where it is `null`, and `spoken` SHALL never hold the fixed sentence (change pulse-writing-language); with none, `spoken` is `spoken_text`, else `text`, and `spoken_summary` `null`.

#### Scenario: A summary of two sentences
- **WHEN** the owner closes from a terminal an item whose summary is "Which database? Both were measured."
- **THEN** `spoken_summary` is "Which database?" and `spoken` is `null`

### Requirement: One table holds every fixed sentence

One table in the code SHALL hold every fixed sentence with its key, its value names and its English template, and the English sentence SHALL be rendered from it. The contract SHALL list every key with its values and template, and a new key SHALL be added to that list in the same change that adds it.

#### Scenario: A sentence added without its key
- **WHEN** a fixed change sentence is added to the board's words without a key in the table, or a key without its line in the contract
- **THEN** the tests of the table and of the contract fail

### Requirement: A queue an earlier release wrote is delivered with its keys

A change of a queue an earlier release wrote, which carries no `sentence_key`, SHALL be delivered with the key and the values filled in and its `text` as written.

#### Scenario: A queue an earlier release wrote
- **WHEN** a queue an earlier release wrote holds an owner's close whose fixed sentence that release stored in another language, and whose record the snapshot no longer holds
- **THEN** the change is delivered with its `text` as written, `sentence_key` `item.closed_by_earlier_version`, `spoken_summary` what that release's `spoken` carried after `text`, and `spoken` by the rule of change pulse-writing-language

### Requirement: Every change names the language its writer stated

Every item, line and project change SHALL carry `language`: the tag the writing agent stated with the write that made it, `null` when none was stated or no agent wrote the change. The document's top-level `language` SHALL stay a string: the tag of its newest change that carries one, else `en`.

#### Scenario: Two agents and the owner
- **WHEN** one agent raises an item stating the tag of the user's language, another writes work lines stating `en-GB` after it, and the owner closes the item
- **THEN** the raise carries the tag of the user's language, the line change `en-GB`, the close `null`, and the document of the first two names `en-GB`

### Requirement: No fixed sentence is spoken

`spoken` SHALL never hold a fixed sentence. A change the owner or the product made SHALL carry its English fixed sentence in `text`, its `sentence_key` and `sentence_values`, and `spoken` `null`; a change with a fixed sentence an agent made SHALL speak only `spoken_summary`; every project change SHALL be silent.

#### Scenario: An agent's silence
- **WHEN** an agent's open items in a project turn stale
- **THEN** the `agent_stale` project change carries `sentence_key` `project.agent_stale`, `spoken` `null` and `language` `null`
