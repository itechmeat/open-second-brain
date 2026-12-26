# Invariants of the start of the shared process

Each row is one sentence with a source from `source-packet.md`, a negative
control, a witness, and a pair of hand-worked inputs that differ in one fact,
with both expected results. The checks are those of `checks.json`: the id, then
`-control` and `-witness`, with a number where a row has two of a kind.

## Statuses

Every row is **modelled** and **gated** by the model checks. The tie to the
code is `tests/verification/shared-process-start/interleavings.test.ts`, which
drives the real lock and the real start through orders the model allows, with
the order of the server's stop played beside them, and shows for each sentence
that a seeded fault breaks it; the twin for the session drives the real server.
Beside them stand the tests of the forwarder, which run the program itself. No trace is replayed: the
module that holds the code is of tier 1, which owes no model (rule 1 of the
page). This one is kept because the parties are processes, and each can end
between any two steps.

## The rows

| Id | Definition | Sentence | Sources | Controls | Witnesses |
| --- | --- | --- | --- | --- | --- |
| `one-accepting` | `oneAccepting` | At most one process accepts sessions or is about to. | S1 | `noQuestion`, `anyFile` | `neverSecondLockFile` |
| `serves-at-address` | `servesAtAddress` | A process that serves is the one the address names. | S1 | `endClears` | `neverServesAfterEnd` |
| `no-own-server` | `noOwnServer` | On a machine with file locks a session that waits is served by the shared process and not by a server of its own. | S2 | `oneStart`, `drainHoldsLock` | `neverChildGone`, `neverBesideDraining` |
| `watch-kept` | `watchKept` | The start of the watch service leaves only when a watch service runs. | S3 | `asksOnce`, `startLeaves` | `neverAskedTwice` |

`no-own-server` holds for one disturbance: one forced end, one stop on request
while a session waits, or one lock file removed under a process that serves.
With more of them within five seconds the budget can run out, and the session
ends with a server of its own, which works. What the sentence excludes is that
an ordinary order of events leads there.

## Pairs

- `one-accepting`: the lock file of a serving process is removed and another process starts: it gets the lock of the new file, sees that somebody answers, and leaves. The same start without the question: both accept.
- `serves-at-address`: a process handed over, the next one serves, and the last session of the first one ends: a new session still finds the next one. The same with an end that removes whatever lies at the address: the next process keeps the lock, and nobody finds it.
- `no-own-server`: a session starts a process while the last one has closed its address behind a call that runs for a minute: the lock is free, and the new process serves the session. The same with the lock kept until the call ends: a server of its own.
- `watch-kept`: the watch service asked process 1 to hand over, and process 2, started by a session, took the lock first: it asks process 2 as well and takes its place. The same with one question only: it leaves, and no watch service runs.
