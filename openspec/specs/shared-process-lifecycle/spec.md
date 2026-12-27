# shared-process-lifecycle Specification

## Purpose

How the sessions of one user share one server process: how it starts, takes over, ends, and what a session sees when it goes away.

## Requirements

### Requirement: One process accepts sessions for one user and configuration
For one OS user, code root, version and machine configuration, at most one shared process SHALL accept sessions at any time, however many sessions start at once and in whatever order starts, stops, hand-overs and crashes happen.

#### Scenario: Two sessions start at once
- **WHEN** two forwarders for the same user and configuration start at the same moment and no process runs
- **THEN** both sessions are served by one process, and no second process stays

#### Scenario: A process handed over
- **WHEN** a process hands over while it serves two sessions
- **THEN** the next process accepts new sessions, and the first one serves its two sessions until they end and then exits

#### Scenario: The lock file is removed
- **WHEN** a cleaner removes the lock file of a process that serves, and another process starts
- **THEN** the first process goes on serving, and the second one leaves

### Requirement: A held lock means a running holder
A start SHALL treat the single-instance lock as held only when another process holds it. Every other failure to take the lock SHALL be reported with its cause, SHALL NOT be reported as a running process, and the session SHALL run a server of its own.

#### Scenario: Another process holds the lock
- **WHEN** a second process starts while the first one serves
- **THEN** the second one reports that another process serves and exits with code 0

#### Scenario: The file system has no locks
- **WHEN** a process starts and the operating system answers that the file cannot be locked
- **THEN** it reports the cause, exits with code 2 and serves nothing, `o2b doctor` names no running holder, and the session is served by a server of its own

### Requirement: A start beside an ending process is served
A process that finds the lock held while nobody answers on the address SHALL wait for the lock for at most five seconds and take it when it becomes free. A process that stops SHALL let the lock go without waiting for running calls. A session whose process ended before it answered SHALL be served by another one within the same budget.

#### Scenario: A start while the last process stops
- **WHEN** a process has closed its address and still holds its lock, and a session starts
- **THEN** the session is served by the new process

#### Scenario: A drain behind a long call
- **WHEN** a process drains while one session runs a call that takes six seconds
- **THEN** the other sessions are served by a new process at once, and the call still gets its answer, since it ends within the drain deadline of ten seconds

### Requirement: The watch service is never lost to a start of a session
The start of the watch service SHALL leave with success only when a watch service runs for the same user and configuration. Where a process holds the place for five seconds and answers nobody, the start SHALL exit with code 3, so that its unit starts it again.

#### Scenario: A session's process is faster
- **WHEN** the watch service asked a process to hand over and the process of a new session takes the lock first
- **THEN** the watch service asks that one too and takes its place

### Requirement: A stuck call holds nobody else
When a call has waited one minute for its turn behind calls of other sessions, the process SHALL let every session without a running call go to a new process, and SHALL answer the waiting calls with an error that says they were not carried out. Such a call SHALL NOT be carried out afterwards.

#### Scenario: A write that never ends
- **WHEN** a write of session A hangs and session B writes a note
- **THEN** after one minute B reads that its note was not written, its next call is served by another process, and the note does not appear later

### Requirement: One wait holds the other sessions for a short time
Between two turns of its event loop the process SHALL wait at most three seconds in all for locks and synchronous commands, a quarter of a second more to release a lock or record a skipped write, three more for commands that start late (one second each), three at a statement of the search index, and fifteen in all for the programs that pack a recovery point. Outside these limits, the command that closes a file to other accounts again after its rights were reset SHALL get up to ten seconds.

#### Scenario: A lock another program keeps
- **WHEN** four sessions write at the same moment and another program keeps the lock they all need
- **THEN** each write is refused after it waited for the lock for at most three seconds in its turn, and a ping of a fifth session is answered between them

#### Scenario: A path whose rights were reset
- **WHEN** on Windows the rights of a file only its owner may read were reset and the time for commands is spent
- **THEN** the command that closes the file to other accounts again still gets up to ten seconds, since the file would stay open without it

### Requirement: A silent process is given up
While a session waits for an answer and its input is open, the forwarder SHALL ask after five seconds without a byte from the process whether it is there. After 25 seconds without any answer the session SHALL read one error for each call in flight, which says that it may have been carried out, and SHALL go on with a server of its own. The calls SHALL NOT be sent again.

#### Scenario: The process is stopped
- **WHEN** the shared process is stopped by a signal while a session waits for an answer
- **THEN** the session reads the error after about 25 seconds, its next call is answered, and the lost call is carried out at most once

#### Scenario: A long call
- **WHEN** a call takes two minutes and the process answers the question meanwhile
- **THEN** the session keeps waiting and gets its answer

### Requirement: Only sessions with the same surroundings share
A session SHALL join a shared process only when what its host handed down (rights, limits, namespaces, confinement) is the same as what the process was started with. A value that cannot be read SHALL count as different.

#### Scenario: A confined host
- **WHEN** a host that allows its sessions no write starts the first session, and an ordinary host starts another one
- **THEN** the second session does not share that process, and its writes work

### Requirement: A stopping process sends no session away for good
A session refused because the process is stopping or handed over SHALL be tried again within the start budget and be served by the next process. A refusal for any other reason SHALL lead to a server of the session's own at once.

#### Scenario: A hello meets a draining process
- **WHEN** a session's hello is refused because the process is draining
- **THEN** the session is served by the next shared process

#### Scenario: A hello with another process-wide variable
- **WHEN** a session's hello is refused because a process-wide variable differs
- **THEN** the session runs a server of its own without asking again

### Requirement: Each call acts as its own connection
Every call SHALL run with the scope, folder, environment and identity its connection had when it was opened, whichever connection called before or calls at the same time.

#### Scenario: Two sessions in two folders
- **WHEN** a session in folder A and a session in folder B each write a note at the same moment
- **THEN** each note carries the identity and the project of its own session

#### Scenario: Another proxy
- **WHEN** a session names another proxy than the process runs with
- **THEN** the session runs a server of its own, and `o2b doctor` names the variable

### Requirement: A call lost with its process is answered once and never repeated
When a process ends while a call runs, the call SHALL be answered with one error that says it may have been carried out, and SHALL NOT be sent to another process.

#### Scenario: A crash after the write
- **WHEN** a process ends by force after it carried out a write and before it answered
- **THEN** the session reads one error for that call, the write exists once, and the next call is served

### Requirement: An idle process ends and never drops a session
A process that no watch service holds SHALL exit `mcp_shared_idle_exit_s` seconds (600 by default) after its last session ended, and SHALL NOT exit for idleness while a session is open or being opened. While it idles without a watch module it SHALL write nothing to disk.

#### Scenario: The last session ends
- **WHEN** the last session ends and no other comes for ten minutes
- **THEN** the process exits and leaves no address file

#### Scenario: A quiet session
- **WHEN** a session stays open for hours without a call
- **THEN** the process keeps running and its next call is answered
