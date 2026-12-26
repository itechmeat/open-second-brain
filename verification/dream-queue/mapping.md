# Mapping of the late answer model to the door

How the symbols of the late answer model of Open Second Brain translate into
calls of the door of `core/dream` and into changes of the store. The model
translates symbols and observations only.

## Actions

| Model action | Call | Observation |
| --- | --- | --- |
| `accept` | `takeWork` and `answerWork` with a valid note text; the take reads the input again and closes, or asks again as private, what changed | The item, or the last one of the chain that replaced it, is accepted or closed |
| `makePrivate` | The rule written again with private visibility | The rule is private |
| `remove` | The rule retired, or its record removed | The rule is no longer active |
| `beginApply` | The pass reaches the accepted item and reads its input again | The apply of the operation is entered, or the item is closed |
| `writeNote` | The apply of the operation | The note under `Brain/rollups/` |
| `writeRecord` | The applied record of the queue | The item is finished |
| `crash` | The pass ends between two of its writes; what it wrote stays | The item stays as it was |
| `restart` | The next pass of the device | No change by itself |

A pass is one call of the door. What the model does between two of its writes
happens inside that call: the apply of `rollup-summary` in the registry of the
queue is wrapped while the pass runs, and stops where the model stops, when it is
entered and when it has returned. `beginApply` is observed after the recheck,
which is made right before the apply is entered.

## Conformance

`tests/verification/dream-queue/replay.ts` drives one device in its own folder
through the actions of each kept trace and compares the state after every action.

| Variable | Read from |
| --- | --- |
| `source` | The rule in a present read of the store: active, active and private, or not active |
| `work`, `itemPrivate` | The item in the folded queue, or its last successor |
| `records` | The applied records of that item |
| `notes` | The number of note paths written under `Brain/rollups/`; a second write to one path is not counted, `records` tells an item applied twice |
| `notePrivate` | The visibility of the note |
| `began` | The rule, read when the apply is entered; when the recheck closes the item and no apply is entered, the rule as read right before the pass |
| `noteFrom`, `noteAt` | Of the apply that wrote the note: its `began`, and the rule read right before the write |
| `pass`, `up` | The step the pass stopped at, and whether its process is there |

`reserved`, `onceShared`, `stoppedAfterNote`, `idx` and `act` are not compared:
they are history of the model and the index of the guided export. The replay
removes a rule by retiring it. The generated histories also remove its record,
and write the item from two rules.

## Reproduction

```
bun run verify:models --only dream-queue
bun tests/verification/dream-queue/traces.ts --check
bun test --isolate ./tests/verification/dream-queue/
```
