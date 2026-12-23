# Evidence

What was run for this change and what it showed. Figures are measurements of the merged base unless a line says otherwise.

## One configuration, with and without the scope (task 1.6)

`tests/core/brain/dream-one-configuration.test.ts` runs eleven entries on a brain while the environment names another one. The test found one entry that took no configuration at all: the list of staged bundles. It takes one now, and both of its callers pass it.

The same file runs a second time in a disposable copy whose `withConfigFile` only calls its argument. An entry that passes there needs no scope; an entry that fails there still holds a call that asks for the default configuration.

| Entry | Base, scope in place | Base, no scope |
| --- | --- | --- |
| A live pass, a second live pass, a dry pass | holds | reads the other brain |
| The scan step | reads the other brain (it takes no configuration) | reads the other brain |
| The staged forms | hold | read the other brain |
| The dream task of the maintenance lane | holds | reads the other brain |
| The state of the replay | holds | reads the other brain, through the pass before it |
| The state of the queue, the owner role, the day check with claim, outcome and status | hold | hold |

One fault outside this module was seen on the way: `runMaintenance` of the maintenance unit takes a configuration, but writes its journal and its run record to the store the environment names. It is not part of this change.

## Rules and settings through the pass operations (tasks 3.2 to 3.4)

`tests/contract/dream-operations.test.ts` takes each member away at each entry and expects the refusal by name with the brain unchanged, and it raises a refusal inside each catch of the scan, the retirement and both signal moves. The rows failed on the tree before the port, where no entry took operations.

One hundred traced routes (commands, tools and hooks on scratch brains) were compared with the merged base: exits, printed text and written files are equal, and no route loads more files than on the base.

## The place, the process and the agent programs (task 3.5)

`tests/contract/dream-place.test.ts` takes each member of the three records away at each entry and expects the refusal by name with nothing written. Three entries read the environment as the default of an argument before that check; they resolve it after the check now. The same file runs a claim held by a live, a stopped and a reused process number.

The status, the agent executor and the decision executor looked for the thresholds of the decision model beside the configuration the environment names. With another configuration given and no scope around the call, that was the other brain's file. They look beside the given one.

The census of ambient reads lost its eight rows of this unit: fifteen direct reads of the process environment before, none after.

## The decision model and the prose of a rule (task 3.6)

Nine runs were recorded on the merged base and on the changed tree and compared byte for byte: the seven closed questions through a fake provider, in shadow and enforced, with private records withheld and allowed, under two threshold files; and one session of the launched agent through a program that writes down its arguments, its server configuration and its environment. Requests, limits, thresholds, the records of the work queue and the status are equal. The two threshold files give different records, so the comparison would show a threshold that is lost.

`tests/contract/dream-place.test.ts` takes each of the four reads of the decision model, the settings reader and the prose reader away and expects the refusal by name with nothing written. Seven catches of the queue and of its front door turned such a refusal into a warning, a failed answer or an empty result; each rethrows it first now, and the count of rethrows in `tests/contract/search-refusals.test.ts` holds them.

The list of `tests/contract/dream-direction.test.ts` is empty: the unit imports no inner file, no shim, no host file and no later module.

Of one hundred traced routes four load more files than on the base, all of them `brain_dream`, by one file, within the growth Decision 6 names. Exits, printed text and written files are equal on every route.

## The door, the day check and the callers (tasks 4.2, 4.3, 5.1, 5.2, 6.1 to 6.3)

`tests/contract/dream-door.test.ts` holds the 18 groups, the files each one loads, the types and the places that load on demand. `tests/contract/dream-callers.test.ts` leaves one operation out of the assembly of `dream run`, `brain dream`, the lane, the summary and a rejection. Each refuses it by name before its claim, its handlers or its first write. The lane reported such a defect as a failed task before; it gives its lease back and raises it now.

`dream run`, `brain dream`, the dream task of the lane and `brain_dream` check the operations, the place and the host record before the closed questions, which write to the queue. The check was removed at each of the four in turn, and the case of that entry failed each time.

The due day of the server and of the hook is covered in `tests/mcp/dream-day-check.test.ts` and `tests/hooks/active-inject-dream-day.test.ts`: one worker for two calls in parallel, the mark taken back after a failure, none started by a stale server, and a missing operation named on standard error while the answer goes on.

Two faults of this change were found by existing tests and repaired. The server answered a `tools/list` sent directly after `initialize` first, because `initialize` waits now; a request waits for the opening in progress. And the settings verb refused the name of a device setting before the writer did, with a message that lacked the value; the writer refuses it again.

