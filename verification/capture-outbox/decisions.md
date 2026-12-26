# Decisions of the capture outbox model

The choices of the capture outbox model of Open Second Brain and why they were made.
The rules are those of [the verification rules](../../docs/verification.md); the
design is part 2 of the change `capture-own-words`.

## Boundary

Inside the model are four events of one session: its end, the second firing of
that end, the start of the resumed session and its own end. Each is nowhere,
waiting with its count of attempts, parked, gone, or, for the start, lost before
it was written. The store is open or closed and holds the facts by content, the
lines and the two end parts by event. One worker runs at a time, with a child that
captures for it and may outlive it. The environment chooses which event is written
next and when, late ends included, which event a worker takes, whether it captures
it itself or starts a child, when the store closes and opens, and when the worker
or the child dies, between any two steps.

## Outside the model

Entries that cannot be read, the expiry and the limits of the outbox, its privacy,
several stores of which one is closed, events of other sessions, the text of facts
and the start of the worker. Tests of the outbox and of the hook hold these. One
fact stands for all facts and signals of an event: they are all written before the
line and share one rule.

## What the model changed in the design

The first version of the model followed the design as it was first written. Six of
its rules broke an invariant. Each trace is kept in `traces/`, each old rule is a
control, and the design holds the repaired rule. Read under rule 8 of the
verification rules, each is a defect of the design.

1. The log was asked from the second attempt on. A refused end part takes the
   attempt back, so the next first attempt wrote a second line. Now the log is
   asked at every attempt. Trace `refused-parts-again`.
2. The lock was that of the event. A child that outlived its worker captured the
   first firing while the next worker captured the second, and neither saw the line
   of the other. Now the lock is that of the session. Trace
   `child-beside-second-firing`.
3. A second firing was judged by the log alone. The start between two ends was
   parked, so it had no line, and the second end was dropped. Now the outbox is
   asked too, its parked entries included. Trace `end-behind-parked-start`.
4. A second firing looked for an earlier end only. The later firing may be captured
   first; the earlier one then wrote a second line. Now the look goes both ways.
   Trace `late-first-firing`.
5. A session counted as resumed when any later event of it waited. A waiting second
   firing left the pulse lines standing for good, and a start that was already
   captured or parked was not seen. Now only an event that is no end counts, in the
   outbox and in the log. Traces `end-before-second-firing` and
   `late-end-of-resumed-session`.
6. The resume was asked for once, before the facts. A session that was resumed
   while its end was being captured lost its lines. Now the outbox is asked again
   right before the pulse part. Trace `resumed-behind-the-look`.

## The size of the transcript

A start that is lost before it is written leaves no trace in the log or the outbox,
and its session's own end then looks like a second firing of the end before. The
two are told apart by the size of the transcript, which the resumed session made
grow. The model compares the sizes only in that case. While the start is known the
sizes count as equal, which is the harder case: the other conditions then have to
tell the ends apart alone. The trace is `end-behind-lost-start`, the control
`sizeControl`.

## Two workers

The model holds one worker at a time, because the outbox has a lock for its worker.
A second worker is the next one after a crash, and it meets the child the dead one
left: that is where two processes capture at the same time. A first version of the
model had two workers and a child side by side, without the lock of the outbox. It
needed at least six times the time for six steps, each measured once on a loaded
machine, and was given up for the budget of rule 13. What this leaves out is a hook that captures its own waiting entry beside
a running worker. It takes the same lock of the session, so its capture lies before
or behind the other one, with one exception, named in the third assumption below.

## Assumptions

1. A living holder of a lock is never judged dead: a stated deviation from rule 3.2
   of the verification rules. The lock names the process and its start, and one whose
   start cannot be compared counts as living (`unknownHolderIsLive`). Only a record
   that cannot be read goes by its age, because its writer died while writing it. What
   is left out is a writer that was only stopped for that long, and a holder whose
   process the next one cannot see, as in another container on the same folder. Then
   two processes can capture the two firings of one end side by side, and
   `oneLinePerEvent` does not hold: the end can have two lines. No event is lost.
2. The start of a resumed session is written before the later end of that session,
   because the host waits for the hook of a start. An end may be written late,
   behind its second firing or behind the start.
3. The lock goes from a worker to its child and back in one step. In the code the
   worker gives it up and the child takes it. A hook that captures its own entry in
   that moment can make the child find the lock taken. Its capture did not begin
   then, and the code gives the attempt back.
4. The pulse part asks for the resume and acts in one step. A start that arrives
   while the part already runs is not seen; the running session writes its lines
   again with its next change.
5. An event the hook captures inline because the outbox is full or cannot be
   written takes no lock of the session. Its line can appear between the two looks
   of another capture. There is no rule for it.
