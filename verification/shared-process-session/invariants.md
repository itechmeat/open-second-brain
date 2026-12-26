# Invariants of a session of the shared process

Each row is one sentence with a source from `source-packet.md`, a negative
control, a witness, and a pair of hand-worked inputs that differ in one fact,
with both expected results. The checks are those of `checks.json`: the id, then
`-control` and `-witness`.

## Statuses

Every row is **modelled** and **gated** by the model checks. The tie to the
code is `tests/verification/shared-process-session/interleavings.test.ts`,
which drives the real server through orders the model allows, with a clock and
calls the test holds, and `tests/mcp/shared/forwarder.test.ts`, which runs the
forwarder itself against processes that end. No trace is
replayed: the module that holds the code is of tier 1, which owes no model
(rule 1 of the page). This one is kept because a session cannot repeat a write
it does not know the end of.

## The rows

| Id | Definition | Sentence | Source | Control | Witness |
| --- | --- | --- | --- | --- | --- |
| `lost-once` | `lostOnce` | A call is carried out at most once and answered at most once. | S1 | `sentAgain` | `neverLostAfterRun` |
| `not-run-is-not-run` | `notRunIsNotRun` | A call that was answered with "not carried out" was not carried out and never will be. | S2 | `lateTurn` | `neverToldNotRun` |
| `idle-keeps` | `idleKeeps` | A process that stopped for idleness has no session, open or being opened. | S3 | `blindIdle` | `neverAskedWhileFree` |
| `kept-until-its-end` | `keptUntilItsEnd` | A process that was not ended by force ends after its last session. | S4 | `handOverEnds` | `neverTwoServe` |

## Pairs

- `lost-once`: the process ends by force after a write and before its answer: one error, one write. The same with the call sent to the next process: two writes. A process that is stopped and given up instead, and goes on afterwards: one error, and one write or none.
- `not-run-is-not-run`: a write waits for a minute behind a stuck one: it is answered with "not carried out", and the note never appears. The same with the turn still kept: the note appears after the answer.
- `idle-keeps`: the ten minutes are over and nobody is connected: the process stops. The same while a hello is being answered: it stays.
- `kept-until-its-end`: a hand-over with an open session: the process stays until the session ends. The same with an end at the hand-over: the session loses its process.