A write of `dream.auto` clears the remembered owner check under the plain, the prefixed and the padded name, and a write of another key does not.

## The censuses, the recorded edges and the declaration (tasks 6.4, 8.1, 8.2)

The census of durable writes and the visibility census follow the handle of the dream door now. Before that, a write reached through the door had no handler in the census. The first run refused six files that passed a loaded group on as a whole or used it unbound: the composer of the operations, the two executors, the server of an agent session, the dream tool and the server. Each names its members now. The census then found one site and one caller it could not see before, because the due step was loaded by `require`: the check of the dream agent, which only a command runs, and the log of the detached worker, whose rows were reviewed again. A hole in the list of files a group loads, for a file loaded only for what it registers, binds nothing in the census.

The same run found an import cycle of types among `dream-types.ts`, `dream-refresh.ts`, `salience-gate.ts` and `replay/window.ts`, which this change had made. The three readers take the type of the rules group they use.

The recorded edges past the door are 43 in 24 shipped files, since the topics take the dream from its door, by reason in `RECORDED` of `tests/contract/dream-door.test.ts`. None is of a type alone.

The declaration lists 7 modules and 61 exceptions, equal to the lines of the measurement; no `inner`, `later`, `host`, `shim` or carried line is left of the 77. Of the conditions of graduation, 61 exceptions, 43 entries of the baseline and one exception on the contract page are open.

Dream and topics are measured together against the main branch: 733 load points, 48 arrivals of files, all of them in the `accepted-loads.json` of the two changes, one that leaves, and no finding. The totals fall or stay at every point but `src/mcp/rule-claims-operations.ts`, which has 82 files in place of 80: the two files of the door of the dream. The arrivals the lane brought to the command `brain maintenance` stand at `lane-tasks.ts` and `dream-pass-steps.ts` since the upkeep has its door.

## Pins of the commands, and times (task 6.5)

`tests/cli/dream-routes.test.ts` pins 24 commands, each at the measured figure. Files of `src` loaded, on the main branch that holds the door of the upkeep and with both doors:

| Command | Main | Now |
| --- | --- | --- |
| `brain dream`, `brain dream --dry-run` | 816 | 809 |
| `brain dream --step scan` | 816 | 787 |
| `brain dream list`, `brain dream stage` | 816 | 801 |
| `brain dream` with an unknown flag | 704 | 525 |
| `dream run` | 813 | 802 |
| `dream status`, `dream owner`, `dream queue` | 700 | 558, 557, 550 |
| `dream owner --here`, `dream agent` | 700 | 536, 526 |
| `brain reject`, `brain set-primary` | 449, 394 | 448, 360 |
| `brain settings list`, `brain note` | 347, 397 | 343, 369 |
| `brain summary`, `brain doctor`, `brain status`, `brain health` | 988, 975, 1024, 944 | 979, 972, 1016, 934 |
| `brain maintenance status` | 503 | 502 |
| `store init`, `brain migrate-store --dry-run`, `status` | 524, 714, 561 | 519, 708, 560 |

`brain maintenance status` reads the state of the lane through the door of the upkeep and opens no other door, so the test expects no opener of the dream there.

`brain doctor` and `brain health` still hold the plan file, because the check of rule hygiene takes one function of it by a recorded edge. No pin of another module is exceeded. The times below were taken before the topics had their door and were not taken again.

Median of 20 runs, base and head by turns on one machine, each run on a fresh copy of the fixture, in milliseconds:

| Entry | Base | Head |
| --- | --- | --- |
| `active-inject` at a session start | 252 | 257 |
| `brain dream` | 1873 | 1883 |
| `dream run` | 1850 | 1865 |

The differences are 5, 10 and 15 milliseconds, at most 2 percent. The machine ran other work at the time.

## The catches (task 4.1)

The module has 102 catch blocks at its head and had 84 on the base: the split day check, the readers of the two ledgers and the look at a running claim hold blocks of their own. 19 let a missing operation through, as rule 2 asks. 14 surround an operation the entry has checked before them, as rule 1 asks. 69 surround no operation of a caller.

The cases stand in `tests/contract/search-refusals.test.ts`, `tests/contract/dream-operations.test.ts`, `tests/contract/dream-promises.test.ts`, `tests/core/brain/dream-pass-steps.test.ts` and `tests/core/brain/dream-queue/queue-additions.test.ts`. The first of them also pins the number of catches of rule 2 by file.

Rule 2, the refusal leaves the catch:

