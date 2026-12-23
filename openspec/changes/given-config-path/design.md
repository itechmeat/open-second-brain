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
| `store-migration/lane-id-repair.ts` | `repairLaneEntryIds` asks for the configured store without a path. Only a direct call is affected: `dream()` runs its whole body under the configuration it was given | C |
| `brain/doctor/health/remediation.ts` | The scan for drifted rules and their repair take no path, although they read and write the store | C |
| `rules/preference.ts` | The lookup and the receipt of a created preference; the operation holds `configPath` | C |
| `brain/notes/write-batch.ts` | The lookup and the receipt of a batch; the operation holds `configPath` | C |
| `brain/doctor/active-budget-check.ts` | The path of the digest it measures | C |
| `answer-quote-check.ts` under `hooks/` | The path of the digest a quote is checked against | C |

Callers that hold a path and drop it today hand it on: `brain/session-lifecycle.ts`, `brain/sessions/import.ts`, `board/board-candidates-operation.ts` and the digest tool in `src/mcp/brain/context-active-tools.ts`, which asks whether digests are rendered on demand without one (C). A caller that holds none, such as the anticipatory cache, stays as it is and is named in the pull request. The same holds for an operation that is given no path, such as the writing of a signal or of evidence: it follows the scope it runs in, and inside a checkpoint that is the checkpoint's.

**Writer and readers move together.** Today a digest is written and read under the same wrong store, so the pair agrees. Once the writer follows the given path, a reader without it looks elsewhere. So the two readers in the table are part of this change: the doctor check runs under the path of its run, and the hook uses the configuration it found for its vault. A test writes with one and reads with the other.

## Decision 2. One mechanism

`withConfigFile` of `core/paths` runs an operation under a given configuration file and changes nothing when none is given. The daily work already uses it, and an open branch uses it for the lineage ledger. The operations above take an optional `configPath` and run their body under it. Where a function takes the path as an argument already, as the three digest functions do, the argument is passed.

An asynchronous body is awaited inside the scope. The scope around only the first step would leave the later writes to the environment, which is the fault this change repairs.

## Decision 3. Two different paths

If a scope is open for one configuration and the operation is given another, the given path wins, for the length of the operation. The outer scope holds again afterwards, also after an error.

## Decision 4. What outranks a given file

`OPEN_SECOND_BRAIN_STORE_ROOT` wins over the store root of a configuration file, and `VAULT_DIR` and a project pointer win over its vault, also when the file was given. This change keeps the order, since installations can rely on it. So the promise is about the choice of the file. A test pins each of the three, so that nobody reads more into the requirement. Changing the order is a decision of its own.

## Decision 5. The board step of a checkpoint

`saveSessionCheckpoint` calls a function its caller hands over for the next steps. It runs inside the scope of the given path, because the cards belong to the same session as the other records. A step that opens a scope of its own keeps it, by the rule of Decision 3. A step that throws is reported in the answer as today, and the scope still ends.

## Decision 6. No repair of old records

A record written into the wrong store carries no sign that it is wrong, so nothing is moved or removed. The changelog names the condition under which it could happen.

## Alternatives

- **Make the path required.** Clearer, but it breaks every caller that rightly relies on the running operation, in and outside this repository.
- **Repair only the four reproduced cases.** The others have the same cause in the same files.

## Risks

- A receipt of an earlier run lies in the other store. A repeated request with the same key is then not recognised and writes once more. This concerns only callers that were affected before.
