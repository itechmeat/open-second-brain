# Mapping of the folder forget model to the code

How the symbols of the folder forget model of Open Second Brain translate into
calls of `src/core/sources/source-cleanup.ts` and into changes of the store. The
model translates symbols and observations only.

## Actions

| Model action | Call | Observation |
| --- | --- | --- |
| `preview` | `openSourceFolder` and `deleteBySource` with that scope and no confirmation | `derived` names the entries that would go; the hash is kept |
| `confirm` | `deleteBySource` with `confirm` and the hash of the latest preview | The recovery point is made and the removal is entered, or the call is refused as `plan-changed` |
| `appendShared` | The append of the first step, its records in the shared partition | The page and the late signal are gone |
| `appendPrivate` | The same append, its records in the private partition | The private signal is gone |
| `appendRules` | The append of the second step, the look back and the audit record | The rule is gone |
| `arrive` | A signal that cites a file of the folder is written | A reader finds it |
| `takeIn` | The page of the file is written again with another text | A reader finds the new text |
| `leave` | The page is removed | A reader finds none |
| `crash` | The process ends between two of its appends; what it wrote stays | The entries stay as they were |
| `restart` | The next command | No change by itself |

A confirmation is one call. What the model does between two of its appends
happens inside that call: the recovery point and `appendRecords` are wrapped
while it runs, and stop where the model stops. A step that has no record for a
partition makes no append there, and its action is observed at the next one.
After a crash the call may run on in the test, and each append it still tries
writes nothing.

## Conformance

`tests/verification/source-purge/replay.ts` drives one device in its own folder
through the actions of each kept trace and compares the state after every action.

| Variable | Read from |
| --- | --- |
| `entries` | The page, the two signals and the rule as a present read of the store finds them; the text of the page tells `page` from `again` |
| `arrived`, `others` | `entries` before and after each action of another process |
| `removed`, `wiped` | `entries` before and after each append of the forget: ever, and since the latest accepted confirmation |
| `shown` | The entries the latest preview names in `derived` |
| `confirmed` | `shown` at the latest accepted confirmation, whose hash it named |
| `phase`, `up` | The step the forget stopped at or its answer, and whether its process is there |

`plan`, `stopped`, `idx` and `act` are not compared: the second trace is seen
only in what it removes, and the others are history of the model and the index of
the guided export. The generated histories also write the first signal from two
files of the folder.

## Reproduction

```
bun run verify:models --only source-purge
bun tests/verification/source-purge/traces.ts --check
bun test --isolate ./tests/verification/source-purge/
```
