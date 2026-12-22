# Design

## Decision 1. The places

R reproduced on scratch data, C found by reading the code.

| File under `src/core/` | What lacks the path | |
| --- | --- | --- |
| `rules/active.ts` | `compiledDigestPath` and `digestsRenderedOnDemand` in the regeneration, the read and the render for a reader | R for the regeneration, C for the others |
| `rules/lessons.ts` | The same in the regeneration, the read and the render for a reader | C |
| `brain/idempotency-ledger.ts` | `lookupKey`, `rememberKey` | R for the write, C for the read |
| `brain/session-summary.ts` | `appendSessionSummary` | C |
| `audit/lineage/ledger.ts` | `recordLineageObservation`, the read of gaps, and `readLineageLedger`, which an open branch repairs | R for the write, C for the reads |
| `brain/session-checkpoint.ts` | No path in the input; the lookup, the signal, the summary, the note and the receipt follow the environment | R |
| `store-migration/lane-id-repair.ts` | `repairLaneEntryIds` asks for the configured store without a path; `dream/dream.ts` holds one | C |

Callers that hold a path and drop it today hand it on: `brain/session-lifecycle.ts`, `brain/sessions/import.ts`, `board/board-candidates-operation.ts` and the digest tool in `src/mcp/brain/context-active-tools.ts`, which asks whether digests are rendered on demand without one (C). A caller that holds none, such as the anticipatory cache, stays as it is and is named in the pull request.

## Decision 2. One mechanism

`withConfigFile` of `core/paths` runs an operation under a given configuration file and changes nothing when none is given. The daily work already uses it, and an open branch uses it for the lineage ledger. The operations above take an optional `configPath` and run their body under it. Where a function takes the path as an argument already, as the three digest functions do, the argument is passed.

An asynchronous body is awaited inside the scope. The scope around only the first step would leave the later writes to the environment, which is the fault this change repairs.

## Decision 3. Two different paths

If a scope is open for one configuration and the operation is given another, the given path wins, for the length of the operation. The outer scope holds again afterwards, also after an error.

## Decision 4. No repair of old records

A record written into the wrong store carries no sign that it is wrong, so nothing is moved or removed. The changelog names the condition under which it could happen.

## Alternatives

- **Make the path required.** Clearer, but it breaks every caller that rightly relies on the running operation, in and outside this repository.
- **Repair only the four reproduced cases.** The others have the same cause in the same files.

## Risks

- A receipt of an earlier run lies in the other store. A repeated request with the same key is then not recognised and writes once more. This concerns only callers that were affected before.
