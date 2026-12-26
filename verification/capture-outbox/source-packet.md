# Source packet of the capture outbox

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
capture outbox of Open Second Brain. Every invariant of `invariants.md` is written
from the clauses quoted here and from the public declarations named at the end,
never from the implementation or its tests. The documents are the
specification `capture-outbox` and the design of the change `capture-own-words`.
Three dots mark a part left out.

## S1. An event leaves the outbox after its capture

Specification, requirement "An event leaves the outbox after its capture".

> An event SHALL leave the outbox only when its capture succeeded, when the capture boundary ignores its session, when nothing on this machine can hold it, or when it expired.

> The line that records an event SHALL be written only when the store refused none of its facts and signals.

> **WHEN** the store refuses one of two facts of an event and accepts writes again
> **THEN** the event stays in the outbox, and the next run stores the second fact and one line

> **WHEN** the process that captures an event is killed at any point
> **THEN** the event is captured by the next run, and no text is left in the temporary folder

## S2. A repeated capture stores nothing twice

Specification, requirement "A repeated capture stores nothing twice".

> A capture that is repeated after a crash SHALL leave the same signals, facts and lifecycle lines as one capture. Two events with equal content SHALL stay two events, except a session end that the host reported twice.

> **WHEN** the worker dies after the lifecycle line was written and before the entry was removed
> **THEN** the next run removes the entry and writes no second line

> **WHEN** the host runs the hook twice for one session end
> **THEN** the store holds one lifecycle line for it

> **WHEN** an end hook fires twice and the later entry is captured before the earlier one
> **THEN** one line records the end, and the other parts of the end have run

> **WHEN** a session ends, is resumed and ends again within ten minutes, and the entry of the resume is parked
> **THEN** both ends are recorded

> **WHEN** a session ends, is resumed and ends again within ten minutes, and neither the outbox nor the log holds an event of the resume
> **THEN** both ends are recorded, because the transcript grew between them

## S3. A refused write is no failure of the event

Specification, requirement "A broken event does not hold up the others".

> An event that cannot be read, or whose capture failed or crashed three times, SHALL be set aside with a note that names the kind of error and the time and holds nothing of the event's text. A write refused for a temporary cause SHALL not count as a failure of the event; a lasting refusal SHALL.

> **WHEN** the store refuses writes during ten hook runs
> **THEN** every event still waits, and none was set aside

`refusalParksNothing` is about the refusals for a temporary cause. A lasting one is an
attempt that failed. So is the refusal of a vault the store is not bound to, once half of
the outbox is taken.

## S4. The parts of a session end

Specification, requirement "A session end does not depend on the host's time limit".

> The capture, the end of the session's lines on the pulse board and the promotion of recall gaps SHALL run in the process that hook starts, and SHALL complete when the host ends the hook.

> **WHEN** the worker dies after the capture of a session end and before the end of the session's pulse lines
> **THEN** the next run ends the lines and writes no second capture

> **WHEN** both firings of one end wait in the outbox
> **THEN** the session does not count as resumed, and its pulse lines end

## S5. The session that runs again

The same requirement.

> **WHEN** a session is resumed while its earlier end still waits in the outbox
> **THEN** the end is captured and the pulse lines of the running session stay

> **WHEN** the end of a session is captured after the log already holds the start that resumed it
> **THEN** the pulse lines and the focus of the running session stay

> **WHEN** the start that resumes a session reaches the outbox after the line of its end is written and before the part that ends its pulse lines begins
> **THEN** the pulse lines of the running session stay

## S6. The steps of a worker

Design, decision 2.4.

> Take the lock of the entry's session, named by the hash of the session in the file name. ...

> Rename the entry to the next attempt. The process that captures holds the lock of the session: when a worker is stopped while its child still captures, the next worker leaves every entry of that session alone.

> At every attempt, in the process that captures and under the lock, look for the entry's `id` in the lifecycle log

Design, decision 2.5.

> An end is a second firing when all of this holds: the nearest other lifecycle line of its session, before or after it, is itself an end at most ten minutes away; no event of the session that is not an end lies between the two, neither as a line nor as an entry of the outbox, waiting or parked; and the transcript had the same size at both. A second firing writes no second line, and its two end parts run all the same.

Design, decision 2.7.

> The outbox is asked once more right before the end of the pulse lines, because a session can be resumed while its end is being captured.

## S7. Public declarations

Declarations only: `CaptureEntry` with `id`, `at`, `payload` and `transcriptBytes`;
`writeCaptureEntry`, `drainCaptureOutbox` and `captureClaimedEntry` with
`CaptureSteps` (`capture`, `endParts`), `CaptureOutcome` (`done`, `refused`,
`unfinished`), `CaptureContext` (`othersAt`, `resumed`, `relaunched`) and
`CAPTURE_MAX_ATTEMPTS`;
`findLifecycleLine` with `byEventId`, `endedWithin` and `resumedAfter`.
