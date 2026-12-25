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

1. A living holder of a lock is never judged dead. The lock names the process and
   its start, and a dead holder's lock is free for the next.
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

## Initial states

A history begins in one of six states: nothing happened (`fresh`); the first end has
its line and the store refused its two parts (`refused`); the first end has left the
outbox (`ended`); the same, and the start of the resumed session was parked
(`aside`); the second firing left the outbox before the first was written (`echoed`);
a child is about to capture the first end and its worker is dead (`orphaned`). They
let a short bound reach what else needs up to fifteen steps. For each but `fresh` a
kept trace leads there from `fresh`, and a test compares its last state with the
initial state, so no state is assumed that the machine cannot reach.

## Guided export

The machine is parameterized by `rule`, `guided`, `INITIAL` and `SCHEDULE`. The
ordinary model and the controls take `guided = false` with an empty schedule. The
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
worker with one child, three attempts and the six initial states.

| Id                  | maxSteps | The longest control                                                           |
| ------------------- | -------- | ----------------------------------------------------------------------------- |
| noEventLost         | 8        | `sizeControl`: a lost start, then the whole capture of the end behind it      |
| oneLinePerEvent     | 8        | `eventLockControl`: the capture of the second firing beside the child         |
| refusalParksNothing | 9        | `refusalControl`: three refused attempts and the parking                      |
| endPartsRun         | 8        | `laterFiringControl`: the rest of a refused end while its second firing waits |
| runningSessionKept  | 8        | `resumeControl`: the capture of a second firing behind a parked start         |

Beyond the bound, a random simulation of 20,000 runs of 25 steps found no violation
of the five invariants. It is a search, not a proof.

## Versions and time

Quint 0.35.0 with Apalache 0.62.4, the versions `scripts/verify-models.ts` pins. The
twenty-five checks of `checks.json` ran serially in 1161 seconds on a development
machine of 16 cores whose load fell from 62 to 18 meanwhile. The longest were
`noEventLost` with 288 seconds, `sizeControl` with 167 and `refusalParksNothing`
with 156. Timed again at a load of 16, the first two took 121 and 149 seconds. The
sum on a quiet machine is not measured yet. Rule 13 allows a leg of 30 minutes 900
seconds, so the run of the pull request decides whether an escalation is needed. No
bound was lowered to fit the time.
