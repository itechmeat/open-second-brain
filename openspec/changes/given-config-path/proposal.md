# Proposal

## Why

A program can hold two brains of Open Second Brain and name one of them by its configuration file. Some operations take that path, or the vault of that brain, and then read or write the store of the brain the process environment names. Four cases were reproduced with two scratch brains, the operation given the one and the environment naming the other:

| Operation given brain A | What happened |
| --- | --- |
| `regenerateActive` with the configuration of A | The digest was written under the store id of B |
| `rememberKey` | The receipt went into the store of B, nothing into A |
| `recordLineageObservation` | The observation went into the store of B |
| `saveSessionCheckpoint` | All records of the checkpoint went into the store of B, nothing into A |

A command or a server that opens the scope of its configuration first is not affected. A caller inside the process that opens none is.

## What Changes

1. The two digests, their cache path and the question whether they are rendered on demand use the configuration path the operation was given.
2. The receipts, the session summary, the lineage ledger and the session checkpoint take a configuration path and hand it on to every step.
3. The repairs of lane ids and of drifted rules take a path. The daily pass is right today, because it runs under its own configuration; a direct call of either repair is not.

The path decides which configuration file is read. It does not outrank the variables of the environment that name a store or a vault directly: they win today, also over a given file, and they still do.

Without a given path every operation behaves as before. No stored form, answer, command, tool, hook or setting changes, and no load point gains a file.

## Capabilities

### New Capabilities

- `given-configuration`: an operation that is given a configuration path takes its brain from that file and not from the file the environment names.

### Modified Capabilities

None.

## Impact

- About 25 files, an estimate: 14 product files, their callers that hold a path, and tests.
- A correction of behaviour, so a pull request of its own. It depends on no other change of this step.
- The digests and the repair can start now, since no open branch edits `src/core/rules/active.ts`, `src/core/rules/lessons.ts` or `src/core/store-migration/lane-id-repair.ts`. The rest merges after the open changes of the task board, the pulse board, the upkeep, the daily pass, the topics and the host group, which edit the same files.