6. Both firings of an end have the same size of the transcript. A host that writes
   to the transcript between them gives the end two lines; a doubled line is
   preferred to a lost event.
7. Two ends without a transcript whose start was lost cannot be told apart.
8. The two ends of different runs lie within ten minutes of each other. Farther
   apart the time alone tells them, so this is the harder case.
9. The model has one session. A launcher can name several in a row, and they share
   their lines on the pulse board. A later event of such a session that is no end is,
   for the pulse part, the step `resume`: it waits, was parked or has its line. For
   whether an end is a second firing it is nobody's event, since that asks for the
   session of the host. `tests/hooks/session-end-worker.test.ts` holds the first and
   `tests/core/brain/lifecycle-line.test.ts` the second.

## Initial states

A history begins in one of nine states:

1. `fresh`: nothing happened;
2. `refused`: the first end has its line and the store refused its two parts;
3. `ended`: the first end has left the outbox;
4. `aside`: the same, and the start of the resumed session was parked;
5. `echoed`: the second firing left the outbox before the first was written;
6. `orphaned`: a child is about to capture the first end and its worker is dead;
7. `behindParked`: as `aside`, and the end of the resumed session waits;
8. `behindLost`: the first end has left the outbox, the start behind it was lost, and
   the end of the resumed session waits;
9. `worn`: the start of the resumed session crashed twice and waits, and the store is
   closed.

They let a short bound reach what else needs up to sixteen steps. For each but `fresh`
a kept trace leads there from `fresh`, and a test compares its last state with the
initial state, so no state is assumed that the machine cannot reach.

The model and its witnesses begin in all nine (`STARTS`), but `noEventLost` is checked
in four parts of them, each with a control and a witness of its own at the same bound:

1. `modelFirstEnd`, the first end and nothing behind it: `fresh`, `refused`, `ended`;
2. `modelInterrupted`, a capture that was cut off: `orphaned`, `worn`;
3. `modelParkedStart`, a start that was parked: `aside`, `behindParked`;
4. `modelTwoEnds`, two ends with no start between them in the outbox: `echoed`,
   `behindLost`.

A history begins in one initial state, so the histories of the four parts together are
those of all nine, and the parts prove what the one check proved. A test holds that every
state is in exactly one part and that a control begins in the part it guards. Each of the
four weakened rules was also seen to fail from all states of its part.

A control begins in the one state its violation needs, which its row in `invariants.md`
names. Its histories are a part of those of the same machine with all nine, so a
violation it shows is one there too. It only finds it sooner: the two slowest took 19 seconds this way and 44 to 46 before.

## Guided export

The machine is parameterized by `rule`, `STARTS`, `guided`, `INITIAL` and `SCHEDULE`.
The ordinary model and the controls take `guided = false` with an empty schedule. The
trace export takes `guided = true` with one named schedule, which narrows each
choice to the scheduled value and leaves every guard and rule unchanged. Every use
of `guided` is one of three forms, which
`tests/verification/capture-outbox/guided.ts` checks:

1. a choice `nondet <name> = <domain>.filter(c => not(guided) or c == <scheduled choice>).oneOf()`, the whole line;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

A kept trace is one run and costs little to check, so it may be longer than the
bound of the checker, up to 24 steps.

## Model layout

