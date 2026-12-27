# Design

## Decision 1. The places

R reproduced on scratch data before the repair, C found by reading the code.

| File under `src/core/` | What lacked the path | |
| --- | --- | --- |
| `rules/active.ts` | `compiledDigestPath` and `digestsRenderedOnDemand` in the regeneration, the read and the render for a reader, and every record the render reads | R |
| `rules/lessons.ts` | The same | R |
| `brain/idempotency-ledger.ts` | `lookupKey`, `rememberKey` | R |
| `brain/session-summary.ts` | `appendSessionSummary` | R |
| `audit/lineage/ledger.ts` | `recordLineageObservation`, `readLineageLedger`, `lineageGapSessionIds` | R |
| `brain/session-checkpoint.ts` | No path in the input; the lookup, the signal, the summary, the note and the receipt followed the environment | R |
| `store-migration/lane-id-repair.ts` | `repairLaneEntryIds` asked for the configured store without a path. Only a direct call was affected: `dream()` runs its whole body under the configuration it was given | R |
| `brain/doctor/health/remediation.ts` | The scan for drifted rules and their repair took no path, although they read and write the store | R |
| `rules/preference.ts` | The lookup and the receipt of a created preference; the operation holds `configPath` | R |
| `brain/notes/write-batch.ts` | The lookup and the receipt of a batch; the operation holds `configPath` | R |
| `brain/doctor/active-budget-check.ts` | The path of the digest it measures | C, a split from the writer once the writer was repaired |
| `answer-quote-check.ts` under `hooks/` | The path of the digest a quote is checked against | R by a direct call |
| `delivery/pinned.ts` | The five operations on the pinned context asked the environment whether the brain has a `private` partition, and wrote into its store | R by a direct call |
| `claims/schema-mutate.ts` | Whether the brain is switched, its schema pack, and whether the reason of a change goes into the `private` partition | R by a direct call |
| `brain/policy/open.ts` | The write protection of a host asked the environment whether the brain is set up | R by a direct call |
| `dream/dream-apply.ts` | The retires and the moved signals of a plan; `dream()` opens the scope before it | R by a direct call |
| `brain/session-lifecycle.ts` | The declared work id and lane of a captured session | R by a direct call |

No released command, tool or hook reaches the last five with another brain than its own: the verbs take no `--config`, the server and the daily pass open the scope first, and the hooks are given the path of the environment. They are repaired because each takes a path and a next caller would rely on it.

Callers that held a path and dropped it hand it on: `brain/session-lifecycle.ts`, `brain/sessions/import.ts`, `dream/dream.ts`, and the checkpoint and digest tools of the server.

A caller that holds none, such as the anticipatory cache, stays as it is. So does the reading of the lineage in `board/board-candidates-operation.ts`, which the change of the task board repairs. The same holds for an operation that is given no path, such as the writing of a signal or of evidence: it follows the scope it runs in, and inside a checkpoint that is the checkpoint's.

**Writer and readers move together.** Before, a digest was written and read under the same wrong store, so the pair agreed. Once the writer follows the given path, a reader without it looks elsewhere. So the two readers in the table are part of this change: the doctor check uses the path of its run, and the hook the configuration it found its vault by. A test writes with one and reads with the other.

## Decision 2. One mechanism

`withConfigFile` of `core/paths` runs an operation under a given configuration file and changes nothing when none is given. The daily work and the server already use it. The operations above take an optional `configPath` and run their body under it.

Handing the path only to the function that names the digest file is not enough: the render reads rules, pages and the log through functions that take no path, so a digest at the right place would hold the rules of the other brain. Where a function only names or reads a file, as the two readers do, the argument is passed.

An asynchronous body is awaited inside the scope. The scope around only the first step would leave the later writes to the environment, which is the fault this change repairs.

## Decision 3. The command line opens the scope once

The scope opens where a command line is routed, and not in each verb, so a verb added later is covered without a step to remember. Which commands need it rests on a check of every command that takes `--config`, run on two scratch brains with the files each run opened and changed:

