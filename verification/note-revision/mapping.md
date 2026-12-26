# Mapping of the note revision model to the code

How the symbols of the note revision model of Open Second Brain translate into
calls of the note tools and into changes of the page. The model translates symbols
and observations only.

## Actions

| Model action | Call | Observation |
| --- | --- | --- |
| `save` | The file of the page replaced as an editor does it, without the lock | The bytes of the page |
| `read` | A read of the page that returns its checksum | The checksum |
| `call` | A write of the page with that checksum as `expected_checksum`, or without one, up to the end of its preparation: the page is read and the named checksum compared with it | The write is prepared, refused, or has nothing to write |
| `takeLock` | `withNoteLock` lets the write in, at once or by a takeover at the age of `STORE_LOCK_STALE_MS`; the replay makes a lock that is there older than that | The lock folder of the note |
| `compare` | The comparison of the page with the bytes the call read, under that lock (`commitNoteRewrite`) | The write goes on, is refused, or finds its text there |
| `rename` | The rename of the finished file over the page | The bytes of the page |
| `release` | The end of `withNoteLock`, then the answer | The lock folder is gone, or stays when the other writer made it; the answer |
| `stop` | The end of the process at that step | What it wrote stays, and so does its lock |

A write is one synchronous call. What the model does between two of its steps
happens inside that call.

Before its first replacement a batch of several operations looks at each of its
pages under the lock (`unchangedSince`). That look only refuses, and only what
`compare` would refuse in the same state. A batch of one operation leaves it out.
The model is about one operation, and the replay sends one.

## Where a writer stands still

Each writer is a process of its own (`tests/verification/note-revision/writer.ts`)
that calls `applyWriteBatch` and `readNotePart` through the doors of the notes
module. It tells the calls of `node:fs` that end a step and waits there for its
driver:

| End of | The writer stands |
| --- | --- |
| `call` | Before the first try to make the lock folder, or it has answered |
| `takeLock` | Behind the last look of the lock library at the folder it made |
| `compare` | Before the rename of the finished file over the page, or, refused or with nothing to write, before its release looks at the lock folder |
| `rename` | Before its release looks at the lock folder |
| `release` | It has answered |

`stop` kills the process with `SIGKILL`, and the next history gets a new one.
`save` writes the file from the driver, without the lock.

## Conformance

`tests/verification/note-revision/replay.ts` drives two writers through the actions
of each kept trace and compares the state after every action.

| Variable | Read from |
| --- | --- |
| `page` | The text of the file |
| `holder` | The lock folder of the note, and which writer made it last |
| `phase` | The step the writer stands at |
| `known` | The text that belongs to the checksum the read returned |
| `names` | Whether the call sent that checksum |
| `result` | The answer: written, refused with `checksum_mismatch` or `target_changed`, or nothing to write |
| `wrote` | The writer went past its rename |
| `atKnown` | The page when the writer stood behind its last comparison, against `known` |
| `afterOther` | Whether the other writer had renamed by then |
| `saved` | Whether a save of the driver was the last change of the page from then to the rename |
| `lost` | The step at which the lock folder of the writer was gone or made by the other |

A caller learns the result with the answer, so `result` is compared from there on;
before that `wrote` says what the write did. `before`, the text the write keeps as the
expected one, stays inside the call and is not compared. `last` and `idx` are the last
action and the index of the guided export.

## Reproduction

```
bun run verify:models --only note-revision
bun tests/verification/note-revision/traces.ts --check
bun test --isolate ./tests/verification/note-revision/
```
