# hook-waiting-cost Specification

## Purpose

Bounds what an agent waits for: what a hook, a server start and a tool call may read before they answer, with the same answer as before.

## Requirements

### Requirement: A subagent start reads the log once and trusts verified history

The subagent start SHALL read the store log at most once and SHALL not verify again the bytes this machine verified before and that are unchanged since, as a session start does. Its text SHALL be the one an untrusted reading gives.

#### Scenario: The same text
- **WHEN** the same store is read with and without the memory of verified bytes
- **THEN** the two texts are byte for byte the same

#### Scenario: One read
- **WHEN** a subagent starts on a machine that verified the store before
- **THEN** the log is read once, and the count of trusted lines is above zero

#### Scenario: An old line was changed
- **WHEN** a line verified before was changed on disk
- **THEN** the change is found and reported as in an untrusted reading

### Requirement: A hook whose feature is off starts no Bun

For `pretool-orient` and `reground-deliver` the shell and the Windows launcher SHALL start no Bun process when they can prove the feature off: the environment variable is absent or blank, and the machine config is absent or was searched to its end without a hit for the setting's name. A blank variable SHALL mean that the config decides. They SHALL then read their input to its end. In every other case, a doubt or a read error included, they SHALL start the hook as before.

#### Scenario: Never configured
- **WHEN** neither the variable nor the config names the setting
- **THEN** the launcher exits 0 without starting Bun and prints nothing

#### Scenario: A large input
- **WHEN** the feature is off and the host writes a tool result of 1 MB to the hook
- **THEN** the host can write all of it and meets no closed pipe

#### Scenario: A blank variable and a config that switches on
- **WHEN** the variable is blank and the last line of the config, without a line end, is `hook_strict_enabled: "true"`
- **THEN** `pretool-orient` runs as before

#### Scenario: A config that cannot be read
- **WHEN** the config cannot be read, is a folder, or its place depends on a value the launcher does not resolve
- **THEN** the launcher starts the hook, which decides as before

### Requirement: A hook that is off does not wait for ever for its input

A shell launcher that leaves a hook out SHALL not read a terminal, and SHALL leave after a few seconds when its input stays open. A batch file can do neither without another program, so on Windows the host's own limit for the hook ends that wait.

#### Scenario: An input that does not end
- **WHEN** the feature is off and the shell launcher gets a small or a large input that is left open, or a terminal
- **THEN** it exits 0 after a few seconds, on a terminal at once

### Requirement: An edit of the main session loads nothing for subagents

The fallback delivery on an edit SHALL leave before it loads any module of the store when the payload names no subagent.

#### Scenario: An edit of the main session
- **WHEN** the hook receives an edit without `agent_id`
- **THEN** it prints nothing and has loaded no file of `src/core/store`

#### Scenario: A subagent whose start was missed
- **WHEN** a subagent that got no start text makes its first edit
- **THEN** it gets the text once

### Requirement: What a verified prefix yielded is remembered

A device-local memory MAY keep what a prefix of a shard yielded for one question. It SHALL be used only when the bytes of that prefix are proven unchanged by the engine's own check, and only the bytes after it SHALL then be read. It SHALL be kept only from a read without a gap. A prefix that holds a record whose body lies outside the shard SHALL not be reused. Without proof the whole shard SHALL be read. No answer SHALL depend on the order of records or on a clock's guess.

#### Scenario: An older version appends
- **WHEN** a process of 2.7.1 appends a line after the memory was made
- **THEN** the next answer holds it

#### Scenario: A changed prefix
- **WHEN** a byte of the remembered prefix was changed and the size is the same
- **THEN** the shard is read whole

#### Scenario: A body outside the shard
- **WHEN** the body of a record lies in a blob that disappears, is damaged or comes back while the shard keeps its bytes
- **THEN** each answer is that of a full reading

#### Scenario: The memory is lost
- **WHEN** the file is missing, damaged or of another store
- **THEN** the answer is that of a full reading

### Requirement: The daily limit of the decision model is read from memory and tail

The sum of today's spend SHALL equal the sum over the whole ledger, each record counted once however many partitions hold it. It SHALL use the remembered rows of verified prefixes and the bytes after them. The documented cache of 60 seconds SHALL stay. A ledger that cannot be read, or lacks a shard this machine read before, SHALL count as over the limit.

