# capture-outbox Specification

## Purpose

How an event of a session is kept until its capture has succeeded, so that a slow or broken capture loses nothing and stores nothing twice.

## Requirements

### Requirement: An event leaves the outbox after its capture

The capture hook SHALL write each event to an outbox of this device and return without waiting for its capture. An event SHALL leave the outbox only when its capture succeeded, when the capture boundary ignores its session, when nothing on this machine can hold it, or when it expired. When the event cannot be written to the outbox, the hook SHALL capture it itself. The line that records an event SHALL be written only when the store refused none of its facts and signals.

#### Scenario: A store that cannot be written

- **WHEN** the store refuses writes during a prompt, and accepts them at the next hook run
- **THEN** the event of the first prompt is captured by that run

#### Scenario: A fact is refused and the rest is not

- **WHEN** the store refuses one of two facts of an event and accepts writes again
- **THEN** the event stays in the outbox, and the next run stores the second fact and one line

#### Scenario: A worker that is killed

- **WHEN** the process that captures an event is killed at any point
- **THEN** the event is captured by the next run, and no text is left in the temporary folder

#### Scenario: A full outbox

- **WHEN** the outbox holds its limit of entries
- **THEN** the hook captures the event itself and removes no waiting entry

### Requirement: A repeated capture stores nothing twice

A capture that is repeated after a crash SHALL leave the same signals, facts and lifecycle lines as one capture. Two events with equal content SHALL stay two events, except a session end that the host reported twice.

#### Scenario: A crash before the removal

- **WHEN** the worker dies after the lifecycle line was written and before the entry was removed
- **THEN** the next run removes the entry and writes no second line

#### Scenario: A session end that fires twice

- **WHEN** the host runs the hook twice for one session end
- **THEN** the store holds one lifecycle line for it

#### Scenario: The second firing is captured first

- **WHEN** an end hook fires twice and the later entry is captured before the earlier one
- **THEN** one line records the end, and the other parts of the end have run

#### Scenario: A resume that could not be captured lies between two ends

- **WHEN** a session ends, is resumed and ends again within ten minutes, and the entry of the resume is parked
- **THEN** both ends are recorded

#### Scenario: The resume between two ends was lost

- **WHEN** a session ends, is resumed and ends again within ten minutes, and neither the outbox nor the log holds an event of the resume
- **THEN** both ends are recorded, because the transcript grew between them

#### Scenario: A resumed session

- **WHEN** a session ends, is resumed, gets a further turn and ends again
- **THEN** both ends are recorded

### Requirement: A broken event does not hold up the others

An event that cannot be read, or whose capture failed or crashed three times, SHALL be set aside with a note that names the kind of error and the time and holds nothing of the event's text. A write refused for a temporary cause SHALL not count as a failure of the event; a lasting refusal SHALL. Doctor and the next session start SHALL name events that were set aside.

#### Scenario: A malformed event before a valid one

- **WHEN** a malformed event lies in the outbox before a valid one
- **THEN** the first is set aside and the second is captured

#### Scenario: A long outage

- **WHEN** the store refuses writes during ten hook runs
- **THEN** every event still waits, and none was set aside

### Requirement: The outbox is private to this device

The outbox SHALL lie in the state folder of this device, readable only by its owner, and SHALL never be synchronised. An entry SHALL hold only the fields of the event a capture reads and the named settings of the session, never the environment. Credentials, one-time codes and login links SHALL be hidden before the entry is written. A dream session SHALL leave no entry.

#### Scenario: A key in the environment

- **WHEN** the hook runs with an access key in a variable of Open Second Brain
- **THEN** no file of the outbox holds it

#### Scenario: Settings that cannot be read

- **WHEN** the settings of the store cannot be read while an event waits
- **THEN** the event stays in the outbox and is captured once they can be read

#### Scenario: A store that is damaged

- **WHEN** an event waits on a machine without a vault, and the identity of its store cannot be read
- **THEN** the event is not dropped as on a machine without a store, and is set aside with the reason after three attempts