| File | Functions, one catch each unless a number says otherwise |
| --- | --- |
| `dream-apply.ts` | `confidenceReceipts`, `executeRetires` (2), `moveConsumedSignals`, `archiveStaleSignals`, `runHealEnrichmentSafely` |
| `dream-scan.ts` | `collectSignals`, `collectPreferences`, `collectRetired` |
| `dream.ts` | `dreamRun`, the lane repair |
| `queue/pass.ts` | `applyAtPassStart`, `produceAtPassEnd`, `withModelWork` |
| `queue/queue.ts` | `applyAccepted` |
| `queue/serve.ts` | `serveReadyWork`, `inputGone`, `closeStaleWork` |
| `trigger/check.ts`, `trigger/due.ts` | `dreamDayLook`, `runDueDreamDay`, the outer catch of each |

Rule 1, the entry has checked what the catch surrounds:

| Catch | What it surrounds | The check |
| --- | --- | --- |
| `owner/create.ts`, `claimDreamOwnerOnCreate` | the device id of the place | `requireDreamPlace`, first statement |
| `owner/status.ts`, `declaredPrimaryAgent` | `loadBrainConfig` | `dreamOwnerStatus`, first statements |
| `trigger/check.ts`, `dreamDayRecordStamp`, `dreamOwnerCheckForgotten` | the store root and the folders of the place | `requireTriggerPlace`, first statement of each |
| `trigger/check.ts`, `trigger/due.ts`, the inner catch of `dreamDayLook` and of `runDueDreamDay` | the warning line | both check `writeWarning` |
| `trigger/due.ts`, `startDueDay`, the judgement of a claim | whether a process runs | `runDueDreamDay`, `requireDreamProcess` |
| `trigger/due.ts`, `startDueDay`, the start of the worker | `command` and `spawn` of the launcher | `runDueDreamDay` |
| `trigger/forget.ts`, `forgetDreamOwnerCheck` | the config and the store root of the place | `requireTriggerPlace` and `config`, before the block |
| `trigger/outcome.ts`, `holdDreamRunClaim`, the first and the third | the place, whether a process runs | `requireDreamPlace`, `requireDreamProcess` |
| `trigger/outcome.ts`, `recordDreamOutcomeResult` (2) | the place, the readers of the decision model | `requireDreamOutcome` |
| `trigger/record.ts`, `adoptLegacyDreamTriggerRecord` | the folders its caller read from the place | `requireTriggerPlace` of the callers |

No operation of a caller lies inside the others:

| File | Functions | What is inside |
| --- | --- | --- |
| `dream-apply.ts` | `settleSignalName` (4), `settleSignalNames`, `storeSignalMoves`, `readFrontmatterOf` | a file of the inbox, its name, the held store view |
| `dream-scan.ts` | `sameFile` | two files compared |
| `dream-stage.ts` | `scanSources`, `stageUnderConfig`, `readManifest`, `applyUnderConfig` (2) | a hash of a file, a line of metrics, the manifest; the apply as a whole, whose error is thrown on |
| `dream-workrun.ts` | `scanDanglingWorkruns` (3) | files of the work runs |
| `dream.ts` | `dreamPass` | the whole pass; the error is thrown on |
| `owner/gate.ts` | `openDreamOwnerStore`, `assertDreamMayWrite`, `dreamStopped`, `underDreamPassLock`, `assertDreamOwnerOn`, `recheckUnboundDreamOwner`, `recheckDreamOwner` | the store, the freeze and the records of the owner; each throws on or says that the owner is unknown |
| `owner/owner.ts` | `readDreamOwner` (2), `releasedCoverage`, `releaseBlocked`, `releaseIfRequested`, `seenClaim` | records of the store and the note of a seen claim |
| `owner/status.ts` | `dreamOwnerStatus` | only an unreadable setting is absorbed |
| `queue/agent-config.ts` | `parseDreamAgentCommand`, `resolveDreamAgentConfig` | JSON of a setting |
| `queue/agent-executor.ts` | `runAgentSession` (3), `runAgentExecutor` (2) | the runs as a whole, whose error is thrown on, the record of a failed run, the release of leases, which calls no work operation, the calls of the run, the log of the session |
| `queue/agent-verified.ts`, `queue/run-record.ts` | `readJson`, `readDreamRun`, `readDreamRunCalls` (2) | files of this device |
| `queue/queue.ts` | `takeWork`, `takeWorkBatch`, `answerWorkBatch` | only a held lock, and an item that cannot be acted on, are absorbed; a refusal is thrown on |
| `queue/rollup-work.ts` | `validate` | the YAML of a note |
| `replay/loop.ts`, `replay/status-view.ts` | `replayWindows` (2), `replayStatus` | only a bootstrap that is not complete, a spent budget and an unreadable replay are absorbed |
| `replay/transfer.ts`, `replay/window-ledgers.ts` | `scanCoverage` (2), `waitForSync`, `readCrossTopicLedger`, `readRollupLedger` | a shard, its size, a ledger |
| `trigger/claim.ts` | `parseClaim`, `readClaim`, `removeIfThere`, `retryFailedReleases`, `releaseClaim` | the claim file |
| `trigger/due.ts` | `startDueDay`, the read of the owner | records of the store |
| `trigger/line.ts` | `silentOwnerLineFor`, `dreamAgentUnset` | the state of the replay, settings handed over |
| `trigger/outcome.ts` | `readReplayFacts`, `holdDreamRunClaim`, the second, `releaseOf` | the state of the replay, the claim file |
| `trigger/record.ts` | `triggerStoreRoot`, `parseDreamTriggerRecord`, `readDreamTriggerRecord`, `unshowLine` | a root resolved from values, the record of the day |

