# Invariants of the capture outbox

The five definitions of the capture outbox model of Open Second Brain. Each has one
sentence, its sources in `source-packet.md`, hand-worked pairs that differ in one
fact, its status under rule 11 of [the verification rules](../../docs/verification.md),
and its controls and witnesses in `checks.json`.

The events are those of `decisions.md`: `end`, its second firing `echo`, the start
`resume` of the resumed session, and that session's own end `end2`.

## Statuses

Every row is **conformant**, not yet gated: the gate is the run of the pull request.
It has a source, a pair, negative controls that report `FAIL` and reachable witnesses
that report `FAIL`, all at the bound of the row. Its kept traces in `traces/` are
derived from the model and replay against the code
(`tests/verification/capture-outbox/replay.test.ts`). Its generated property holds on
the code and reaches every counted situation (`properties.test.ts` beside it), and
each of its seeded faults in `faults/` makes that property report its wrong result
(`fault-proofs-<invariant>.test.ts`).

## The rows

| Definition            | Sentence                                                                                                                                     | Sources | Witnesses                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------- |
| `noEventLost`         | An event that left the outbox has its fact and its line in the store, where the line of the other firing stands for both firings of one end. | S1, S2  | `neverLeftAfterRefusal`, `neverLaterEndLeft` |
| `oneLinePerEvent`     | No event has two lines, and the two firings of one end have one line together.                                                               | S2, S6  | `neverFoundLine`, `neverSecondFiring`        |
| `refusalParksNothing` | An event is parked only after three attempts that failed or crashed.                                                                         | S3      | `neverRefusedToTheLimit`                     |
| `endPartsRun`         | An end that left the outbox has promoted its gaps and ended its pulse lines, except those of a session that runs again.                      | S4      | `neverEndLeftAfterCrash`                     |
| `runningSessionKept`  | The pulse part never runs for an end whose session runs again and whose start reached the outbox.                                            | S5      | `neverOmitted`                               |

## The controls

Each control is the same machine with one rule weakened. It begins in one initial
state, the one its violation needs (`decisions.md`, "Initial states").

| Module                 | Rule                       | Begins in      | Breaks                | What the rule does                                                     |
| ---------------------- | -------------------------- | -------------- | --------------------- | ---------------------------------------------------------------------- |
| `removalControl`       | `REMOVE_FIRST`             | `fresh`        | `noEventLost`         | The event is removed before its capture                                |
| `refusedFactControl`   | `LINE_AFTER_REFUSAL`       | `worn`         | `noEventLost`         | The line is written after a refused fact                               |
| `parkedStartControl`   | `LOG_ALONE`                | `behindParked` | `noEventLost`         | A second firing is judged by the log alone, without the outbox         |
| `sizeControl`          | `NO_SIZE`                  | `behindLost`   | `noEventLost`         | The size of the transcript is not compared                             |
| `noLookControl`        | `NO_LOOK`                  | `refused`      | `oneLinePerEvent`     | The log is not asked for the event                                     |
| `secondAttemptControl` | `LOOK_FROM_SECOND_ATTEMPT` | `refused`      | `oneLinePerEvent`     | The log is asked from the second attempt on                            |
| `workerLockControl`    | `WORKER_HOLDS_LOCK`        | `orphaned`     | `oneLinePerEvent`     | The worker holds the lock while its child captures                     |
| `eventLockControl`     | `LOCK_PER_EVENT`           | `orphaned`     | `oneLinePerEvent`     | The lock is that of the event, not of its session                      |
| `lateEndControl`       | `EARLIER_LINE_ONLY`        | `echoed`       | `oneLinePerEvent`     | A second firing looks for an earlier end only                          |
| `refusalControl`       | `REFUSAL_COUNTS`           | `worn`         | `refusalParksNothing` | A refused write counts as an attempt                                   |
| `foundLineControl`     | `FOUND_ENDS_ALL`           | `refused`      | `endPartsRun`         | A line that is found ends the event without its end parts              |
| `laterFiringControl`   | `ANY_LATER_EVENT`          | `refused`      | `endPartsRun`         | A later end counts as a resume                                         |
| `resumeControl`        | `WAITING_ALONE`            | `aside`        | `runningSessionKept`  | Only a start that waits counts as a resume, not a parked one or a line |
| `earlyResumeControl`   | `RESUMED_AT_LOOK`          | `refused`      | `runningSessionKept`  | The resume is asked for at the first look, not before the pulse part   |

## Pairs worked by hand

"Left" and "right" differ in the one fact in **bold**. The results follow from the
quoted sources.

1. `noEventLost`. An event is captured once and nothing follows. Left: the store
   takes its fact. Right: the store **refuses** the fact. S1 lets an event leave
   only after its capture succeeded and writes the line only when nothing was
   refused. Left: the event has left, one fact, one line. Right: the event waits
   and has no line.
2. `noEventLost`, two ends. `end` was captured, `end2` follows two minutes later.
   Left: the start between them is **parked**. Right: there was **no** start, and
   the second end is a second firing. S2 records both ends on the left and one on
   the right.
3. `oneLinePerEvent`. A worker dies and the next one takes the event. Left: it died
   **before** the line. Right: it died **behind** the line. S2 asks for one line in
   both. Left: the second attempt writes it. Right: the second attempt writes none.
4. `refusalParksNothing`. An event is taken three times. Left: the store
   **refuses** each time. Right: the worker **crashes** each time. S3 leaves the
   first waiting and parks the second.
5. `endPartsRun`. A worker dies behind the line of an event, and the next one finds
   the line. Left: the event is a **start**. Right: it is an **end**. S4 lets the
   first leave at once; the second leaves after its lines on the pulse board ended
   and its gaps were promoted.
6. `runningSessionKept`. An end is captured while another event of its session
   waits. Left: the other event is the **second firing**. Right: it is the
   **start** of the resumed session. S4 ends the lines on the left, S5 keeps them
   on the right.