#### Scenario: One vault out of reach

- **WHEN** the oldest event belongs to a store that cannot be written and a newer one to a store that can
- **THEN** the newer one is captured and the older one waits

#### Scenario: The folder of the session is gone

- **WHEN** a session ran in a folder linked to a vault, and the folder is removed before its events are captured
- **THEN** they are stored in that vault under the project of the folder, and the work lines of the session end
- **AND** when that vault is gone as well, they are set aside with that reason and stored nowhere else, except on a machine whose brain is the store, which captures them there

#### Scenario: Signals that wait for approval

- **WHEN** new signals wait for approval and the capture of an event is repeated
- **THEN** each signal waits once

#### Scenario: The worker cannot be started

- **WHEN** the start of the worker fails
- **THEN** the hook captures the event itself

#### Scenario: A worker on Windows names itself

- **WHEN** a worker on Windows takes the lock of the outbox
- **THEN** it learns the start time of its own process before it holds the mutex of the lock, from the system library and without another program, or from PowerShell where its runtime cannot reach the library
- **AND** the time equals the one an earlier release recorded for the same process

#### Scenario: A credential in a prompt

- **WHEN** the person sends a prompt that holds an access key and a one-time code
- **THEN** neither is in any file of the outbox at any moment, and the rest of the prompt is captured

#### Scenario: A suppressed message with a code

- **WHEN** a suppression pattern matches a part of the prompt that is hidden before the entry is written
- **THEN** the message is suppressed as before, and the entry does not hold it

#### Scenario: A file the session writes

- **WHEN** a session writes a file with an edit tool
- **THEN** the content of that file is in no entry

#### Scenario: The worker of a dream session

- **WHEN** an ordinary session leaves an event and the next worker is started by a dream session
- **THEN** the event is captured as an event of the ordinary session

#### Scenario: An event of another vault

- **WHEN** a session with vault A leaves an event and a session with vault B starts the next worker
- **THEN** the event is captured into A under the name of its own agent

### Requirement: A session end does not depend on the host's time limit

A host SHALL start one hook of Open Second Brain at a session end. The capture, the end of the session's lines on the pulse board and the promotion of recall gaps SHALL run in the process that hook starts, and SHALL complete when the host ends the hook.

#### Scenario: A capture longer than the limit

- **WHEN** a session ends on a host with a limit of 3 seconds and its capture takes 8 seconds
- **THEN** the hook has returned inside the limit and the capture is in the store afterwards

#### Scenario: The hook's processes are killed

- **WHEN** the host kills the hook and its process group after the hand-over
- **THEN** the capture is completed

#### Scenario: A worker killed between the parts of an end

- **WHEN** the worker dies after the capture of a session end and before the end of the session's pulse lines
- **THEN** the next run ends the lines and writes no second capture

#### Scenario: A session resumed while its end is captured

- **WHEN** the start that resumes a session reaches the outbox after the line of its end is written and before the part that ends its pulse lines begins
- **THEN** the pulse lines of the running session stay

#### Scenario: Two firings wait and nothing else

- **WHEN** both firings of one end wait in the outbox
- **THEN** the session does not count as resumed, and its pulse lines end

#### Scenario: The resume was captured before the end

- **WHEN** the end of a session is captured after the log already holds the start that resumed it
- **THEN** the pulse lines and the focus of the running session stay

#### Scenario: A session resumed before its end was handled

- **WHEN** a session is resumed while its earlier end still waits in the outbox
- **THEN** the end is captured and the pulse lines of the running session stay

#### Scenario: The next session has the launcher's name of the one that ended

- **WHEN** an end is captured after another session under the same launcher's name has begun, by the outbox or by the log
- **THEN** the pulse lines under that name stay, and the focus of the session that ended is cleared

#### Scenario: A new session right after a cleared one

- **WHEN** handoff notes are on and a session is cleared
- **THEN** the start of the next session waits at most half a second for the note of the first