Outside the module the summary, the brief, the lane, the doctor, `ensure-current.ts`, the hook, the server and the executor of an agent session are covered by the lines on tasks 4.2 and 4.3 above and by the same pin.

## Each guard removed once (tasks 1.2 and 9.1)

Every removal was made alone in a disposable copy of the change, and the named tests ran with it. Without a removal the same files pass. One row had no test of its own: the check of the lease token was covered by the check of the generation, so `queue.test.ts` got a case with the live generation under another token. One row named the wrong tests: the floor of evidence is held in a pass by `retire-siblings.test.ts` and `dream-store-reads.test.ts`, while `dream-destructive-gate.test.ts` holds the function alone. The table in the design is corrected.

| Removed | Fails |
| --- | --- |
| the refusal of a device that is not the owner | `gate.test.ts` 3, `gate-entry-points.test.ts` 10, promise 1 |
| the second look a fresh claim waits for | `gate.test.ts` 10, promises 1 and 3 |
| the lock of a pass | `pass-lock.test.ts` 2 |
| the lock given back when a pass ends | `pass-lock.test.ts` 2, promises 1 and 3 |
| the second check of the owner under the lock | `gate-entry-points.test.ts` 5 |
| the wait of a new owner | `transfer.test.ts` 4, promise 3 |
| the frozen plan of an interrupted pass | `commit.test.ts` 1, `rollup-resume.test.ts` 1 |
| the rules written before their signals leave the inbox | promise 2 |
| the stop at a gap | `admission.test.ts` 3 |
| the instant of a replayed window | `equivalence-*.test.ts` 12 in five files |
| the partition of a private plan | `privacy.test.ts` 3 |
| the lease token of an answer | `queue.test.ts` 1, the added case |
| the lease of another owner | `owner-moved.test.ts` 1 |
| the state an apply asks for | `queue.test.ts` 1 |
| the live worker of a claim | `check.test.ts` 1 |
| the pin of a rule | `brain.dream.test.ts` 2 |
| the floor of evidence | `retire-siblings.test.ts` 1, `dream-store-reads.test.ts` 1 |
| the look for a removal during the pass | `dream-store-reads.test.ts` 1 |
| the snapshot before the first effect | `snapshot-gate.test.ts` 4, `commit.test.ts` 2, promise 4 |
| the check of a drifted bundle | `dream-stage-lifecycle.test.ts` 2, promise 5 |
| the refusal of a bundle with windows behind it | `staged.test.ts` 4 |
| the dry run | `dream-progress.test.ts` 1, `review-candidates.test.ts` 8, promises 5 and 6 |
| the refusal of a preview filter in a live pass | `review-candidates.test.ts` 1 |
| the strictest visibility of a draft | `dream-drafted-visibility.test.ts` 6 |
| the reach of a hosted model | `decision-executor.test.ts` 1 |
| the setting for private items of the agent | `agent-executor.test.ts` 1, `dream-private-not-allowed.test.ts` 3 |
| the token, the expiry and the owner revision of a run, one at a time | `run-record.test.ts` 1 each |
| the wait for the private part of an admission | `privacy.test.ts` 1 |
| the three days of a gap | `admission.test.ts` 2 |
| the refusal below local reach | `dream-reach.test.ts` 10 |
| the claims kept apart by brain | `dream-two-vaults.test.ts` 1 |
| the check of the members at the entry of `dream` | `dream-operations.test.ts` 2 |
| `due.ts` left out of the look of the day | `dream-door.test.ts` 1 |
| the door without values of its own | `dream-door.test.ts` 2 |
| the place handed to the topic plan | `dream-one-configuration.test.ts` 1 |
| the configuration of the doctor's look at the queue | the same, 1 |
| the row of the day record in the ownership table | `ownership.test.ts` 1 |