| Command | Given A, the environment naming B, before | Now |
| --- | --- | --- |
| `brain`, `search`, `status`, `doctor`, `onboarding`, `decision-model` | See the proposal | Scope at the router |
| `mcp token mint` | Wrote the token into the store of B | Scope at the router |
| `mcp token list` | Listed the tokens of B | Scope at the router |
| `bootstrap` | Wrote a lock into the device state of B; `--check` and `--token` read B | Scope at the router |
| `init` | Answered its checklist from B | Scope at the router |
| `discipline report` | Read the settings of B | Scope at the router |
| `install --check` | Read B | Scope at the router, with `uninstall` and `setup`, which run the same code |
| `dream` | Right: opens the scope in its verbs | As before |
| `mcp` as a server | Right: opens the scope itself | As before |
| `store`, `state`, `view`, `secrets`, `export-config`, `aider wrap` | Right: hand the path on in every place | As before |
| `topic` | Right but for the agent name, see the limits | As before |

The commands that write the configuration of a host compare the given file with the one the environment names. They read the environment itself for that (`configPathFromEnv`), so the scope does not hide the difference from them.

**The router and the command read one value.** The router reads `--config` before it knows the command's flags. A flag that takes `--` or `--config` as its value would make the two disagree: `--title -- --config A` ran under B. One parser for both would need the flags of every command at the router. Instead the parser of the command compares its value with the router's and refuses the line when they differ, before anything is written. The spelling `--title=--` remains for such a value.

**A printed command acts on the brain of the run.** This holds for every command line that names a file, also for the commands that hand the path on by themselves and need no scope. Under the scope the default path is the given file, so a hint that compared the two found no difference and left the path out: the repair of a parked index that `search status --config A` printed moved the index of B. The parked index compares with the environment again, by the path of the file alone: a run given another file prints every flag, so the brain of the environment is not resolved, which would note the place of its store in its device state. For the registered next steps one resolver completes the command: with `--config` where the command takes it, otherwise behind `OPEN_SECOND_BRAIN_CONFIG=<path>`. A test holds the list of commands that take the flag to what they accept. A command named inside a sentence cannot carry the path; there the run ends with one line on standard error that says what to set, only when such a command was named and the given file is not the environment's. An answer of the server names no path of the machine and stays as it was.

## Decision 4. Two different paths

If a scope is open for one configuration and the operation is given another, the given path wins, for the length of the operation. The outer scope holds again afterwards, also after an error.

## Decision 5. What outranks a given file

`OPEN_SECOND_BRAIN_STORE_ROOT` wins over the store root of a configuration file, and `VAULT_DIR` and a project pointer win over its vault, also when the file was given. This change keeps the order, since installations can rely on it. So the promise is about the choice of the file. A test pins each of the three, so that nobody reads more into the requirement. Changing the order is a decision of its own.

## Decision 6. The board step of a checkpoint

`saveSessionCheckpoint` calls a function its caller hands over for the next steps. It runs inside the scope of the given path, because the cards belong to the same session as the other records. A step that opens a scope of its own keeps it, by the rule of Decision 4. A step that throws is reported in the answer as before, and the scope still ends.

## Decision 7. No repair of old records

A record written into the wrong store carries no sign that it is wrong, so nothing is moved or removed. The changelog names the condition under which it could happen.

## Alternatives

- **Make the path required.** Clearer, but it breaks every caller that rightly relies on the running operation, in and outside this repository.
- **Repair only the reproduced operations and not the commands.** The commands are the only way a person reaches the fault.

## Known limits

- **`topic` names the agent of the environment.** `o2b topic create --config` writes the topic into the given brain, but records the agent name of the configuration the environment names, and a contract test holds that. The commands of Decision 3 take a default agent name from the given file wherever they ask for it without a path. The two differ until a decision makes them one.
- **A batch given another file of the same brain.** On a machine that still keeps vault files and copies receipts to a store, the running operation's file decides whether the receipt of a batch is copied, and a test holds that. So the receipt of a batch follows the given file only when that file names another store.
- **A printed command on Windows.** No one form of a variable in front of a command serves every shell there, so a next step that takes no `--config` is printed plain, and the line at the end of the run says what to set.

## Risks

- A receipt of an earlier run lies in the other store. A repeated request with the same key is then not recognised and writes once more. This concerns only callers that were affected before.