`model.qnt` holds the pure definitions, the one machine with its invariants and
witnesses, and the ordinary model. `controls.qnt` holds the fourteen controls, each
an instance of the same machine with one weakened rule (`invariants.md`, "The
controls"). The variables `crashes`, `refusals`, `found`, `seconds`, `omitted` and
`endedRunning` only record what happened for the invariants and the witnesses; no
guard reads them.

## Bounds

The table is held to `checks.json` by a test. Every row has the four events, one
worker with one child, three attempts and the nine initial states, and one bound. The
four parts of `noEventLost` share its row.

| Definition          | maxSteps | The longest control or witness                                                  |
| ------------------- | -------- | ------------------------------------------------------------------------------- |
| noEventLost         | 8        | `neverLeftAfterRefusal` from `worn`: a refusal and a whole capture, seven steps |
| oneLinePerEvent     | 8        | `eventLockControl`: the second firing is written and captured beside the child  |
| refusalParksNothing | 8        | `neverRefusedToTheLimit`: the last refused attempts, from `worn`                |
| endPartsRun         | 8        | `neverEndLeftAfterCrash`: a crash and a whole attempt behind the line           |
| runningSessionKept  | 8        | `resumeControl`: a second firing is written and captured behind a parked start  |

The states `behindParked`, `behindLost` and `worn` let six steps reach what else takes
nine, so every control and every witness lies inside the bound. What the checks do
not cover:

1. a history of nine or more steps from each initial state. A whole capture takes six,
   so the capture of two events in a row is covered only where the first of them is the
   history behind an initial state, as in `ended`, `aside`, `echoed`, `behindParked` and
   `behindLost`;
2. three refused attempts of an end whose line stands, each refused at its end parts:
   from `refused` they take nine steps;
3. the whole way of the next worker behind a child that has outlived its own worker and
   captured to its end.

Three things look beyond the bound:

1. `refusalParksNothing` was checked once at nine steps, in 312 seconds. It did not break;
2. a random simulation of 200,000 runs of 25 steps found no violation of the five
   invariants. It is a search, not a proof;
3. the generated properties below run longer histories on the code.

## Properties

`tests/verification/capture-outbox/properties.ts` checks each invariant on the real
outbox and the real look into the log, through the adapter of the replay. A history is
the steps that reach an initial state, up to two random steps, the template of a
situation, and up to six random steps. A random step is one of those that are allowed
when it is met, so none is passed over. The template itself varies the event, the step
at which the store closes or a process dies, and whether a child captures. The invariant
is judged after every step, the reaching ones included. Twenty histories per template
are drawn with the seed 20261225 plus the index of the template. The counted situations,
each reached by at least ten histories:

1. `noEventLost`: an event that left after a refusal, one that left after a crash, both
   firings of an end gone, an end behind a parked start, an end behind a lost start;
2. `oneLinePerEvent`: a line that was found, one found after a refused end part, a
   second firing, a first firing behind the second, and a worker that meets another event
   while a child holds the session;
3. `refusalParksNothing`: three refusals and still waiting, parked after three crashes,
   parked with refusals between the crashes;
4. `endPartsRun`: an end that left after a crash behind its line, one that left after a
   refused part, an end whose second firing waits, a pulse part that was left out;
5. `runningSessionKept`: a pulse part left out for a start that waits, for a parked one,
   for one in the log and for one that came behind the look, and one that ran while only
   the second firing waited.

A run of 400 histories per template, twenty times as many and 8,000 in all, found no
violation either.

The capture inside the outbox is the test's own (`mapping.md`, "Conformance"): that the
real capture writes its facts before its line is not shown here. The test
`tests/hooks/session-capture-kill.test.ts` kills the worker of the real capture before
its writes.

## Seeded faults

Each patch under `faults/` takes one guard out of the code and begins with the name of
the invariant whose property must report it. It is applied to a disposable copy, and the
unpatched copy passes every property and replays every kept trace.

| Patch                             | What it does                                            | The property reports               |
| --------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| `noEventLost.patch`               | The file is removed right after its claim               | `event-left-without-its-record`    |
| `noEventLost-parkedStart.patch`   | The outbox does not name its parked entries to the look | `event-left-without-its-record`    |
| `noEventLost-size.patch`          | The look does not compare the size of the transcript    | `event-left-without-its-record`    |
| `oneLinePerEvent.patch`           | The look never finds the line of the event              | `second-line-of-one-event`         |
| `oneLinePerEvent-lateFirst.patch` | The look asks for an earlier end only                   | `second-line-of-one-event`         |
| `oneLinePerEvent-lock.patch`      | The lock is that of the event                           | `second-line-of-one-event`         |
| `refusalParksNothing.patch`       | A refused attempt is not given back                     | `refused-event-parked`             |
| `endPartsRun.patch`               | An end is done behind its line                          | `end-left-without-its-parts`       |
| `runningSessionKept.patch`        | The outbox is not asked again before the end parts      | `pulse-ended-of-a-running-session` |

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts` pins.
The thirty-one checks of `checks.json` ran one after the other in 1,075 seconds on a
development machine of 16 cores at a load of 8 to 17. About 9 seconds of each check are
the start of the checker. The list is divided into three parts, each checked in a leg of
its own, within the 900 seconds rule 13 allows a leg of 30 minutes:

| Part | Checks                                                                          | Seconds | The longest             |
| ---- | ------------------------------------------------------------------------------- | ------- | ----------------------- |
| 1    | `noEventLost` in `modelFirstEnd` and `modelInterrupted`, `runningSessionKept`   | 360     | `modelInterrupted`, 124 |
| 2    | `noEventLost` in `modelParkedStart` and `modelTwoEnds`, `oneLinePerEvent`       | 346     | `modelTwoEnds`, 98      |
| 3    | `refusalParksNothing`, `endPartsRun`                                            | 369     | `endPartsRun`, 169      |

Undivided, `noEventLost` took 252 to 322 seconds there and reached the limit of 360
seconds of one check on GitHub's machine, which needs up to one and a half times as long,
and the one leg took 1,202 seconds. The rederivation of the traces (`traces.ts --check`)
takes 15 seconds. On GitHub's machine the checks of the three parts took 504, 302 and
502 seconds, the longest single ones 188 (`modelInterrupted`), 70 (`modelTwoEnds`) and
254 (`endPartsRun`), each below its limit of 360.