The seventh promise, two brains in one process, fails with the claims not kept apart by brain. The seeded faults of the protocol are the same proof for its rows (section after the next).

## Reports (tasks 0.3 and 9.3)

The commands of the daily pass ran on the base and on the head with one fixed clock and were compared without identifiers, times, hashes and durations. Every command prints the same text and errors and ends with the same exit code.

- On a new brain in files, 39 commands, and on a new store, 40: `brain dream` with `--dry-run`, `--step scan` and alone, `dream run`, `dream status`, `dream owner`, `dream queue`, `dream agent`, `brain summary`, `brain maintenance status`, `brain doctor`, a rejection, over days with signals, a day with none and forty days later.
- `store init` with an owner, traced on the main branch and now: the same text and exit code, 524 files loaded before and 519 now. `brain_brief` with the digest: 1429 before, 1374 now.
- The set and the order of the work operations at every surface stand in one table, "Work operations registered" in the evidence of `topics-door`.
- On a new brain in files, 29 commands: `brain dream stage`, `list`, `validate`, `apply` and `discard`, the last after a stage that changes nothing, `settings set dream.auto` with `false` and `true` and the status after each, the refused first pass of a fresh claim, the pass of the next day, `brain maintenance run` and `brain summary --json`.

The first run leaves 928 and 935 files on both sides. In the second every folder of the brain and its state holds the same number; only the cache Bun keeps of the files it loaded is smaller on the head, 851 against 857. The files themselves carry times and identifiers and were not compared field by field. Not compared this way: the tools, whose answers the tests hold. The folder of the reports is not kept, so no checksums of it are recorded.

## The protocol (tasks 7.1 to 7.6)

- All 13 checks of the base stand in `checks.json` with the same file, invariant, bound and kind; 11 are added, so 24. Every bound is ten steps. All 24 kept traces of the base are there with the same actions and choices; 21 of them hold more state variables, and the end state of `gate-second-before-release` differs because a release now names the device it is written to. Nine traces are added, so 33.
- Every trace is replayed through the door and agrees with the code. No behaviour the model forbids was found.
- Nine seeded faults, each a patch in `verification/dream-owner/faults/`, are each caught by a trace that is named; the copy without a patch agrees with the checkout.
- The arrival row first ran out of its time. The checker copies the argument of a definition to every place that uses it, so the nested folds of five records grew with each record and the time went into that step, not into the search. The folds have names now. The row also follows two receivers instead of three, and each carries the lengths of the prefixes it holds.
- Both convergence rows hold by construction and are candidates: under the ordinary rule the fold does not read the order of arrival. A row that inserts each arriving record by its store key was measured and not kept: within the 360 seconds of one check it reached step 8 of ten with two receivers in `arrival`, and step 7 with the three devices of `convergence`, and its time more than doubles with each step.
- The generated histories run in ten files with fixed counters for each part, whose sums are held to the least number. On a disk whose synced writes are slow, one owner history takes about four seconds, and on a memory file system a fifth of one; a test holds four histories of the owner or five hand-overs.
- The replay tests build the brain they start from once and put a copy of it back for each case, the history shared by the daily passes and the replay runs once, and the matrix of the stop points is six tests over the same 11 points. On that disk, about 18 milliseconds for one synced write, the matrix took 54 seconds in one test and takes 4 to 8 in each of six; the gap of thirty days went from 43 to 31, the two tests of a frozen rollup from 38 and 30 to 18 and 5. What is left is mostly the synced writes of the passes under test: 1559 in the gap of thirty days, 734 in the longer rollup test. No limit was raised.
- `bun run verify:models --only dream-owner`: all 24 checks have their expected word. They took 767 seconds in sum and 98 at most, on a machine under a load of about 20 on 16 processors. The limits are 900 and 360.

## Acceptance (tasks 9.2 and 9.3)

- Dream and topics were accepted together, on the main branch with the door of the search.
- `boundaries:check`, `fmt:check`, `check:paths:strict`, `catalog:check`, the pack list, the plugin mirrors, the version check, the type check, the linter and the strict validation of both changes pass.
- The unpatched copy agrees with the checkout, and each of the nine seeded faults is caught. All 33 traces agree.
- The whole suite ran once in four shards: 3293 files, 45327 tests pass, 75 are skipped, 4 fail. The four look for the transcripts of Codex below the home folder, while the run had named another folder for them in the environment; without that variable their two files pass. One shard passed the memory limit of its first run and ran again with two workers instead of four.
- The Python plugin tests: 232 run, 2 skipped, none fails.
