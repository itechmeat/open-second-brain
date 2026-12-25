# Mapping of the capture outbox model to the code

How the steps and variables of the capture outbox model of Open Second Brain
translate into the outbox (`src/core/delivery/anticipatory-queue.ts`) and the look
into the lifecycle log (`src/core/brain/lifecycle/lifecycle-line.ts`).

## Actions

| Model action    | In the code                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `write`         | `writeCaptureEntry`: a temporary file and its rename                                                                                          |
| `lose`          | No call: the hook was stopped before the rename                                                                                               |
| `turnStore`     | No call: the place of the store takes writes again, or no longer                                                                              |
| `claim`         | One entry of `drainCaptureOutbox`: the lock of the session, the rename to the next attempt, and the look of the capture (`findLifecycleLine`) |
| `delegate`      | The same for an entry of other settings, up to the start of the child (`captureApart`)                                                        |
| `childTakes`    | `captureClaimedEntry` in the child: the lock and the look                                                                                     |
| `fact`, `line`  | The step `capture` of `CaptureSteps`                                                                                                          |
| `pulse`, `gaps` | The step `endParts` of `CaptureSteps`, told whether the session runs again                                                                    |
| `childEnds`     | The answer of `captureClaimedEntry`, handed to `captureApart`                                                                                 |
| `settle`        | The removal of a captured entry, or the rename of a refused one back to its attempt before                                                    |
| `crash`         | The death of the process, or a throw of the child                                                                                             |
| `park`          | An entry at its last attempt when a worker meets it: moved to `parked/` beside its note                                                       |

## Conformance

`tests/verification/capture-outbox/conformance.ts` drives real processes
(`worker.ts`): one for the worker and one for the child, each with a home, an outbox
and a store of its own temporary folder. The outbox with its locks and the look into
the log are the real code. The capture handed to them is the test's own: it waits
for a command at every step, so the adapter can refuse a step or kill the process
between any two. It asks `findLifecycleLine` first, stores a fact as a file named by
its content, and appends the line to the log of the store as the capture does. The
pulse part is left out when the outbox says that the session runs again.

| Model                  | The adapter                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------ |
| Times                  | `end`, `echo` two seconds later, `resume` one minute later, `end2` two minutes later |
| Size of the transcript | 1000 bytes at each end; 2000 at `end2` when the start was lost                       |
| A closed store         | The command of a step says that its write is refused                                 |
| `crash`                | The process is killed; for a child its worker is told that it died                   |
| An initial state       | The steps of the trace that reaches it                                               |

After every step the replay compares:

1. `place` and `attempts` from the names in the outbox and in `parked/`. The count of
   an event that is parked or gone is not compared: its file no longer carries one.
2. `lines` from the records of the store that hold the event's id; `facts`,
   `pulseEnded` and `gapsPromoted` from the files of the capture; `open`.
3. For the worker and the child the next step, the event, whether the store refused
   a part and whether the event is a second firing.
4. The holder of the session's lock, by the process its record names. It is not
   compared between `delegate` and `childTakes` and between `childEnds` and
   `settle`: the model hands the lock over in one step, the code gives it up and
   takes it again (`decisions.md`, third assumption).

5. What `inspectCaptureOutbox` lists: how many events wait, how many are parked, and
   the waiting ends, each by the short name of its session (`captureSessionKey`). A
   waiting start behind an end takes that end off the list, because the session runs
   again. A parked start does not.

The variables `crashes`, `refusals`, `found`, `seconds`, `omitted`, `endedRunning`,
`idx` and `act` are the model's own. An attempt number and the flags `at`, `awaited`
and `resumed` of a process are not seen from outside.

A step that the code answers in another way than the schedule says, such as a capture
the outbox ends early or a worker that takes another event, fails the replay there.

One step differs in the code without a trace that shows it: a capture that throws at
its third attempt is parked at once, where the model takes the step `park`.

## Properties

The generated properties (`properties.ts` beside the adapter) take the same steps
through the same adapter, with three differences (`decisions.md`, "Properties"):

1. The worker takes the event the code chooses, the oldest one. The model lets it
   take any.
2. A worker may start while a child without a worker holds the lock of the session.
   The model has no such step, because nothing may be taken then.
3. The adapter counts the failed attempts and the refusals of each event, and the
   runs of its pulse part. The invariants are judged by these and by the files.

## Reproduction

```sh
bun run verify:models --only capture-outbox --json
bun tests/verification/capture-outbox/traces.ts --check
bun test tests/verification/capture-outbox
```