#### Scenario: A clock that was set back
- **WHEN** a record of today is followed by many records of yesterday
- **THEN** the sum holds it

#### Scenario: Midnight
- **WHEN** calls were recorded at 23:59 and at 00:01 UTC and the sum is asked at 00:02
- **THEN** it holds the second call alone

#### Scenario: A long history
- **WHEN** the ledger holds a year of records, was read once before, and grew by ten lines
- **THEN** the ten lines are parsed and the older ones are not

#### Scenario: A shard is gone
- **WHEN** a shard of the ledger that was read before is missing, and neither was its device retired nor did a compaction replace it
- **THEN** no paid request is sent until it is back

### Requirement: The dream digest line comes from memory and tail

The line on the last finished dream that changed rules SHALL be found in every server that announces it from the remembered passes of verified prefixes and the bytes after them. A session start, which reads the log for its other digests, SHALL take the line from that one reading. The line SHALL equal the one a full reading gives. Whether a pass is finished on this device, and the quiet questions of the board, SHALL stay live.

#### Scenario: A pass of an older process
- **WHEN** a process of 2.7.1 finishes a dream that changed rules
- **THEN** the next session start names it

#### Scenario: None of the remembered passes is finished here
- **WHEN** the remembered passes were all made by another device and the log holds older ones
- **THEN** the log is read whole

### Requirement: The record of the quote check does not hold up the turn

The advice of the quote check SHALL be printed without waiting for its presence record to be written into the brain. The record SHALL be handed to the capture worker before the advice goes out; where it cannot be handed over, the hook SHALL try to write it before the advice. A checked turn SHALL end with one record, and with none only where both failed. A worker of 2.7.1 SHALL leave the entry alone for the 14 days an entry may wait, then remove it with a notice, as any other.

#### Scenario: The worker is killed
- **WHEN** the worker dies after it wrote the record and before it removed the entry
- **THEN** the next worker leaves one record for that turn

#### Scenario: Two equal answers
- **WHEN** two turns of one session end with the same text
- **THEN** two records exist

#### Scenario: A private answer
- **WHEN** the checked answer rests on a private source
- **THEN** its record lies in the private partition, as before

#### Scenario: No outbox
- **WHEN** the outbox cannot be written
- **THEN** the failure is audited, the hook writes the record itself, and then the advice is printed

#### Scenario: Neither the outbox nor the brain takes the record
- **WHEN** the record can be neither handed over nor written
- **THEN** the advice is printed all the same, and the failure is told after it

#### Scenario: The session has ended
- **WHEN** the record of a check waits behind the end of its session
- **THEN** the session counts as ended, and its lines leave the board as they do without the record

#### Scenario: The hook is killed after its advice
- **WHEN** the hook is killed once its advice is out
- **THEN** the record waits in the outbox, and the next worker writes it

### Requirement: A record that waits keeps its brain and its verdict

A handed-over record SHALL be written into the brain its turn was checked in and into no other one; while that brain is not served, its entry SHALL wait as long as entries are kept. A record that rests on a note that was private at the check SHALL stay private, whatever becomes of the note before the write.

#### Scenario: The note is opened before the write
- **WHEN** a checked note was private and is opened to everyone before the worker writes the record
- **THEN** the record lies in the private partition alone

#### Scenario: The note is opened before a migration
- **WHEN** the record of a private note was written into the log of a vault, by the worker or by the hook itself, and the note is opened before the vault is migrated
- **THEN** the migration puts the record into the private partition alone

#### Scenario: The machine is set to another vault
- **WHEN** the configured vault changes while the record waits
- **THEN** the record is written into the vault of the check, and the other vault holds none

#### Scenario: The brain of the check is away
- **WHEN** the vault or the store of the check cannot be reached
- **THEN** the entry waits without spending an attempt, and is written once when it is back

### Requirement: brain_context reads the log once

One call of `brain_context` SHALL read and verify the store log at most once and SHALL keep nothing on disk that a later call trusts.

#### Scenario: The counters of one call
- **WHEN** `brain_context` answers on a store with applied rules and a maintenance flag
- **THEN** the log was read once and the answer equals the one two readings gave
