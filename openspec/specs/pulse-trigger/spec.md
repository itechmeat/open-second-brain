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

The command SHALL run through the platform shell with one JSON document on standard input: `schema` 2, `event` `pulse-changed`, the store id, the device, the board language, `changes` (`op`, `token`, `previous_token`, `item`, `kind`, `project`, `project_name`, `project_spoken_name`, `actor`, `summary`, `waiting`, `state`, `origin`, `at`, `id`, `text`, `spoken_text`, `spoken`, `details`, `changed`, `answer`, `reason`), `line_changes` (`project`, `project_name`, `project_spoken_name`, `session`, `now`, `recent`, `next`, `text`, `spoken_text`, `spoken`, `origin`, `at`), `previous_change_at`, `seconds_since_previous`, the snapshot's path and `counts`. `origin` SHALL be `local` (this machine's record), `sync` (another device's) or `time` (no record). `project_spoken_name` SHALL be what a voice says for the entry's group in the board language, never `null`: the label the page shows for the group — for a project the display name when one is set, else the group's own name, for a 2.2.0 group its key, and the localized name of "Outside projects". `actor` SHALL be who made the change the entry reports: `owner` when a record of the owner's authority made it, `product` when no record made it or the product wrote the sentence itself, `agent` otherwise; a rename made through the agent's tool and an automatic renumber keep the authority their records carry, and their `actor` follows it. A queued entry a release before a field carried SHALL be delivered with that field filled by the same rules, restored from the record's entry in the snapshot by its id where that entry is reachable, by the simple fallback where it is not. `spoken_text` SHALL be the short sentence for the ear the writing agent gave, which every write of a change text carries, `null` when a record an earlier release wrote holds none. `spoken` SHALL be the sentence a voice says: `spoken_text` when it was given, else `text`, and, when the entry's sentence is the product's template (marked where the record's text was chosen, never read from the authority), the fixed sentence followed by the first sentence of the item's summary when that sentence holds at most 140 code points, and the fixed sentence alone when it is longer, never a cut sentence, while every field of the item stays whole (a sentence ends at `.`, `!`, `?` or `…`, or a full-width form, followed by white space or the end); `spoken` SHALL be `null` for the close the owner's mark of a notice seen makes, known by the `via: "seen"` marker its record carries and never by the sentence, and for an archive no record made whose origin is `time`; `spoken_text` and `text` stand unchanged on both, and the stale mark keeps its sentence. Every item change SHALL carry the item whole: `details`, the item's details exactly as the snapshot item holds them (`null` when it holds none); `changed`, only on an `edited` change, the names of the editable item fields whose value differs between the previous and the current snapshot item, in the editable set's own order (`kind`, `summary`, `details`, `waiting`, `meanwhile`, `deadline`), and `null` on every other op, on an `edited` change of an item the previous snapshot did not hold, on an `edited` change whose item's editable fields all equal the previous snapshot item (there `null` means "not known, or nothing editable differs"), and on an `edited` change of an old queue entry where the previous values are not known; and `answer` and `reason`, the answer text the record of an `answered` change, or of a `closed` or `withdrawn` change that ends with an answer, holds, and the reason a `reopened` change's record holds, read from the record's body through the fold and the snapshot entry by its id, `null` on every other op, where the record carries none, and on a record of another kind whose body carries a stray `answer` field, so a later change of the item does not leak into an earlier one. A queued entry a release before those fields carried SHALL be delivered with them filled: the details from the snapshot item where the item is still on the board, else `null`; `changed` `null`; the answer and the reason from the record's entry where that entry is reachable by its id, else `null`.

#### Scenario: One raise
- **WHEN** an agent raises item `14`, a blocked question in project `alpha`, on a machine with a command
- **THEN** the command's standard input is one JSON document with `schema` 2 and one change with `op` `raised`, `token` `14`, `kind` `question`, `project` `alpha`, `project_spoken_name` `alpha`, `actor` `agent`, `waiting` `blocked`, and `origin` `local`

#### Scenario: Work lines listed apart
- **WHEN** a write changes only the work lines of project `alpha`
- **THEN** `changes` is empty and `line_changes` holds the group's new `now`, `recent` and `next`

#### Scenario: Previous change time
- **WHEN** the previous board change was at 10:00:00 UTC and a batch starts with a change at 10:05:30 UTC
- **THEN** `previous_change_at` is the 10:00:00 instant and `seconds_since_previous` is 330

### Requirement: Each item change has one op

A rebuild SHALL report at most one change per item, with the first `op` that holds of `raised`, `archived`, `reopened`, `closed` or `withdrawn`, `answered`, `renumbered`, `edited` and `stale`, and at most one line change per group whose work lines differ. Nothing else SHALL be a change: an item that stops being stale, an older round's answers, a newer update time alone.

#### Scenario: Answered and renumbered in one rebuild
- **WHEN** one rebuild finds item `1@dev-b` renumbered to `3.1` and answered by the owner
- **THEN** the command receives one change for it, with `op` `answered`, `token` `3.1` and `previous_token` `1@dev-b`

#### Scenario: An item turns stale
- **WHEN** an open item's author wrote its last board record in the group at 09:00 three days ago and a board entry point runs after 09:00 today
- **THEN** the command receives one change with `op` `stale`, `origin` `time`, `at` the 09:00 instant of today, and `actor` `product`

### Requirement: Change times are the times the changes took effect

`at` SHALL be the clock of the record that made the change or, for a change no record made, the instant it took effect (a retention end, a stale time). `seconds_since_previous` SHALL be the whole seconds from `previous_change_at` to the earliest `at` of the batch, never below 0, and `null` when there is no previous change.

#### Scenario: A synced record from a clock that runs behind
- **WHEN** a local change at 10:05 was sent, and a record another device stamped 09:50 then arrives by sync
- **THEN** the next call has that change with `at` 09:50 and `seconds_since_previous` 0

#### Scenario: An item leaves by its retention date
- **WHEN** a closed item kept until 2026-12-01 is folded on 2026-12-02 with nothing else changed
- **THEN** the command receives one change with `op` `archived`, `origin` `time` and `at` the end of 2026-12-01 UTC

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

A dispatcher that gives up on a refresh lock busy past its turns, or a queue write that no read follows, leaves the queue on disk and runs nothing. The next board entry point (a read, a hook or a write) SHALL check the queue and start a dispatcher again, which delivers it: the queue is delayed, not lost, and no dispatcher restarts on its own.

#### Scenario: A lock busy past the dispatcher's turns
- **WHEN** the refresh lock stays busy for about twelve seconds while a batch is queued, so the dispatcher gives up, and the owner then reads the board
- **THEN** that read starts a dispatcher, and its call holds the queued batch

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

A change that arrives by sync SHALL fire the command of every machine that has one, once, when that machine's snapshot refresh first notices it, with `origin` `sync`. No machine is designated; each machine fires for its own snapshot.

#### Scenario: A shard arrives by sync
- **WHEN** another device's shard with a new item arrives and this machine's next board entry point refreshes the snapshot
- **THEN** the command runs with that item as a change of `origin` `sync`

#### Scenario: Noticed once
- **WHEN** two later entry points run with no further change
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
