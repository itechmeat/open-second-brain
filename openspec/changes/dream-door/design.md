# Design

## Context

`src/core/dream/` runs the daily pass of Open Second Brain: it reads signals and rules, writes, rewrites and retires rules, replays missed days, serves a queue of model work and decides which device may do so. The catalogue gives it layer `domain` and tier 2.

M is a measurement, P a projection. All figures were taken before the search and store migration modules merged; loads were taken on the branch of the search module. Task 0.2 repeats them on the merged base.

| Fact | Figure |
| --- | --- |
| Files, lines | 75, 21567 (M) |
| Inner files of declared modules it imports | 35: of policy, secrets, rules and the decision model (M) |
| Host files it imports | 5: `src/core/config.ts` and, under `src/core/runtime/`, `collect-garbage.ts`, `platform-dirs.ts`, `process-alive.ts`, `run-program.ts` (M) |
| Files of a later module | 1: `src/core/commitments/decisions/receipts.ts` (M) |
| Shims | 1: `src/core/brain/time.ts`, 14 edges (M) |
| Carried baseline entries | 77: 8 of C2, 1 of C3, 2 of L1, 14 of R4, 52 of D1 (M) |
| Names and edges from outside | 211 names, many of them used by tests only; 495 edges, from 134 test files and the shipped files of Decision 7 (M) |
| Edges that become inner when the two neighbours are declared | search: `correction-coupling.ts`, `freshness-trend.ts`; store migration: `detached-launcher.ts`, `dream-owner-state.ts`, `lane-id-repair.ts`, `worker-log.ts` (M) |

The figures of the decision model, of the notes and of the owner of `chainVerdict` hold on the branch of the search module and not on the base of this folder: there the decision model has its light door already. `rg -o '^    async (\w+)' -r '$1' src/core/decision-model/open.ts` prints its groups, among them all seven Decision 4 names, and every value the unit imports from that module is a member of one of them (19 of 19, M).

These commands derive every list of this design, in both directions. A list here is a reading of their output and decides nothing by itself:

```sh
bun run boundaries:measure -- --module core/dream > "$T/dream.txt"
rg '^(inner|host|later|shim|carried|exception|allow)' "$T/dream.txt"  # out of the unit
rg '^incoming' "$T/dream.txt" | rg -v ' tests/'                       # into the unit
rg '^door' "$T/dream.txt"                                             # names used outside
rg -n 'require\(|await import\(|process\.(env|pid|platform)|homedir\(|Date\.now|new Date\(\)' src/core/dream
rg -n '\bcatch\b' src/core/dream
git grep -n 'core/dream/' -- 'src/**/module.json'                    # declared modules that except a file of the unit
```

**Preconditions.** Both parts of `search-door` and both corrections of Decision 2 are merged. `core/store-migration` need not be declared (Decision 10). `MissingOperationError` arrives with the first part of `search-door`.

## Decision 1. One pull request, after two corrections

| Work | Acceptance | A violation that must fail |
| --- | --- | --- |
| Missing safety tests | each row of Decision 2 has a passing test | the guard of the row removed |
| Names, ports, refusals | no `inner`, `host`, `later` or `shim` line of `core/dream` | one member left out at one entry |
| Day check, ledgers, loads | the sets of Decision 6 | an import of `due.ts` added to `trigger/check.ts` |
| Door and declaration | the gate accepts the module; the door closure is two files | a value exported by the door |
| Protocol evidence | the checks, controls and traces of today plus the additions below | each seeded fault |

One pull request carries all of it. The neighbours needed two because their early part had to merge below other open work. Nothing waits for the ports of the dream, so a second pull request would only merge a half-changed module.

The correction is a pull request of its own and merges first, for a safety reason: it changes what a pass writes, while this change must be able to state that no result changes. It also reaches users without waiting for two other modules.

A second correction, `dream-release-coverage`, repairs F4 and F5 of Decision 2 and merges before this change for the same reason. Recorded reports and records are taken after both, so no slice of this change alters a result.

The deltas for policy, rules and the kernel doors modify or extend requirements that the neighbouring changes add. They are archived after those changes. Of these three capabilities only the kernel doors are in `openspec/specs/` today (M); one that is still missing at the archive is carried there first. The number of groups in the rules delta counts the read groups of both neighbours; task 0.2 counts them again.

The ten steps of `docs/module-graduation.md` and where each is decided:

| Step | Decided in |
| --- | --- |
| 1 measure | Context, task 0.2 |
| 2 level | Decision 8 |
| 3 dependencies | Decisions 3, 4 and 8 |
| 4 context, host inputs, state | Decisions 4, 5 and 7 |
| 5 door and own imports | Decisions 3 and 7 |
| 6 declaration | Decision 8 |
| 7 handlers and importers | Decision 7 |
| 8 contract page and tests | Decisions 8 and 9 |
| 9 tier 2 evidence | the section after Decision 8 |
| 10 records and loads | Decisions 6 and 8, section 8 of the tasks |

## Decision 2. Data safety

**Held today.** Paths are under `tests/core/brain/` unless they begin with `tests/`.

| Property | Held by |
| --- | --- |
| A device that is not the owner, or cannot read the ownership, writes nothing, at every entry | `dream-owner/gate.test.ts`, `gate-entry-points.test.ts`, `owner.test.ts` |
| Two devices that claim before a sync agree on one owner; a fresh claim waits one look | `dream-owner/owner.test.ts`, `gate.test.ts`; the model |
| One pass at a time on a device; a dead holder is taken over, a live one is not; the owner is checked again under the lock | `dream-owner/pass-lock.test.ts`, `release-points.test.ts`, `gate-entry-points.test.ts` |
| A new owner waits for the coverage the release names; a forced take says what may be missing; late records count once | `dream-replay/transfer.test.ts` |
| A window is admitted and planned before its effects; an interrupted pass on a store resumes the frozen plan and audits nothing twice | `dream-replay/commit.test.ts`, `new-preference-resume.test.ts`, `rollup-resume.test.ts`, `ledgers.test.ts` |
| A gap, a rebased shard or a clock set back stops the replay | `dream-replay/admission.test.ts`, `incomplete-stream.test.ts`, `bootstrap.test.ts` |
| A replay equals the passes it stands for | `dream-replay/equivalence-*.test.ts` |
| Private evidence stays in its partition | `dream-replay/privacy.test.ts`, `dream-private-evidence.test.ts` |
| Two workers never hold one item; an accepted answer is applied once; a wrong generation is refused | `dream-queue/take-concurrency.test.ts`, `queue.test.ts`, `dead-holder.test.ts`, `owner-moved.test.ts` |
| One worker per day; a lost worker is retried; the day record is replaced whole | `dream-trigger/check.test.ts`, `record.test.ts`, `entry-points.test.ts` |
| A pinned rule stays; a rule with fresh evidence is not retired; a retirement by a person is not undone | `tests/core/brain.dream.test.ts`, `dream-store-reads.test.ts`, `retire-siblings.test.ts`, `dream-replay/equivalence-retire.test.ts`; `dream-destructive-gate.test.ts` holds the function alone |
| A removal that arrives during a pass is not undone | `dream-store-reads.test.ts` |
| No effect before the snapshot exists; one snapshot for a replay; a restore is ordered, contained and has its own recovery point | `snapshot-gate.test.ts`, `dream-replay/commit.test.ts`, `snapshot-restore-order.test.ts`, `snapshot-extract-containment.test.ts`, `snapshot-recovery-point.test.ts` |
| A staged bundle that drifted, or that has windows behind it, is refused without a write | `dream-stage-lifecycle.test.ts`, `dream-stage-archive-drift.test.ts`, `dream-replay/staged.test.ts` |
| A dry run writes nothing; a preview filter is refused in a live pass | `dream-progress.test.ts`, `dream-owner/gate.test.ts`, `review-candidates.test.ts` |
| A rule drafted from reserved or scoped sources keeps their visibility | `dream-drafted-visibility.test.ts` |
| A private item does not leave the machine through a hosted model; a later shared item waits behind earlier private work; with `dream_agent_private` off the agent is offered no private item | `dream-queue/decision-executor.test.ts`, `dream-queue/partitions.test.ts`, `dream-agent/agent-executor.test.ts`, `tests/core/board/dream-private-not-allowed.test.ts` |
| A run is served only with its token, before its expiry, within its item budget and for its owner revision; a dream session starts no other | `dream-queue/run-record.test.ts`, `tests/mcp/dream-executor-profile.test.ts`, `dream-agent/agent-executor.test.ts` |
| A device waits for the private part of an admission; a gap is left out after three days, reported, and its records come in late | `dream-replay/privacy.test.ts`, `dream-replay/admission.test.ts` |
| Below local reach a pass, a stage and an apply are refused | `tests/mcp/dream-reach.test.ts` |

**Repaired by the correction.** Its tests stay as they are and are part of the base:

| Id | What happened | What holds after it |
| --- | --- | --- |
| F1 | On a brain that is not on the store, a retirement whose move failed was reported and logged as done, and every later pass repeated it | A retirement counts after its write; a failure is the warning `retire-failed`; a retired page with another text is kept and the rule takes the next free name |
| F2 | `dream run --config <file>` mixed the records of two brains when the machine's own configuration named another store | The configuration that was given decides every read and write, for the staged forms, the tools and the launched agent too |
| F3 | The move of a consumed signal replaced another file of its name in `processed` | The signal takes a free name before anything cites it; an equal file counts as the same signal |

The same correction puts the run files behind the owner restriction, refuses a rollup target with a backslash, and reports settings that cannot be read as unknown.

**Repaired by the second correction.** Its tests are part of the base too:

| Id | What happened | What holds after it | Test |
| --- | --- | --- | --- |
| F4 | A release named the last window among the records that could be read, so a damaged last day gave the day before it, and the next owner could evaluate the lost day again. A device that handed the role on before that coverage arrived named less than the release before it, and one that took a role released to nobody did not wait at all | A release is refused while a line that may hold a later coverage record cannot be read (cut short, damaged, set aside, or a body that has not arrived); another kind of record blocks nothing, and the refusal ends with the next window the device covers. A release never names less than the last one unless a forced claim came between. The next owner waits for the named window whether the release named it or nobody; `--here --force` on the waiting owner ends the wait when the old device is gone for good | `dream-owner/release-coverage.test.ts`, `dream-replay/transfer.test.ts` |
| F5 | On a brain served from the store, a pass wrote its first window, a snapshot and the accepted queue answers before the gate of a store migration refused it, a stage was not refused, and a pass with no vault never asked. A refused pass could hand the role over, spend the catch-up of a fresh claim and count as a failed day | `assertDreamMayWrite` in `src/core/dream/owner/gate.ts` stands in the owner gate before the look, at the start of what runs under the pass lock (`underDreamPassLock`), in every change of the work queue and at every replay record; with no vault any held gate refuses. A refused pass leaves no trace and the day check starts no worker. The error says that nothing was written only when that is true | `tests/cli/dream-write-gate.test.ts`, for both kinds of brain, from each command, the tool with its staged forms, and the queue; `dream-owner/stopped-brain.test.ts` |

The corrections add edges out of the dream folders that task 0.2 counts: from `owner/gate.ts` to the migration gate, the content write gates and the freeze gate of storage, and from `replay/transfer.ts` to the shard reader, the shard list and the store engine.

**Without a test.** G1, G3 and G4 were probed on scratch brains and hold today; of G2 the case of a missing snapshot folder was. Their tests are the first tasks. The rule for all rows: a property test that fails is stated here and repaired before a slice touches its file.

| Id | Property | Test to write |
| --- | --- | --- |
| G1 | A pass on a brain without a store, stopped at any checkpoint or between a rule write and the moves of its signals, ends after a rerun with the same rules and signals | `dream-interrupted-tree.test.ts`, one case for each checkpoint. It also records a known limit: a stop after the writes and before the log loses that log line, and only the open run journal shows it |
| G2 | A pass whose snapshot cannot be made, or fails part way, leaves rules and signals as they were | cases beside "dream reports the archive directory" in `snapshot-gate.test.ts`, which asserts the message and no bytes |
| G3 | Restoring the snapshot of a pass gives back every file the pass changed, and the next pass finds the same signals | `dream-snapshot-restore.test.ts` on a brain without a store. On a store the restore is refused, held by `tests/cli/brain-snapshot-store-only.test.ts` |
| G4 | A bundle applied but not yet archived is refused as drifted when applied again, and nothing changes | a case in `dream-stage-lifecycle.test.ts` |
| G5 | One configuration decides every read and write, by the value that is passed | `dream-one-configuration.test.ts`: the environment names a decoy store that must stay byte-identical, for each entry. It runs a second time in a disposable copy whose `withConfigFile` only calls its argument, where the calls Decision 4 lists are the only ones left |
| G6 | A missing operation is refused by name before the first read or write | one case for each entry and member (Decision 5) |
| G7 | Two brains in one process do not affect each other, a failed claim release included | `tests/contract/dream-two-vaults.test.ts` |

## Decision 3. Names that need no port

A name goes to a file of the kernel or of storage that already holds its subject and that every point loading the name loads today. Its owner keeps it in its own inventory.

| Names | Home |
| --- | --- |
| `isoDate`, `isoSecond`, `compactRunStamp` | `isoDateAt`, `isoSecondAt`, `compactRunStampAt` of the `core/paths` door, with a test of equal results |
| `isTombstoned`, `SUPERSEDED_BY_KEY`, `resolveChainTip`, `isValidDeviceId`, `UNCONFIGURED_AGENT_NAME`, `stateRootDir`, type `OwnerProtection` | the `core/paths` door |
| `resolveAgentName` | `resolveAgentNameWith` of the same door, over the host values of the caller |
| `describe`, the description of a JSON value | `core/text`, a value its door exports from now on; policy imports it from there |
| `chainVerdict` | the `core/paths` door, which declares it; the branch of the search module imports it from there already (M) |
| `DREAM_RUN_ENV`, `DREAM_TOKEN_ENV`, `DREAM_SESSION_WORD`, `insideDreamSession`, `dreamSessionLine`, `dreamSessionRunOf`, `beginsWithDreamSessionLine` | `src/core/paths/session-adapter.ts`, exported by the door. `core/brain/sessions` is declared and holds an exception for the file that has them now; declaring `core/dream` would turn it into a finding of M2, so the names move and the exception is deleted |
| `DREAM_WORK_TAKE`, `DREAM_WORK_ANSWER`, `DREAM_WORK_FINISH`, `DREAM_EXECUTOR_TOOLS`, `DREAM_EXECUTOR_SERVER_NAME` | the same file; the executor server reads them while it loads |
| `DREAM_OWNER_STATE_DIR`, `DREAM_PASS_LOCK` | `src/core/paths/device-state.ts`; both modules import them from the door |
| `DREAM_STEP`, `DREAM_STEP_RUNNABLE`, `DREAM_GATE`, `DREAM_GATE_NAMES`, `DREAM_NOT_OWNER_CODE`, `DREAM_REPLAY_BEHIND_CODE`, `DEFAULT_FACT_ROLLUP_THRESHOLD`, `DEFAULT_ROLLUP_IDENTITY_THRESHOLD` | `src/core/paths/policy-vocabulary.ts`, exported by the door. Tool schemas, usage lines, the error table and `src/core/brain/config-template.ts` read them while they load |
| `classifyFreshnessTrend` with its types, and the other names of `src/core/search/freshness-trend.ts` | `src/core/paths/time.ts`, exported by the door. The classifier is a pure function of the instant and the evidence, and it has three readers in three units: the refresh of a pass, the ranking of a search and `src/core/brain/temporal/belief-evolution.ts`. A group of the search handle would make the commands of the last one load the search door, and the forwarder under `temporal/` has no recorded edge to the declaring file. The declaring file and both forwarders are removed |
| `JACCARD_MERGE_SUGGEST_THRESHOLD` | `src/core/paths/policy-vocabulary.ts`, exported by the door; `dream-plan-cross-topic.ts` reads it while it loads |

The names go into files of the declared kernel module and not into the flat files `types.ts` and `path-constants.ts`, which no module has claimed yet. The doors of `core/paths` and `core/text` are pinned, so the change has a delta for `kernel-doors`, and the contract pages and the inventory of `tests/contract/kernel-doors.test.ts` change with it. Task 2.2 compares the load set of every point that loads one of these names.

## Decision 4. Ports

There is no common container. A function declares a `Pick` of what it reads. `dream()` stays synchronous, so its operations are loaded before it starts.

| Port | Members | Taken by | Passed by |
| --- | --- | --- | --- |
| D1 `DreamOperations` | the values listed below | `dream()`, `stageDream`, `applyDreamBundle`, the replay loop, for live and dry runs | every caller of a pass, from `loadDreamOperations` |
| D2 `DreamScanOperations`, a `Pick` of D1 | what `dream-scan.ts` reads | `scanBrain`, `scanInboxForArchive`, `runDreamStep` | `brain reject`, `inbox-archive-check.ts`, from the same composer |
| D3 `DreamHost`, extended | today's three members; `openReceiptBatch`; `collectBetweenSteps`; `writeWarning`, which is D7 of a pass | live passes | `src/core/upkeep/maintenance/dream-pass-steps.ts`, for its five entries |
| D4 `DreamPlace` | configuration path; readers of the platform, home folder and environment, of the configuration, the served vault, the device id, the agent name and the switch for near-duplicate siblings; the view target; the reader of a secret reference; the warning writer (D7) | owner, queue, replay, trigger, reports, the work agent | the caller, from `machinePlace(configPath)` in `src/core/config.ts` |
| D5 `DreamProcess` | `pid`, `processAlive` | pass lock, claims, run records, day record | the caller, `RUNNING_PROCESS` of `src/core/runtime/process-alive.ts` |
| D6 `DreamAgentHost` | `findProgram`, `programVersion`, `runProgram`, with the types of a start and its end declared beside it | `agent-check.ts`, `agent-executor.ts`, `status-view.ts` | the entries that run or report the agent, `AGENT_PROGRAMS` of `src/core/runtime/run-program.ts` |
| D7, no port of its own | the writer is `DreamHost.writeWarning` in a live pass and `DreamPlace.writeWarning` elsewhere | the direct writes to standard error | the entry, with its present stream |

**What replaces each import of another module's inside:**

| Module | Names | Replacement |
| --- | --- | --- |
| rules | the values the pass uses, among them `loadPreference`, `moveToRetired`, `writePreferenceTxn`, `storePreferenceEntry`, `routeSignalState`, `computeConfidence`, `matchEvidenceForSlug`, `planRetireSiblings`, `regenerateActiveQuiet` | D1, from the new read group `dreamPass` |
| rules | `parseSignalPage`, `parsePreferenceMeta`, `buildChainLookup`, `legacyMemoryPage`, `storeMemoryPages` | D2, from the new read group `dreamScan` |
| rules, policy, decision model | types | type imports of the door |
| secrets | type `OwnerProtection` | Decision 3 |
| policy | `loadBrainConfig`, `resolveGuardrails` | D1, from the new read group `dreamSettings`. No group holds `resolveGuardrails` today, so it is a new member of the handle; `owner/status.ts` takes the first name as a member of its own port |
| notes | `linkCandidateSchemaHint`, `buildLinkCandidateManifest` | D1, from the group of the notes handle that holds them, or their kernel home. They are moving; task 0.2 finds their owner |
| search | `classifyFreshnessTrend` | Decision 3 |
| rules | `preferencePageProse` of `queue/rollup-work.ts` | a member of `dreamPass`; the queue and the context of a work operation carry it to the pass and to the executors alike. It is optional there, as the board host is, because a queue that serves no rollup needs none; the rollup operation, the agent executor, the server of an agent's session and the front door require it by name |
| store migration | `repairLaneEntryIds`, `beginWorkerLogAttempt`, `workerLogAttemptHeader`, `requireDetachedLauncher` and its type | none yet: recorded exceptions until that module is declared (Decision 10) |
| decision model | values of `config`, `questions`, `questions-topics`, `request-floor`, `run`, `state`, `egress-guard`, `use-thresholds`, `topic-operation-vocabulary` | its present groups `config`, `run`, `questions`, `topicQuestions`, `operations`, `thresholds`, `egress`, awaited by the two executors through a dynamic import of the door; the status, the outcome of a pass and the offer to the agent take four functions as members (`decisionModelModeFor`, `decisionThresholdsPathFor`, `mayShareRecord`, `resolveDecisionModelConfig`) |

**The shape of D4 to D6.** `src/core/dream/place.ts` holds their types and nothing that runs.

1. A member of D4 is a reader and not a value: a role, a device id or a setting that changes during a pass is seen where it is read today. A caller that reads one twice reads it twice.
2. The three builders stand beside the functions they bind, in files each entry loads already. A file of their own would be one file more on every route, and most routes have no slack.
3. The wall clock stays the optional argument it is today, and owner protection stays its own argument: it is already a required value of each function that needs it, with an owner in the paths door.
4. Every member is checked in the first statement of an entry. A default that is read from the machine before that check is a read before the refusal, so such an argument is resolved after it.
5. The thresholds of the decision model lie beside the given configuration, whatever the environment names.

The opposite direction, imports of the dream's inside by others, is Decision 7.

The new groups are needed because the existing ones are too wide: for the pass they would add 29 files to `brain dream` and 17 to `brain summary` (P). A read group repeats bindings over files a pass loads today.

1. **One composer.** `src/core/dream/pass-operations.ts` holds `loadDreamOperations`, `loadDreamScanOperations` and `loadDreamStatusOperations`, the last for a status, the doctor and the outcome of a pass. Each opens only the doors it needs. Each caller loads the file itself where it needs it and never at its own load: a static import would open the doors of rules and policy at every tool of the MCP server, and the pins of the tools that need no rules report it. A test compares each member with the binding its owner declares. The policy handle wraps its members, so there it compares results.
2. **The executors are asynchronous already.** They await their groups before they take a first lease. Questions, limits, thresholds and the records of a request do not change.
3. **A value is not a missing field.** An empty device id or an absent owner keeps its meaning. Only an absent member is refused.
4. **Everything loads before the first write.** An installation that is replaced during a pass must not change its code half way.

**The configuration.** The correction brings `withConfigFile`, a scope under which a reader that names no configuration resolves the one the operation was given.

1. The port carries the value. D4 holds the configuration path, each function of the unit takes it from its caller and hands it to everything it calls, and no file of the unit asks for a default.
2. The scope is the safety net only. It stays where the correction put it, at the entries, for readers of other units deep below a pass.
3. No new code relies on the scope alone. No slice adds a call of `withConfigFile` or `operationConfigPath`, with one exception: the listing of the staged bundles was the one entry the correction left outside the scope, and G5 found it reading the decoy store. A lower function that takes no configuration gets a parameter, or is listed with its owner as a call only the scope covers.
4. The proof is the second run of G5, in a copy where the scope does nothing. An entry fails there only through a call the list below names; the list is measured by a copy that logs each read the scope alone answers. An `AsyncLocalStorage` scope also does not reach another process, so the launched worker and the agent keep getting the path by argument and environment.

Calls only the scope covers, because the function of the other unit takes no configuration. Each gets its parameter in the change of its owner:

| Owner | Calls |
| --- | --- |
| storage | the lane file functions of `lane-pages.ts` that the staged forms use; `assertStoreContentWrite`, called by the write gate of a pass |
| rules | the default device and gates inside `writePreferenceTxn`, `moveToRetired`, `wouldRewritePreference`, the signal states, the evidence days and private counts, the active page and the lessons |
| log, snapshots, metrics, intent review | the default gates inside the log append, the snapshot gate, `appendMetric` and the intent review |
| store migration | `repairLaneEntryIds` |
| board, view and the tools of the server | the readers of session logs, the reach filter and the artifact store, which run around a pass and not in this unit |

**Synchronous callers.** A group is awaited by the nearest asynchronous caller and its members are passed down. No synchronous function becomes asynchronous except where this table says so:

| Synchronous today | What happens |
| --- | --- |
| `storeMigrationHost()` | stays synchronous and keeps its edge to `owner/owner.ts` until the declaration of `core/store-migration` makes it asynchronous (Decision 10) |
| `ensureBrainStore()`, called by the dispatcher and by `init.ts` | stays synchronous and keeps its edge to `owner/create.ts` until its unit is declared (Decision 7) |
| `openDreamExecutor()` | takes the group `executor` as a parameter; the command that starts the server awaits it. The names it reads at load are lowered (Decision 3) |
| `readDreamGates()` of the tool | takes `validateDreamGateOverrides` and `DreamGateOverrideError` from the group `pass`, which the handler has awaited |
| the doctor checks of owner, queue and replay | take their members through the options of the doctor, as they take owner protection today; the asynchronous entries load them |
| `recordDreamOutcome`, which signal and exit handlers call | takes values only, resolved and checked before the worker installs its handlers |
| `handleInitialize` of the server | becomes asynchronous and is awaited by `handleRequest`, which is asynchronous already |

**Before the closed questions.** A live run prepares the closed questions ahead of its pass, which writes to the work queue, stores answers and may start an agent. The group `pass` therefore has `requireDreamPass`, which checks the operations, the place and the host record. `dream run`, `brain dream`, the dream task of the lane and `brain_dream` call it before that work. The host record is built there without a board page; the page is still looked for when the pass is about to start. The lane gets both forms from `dreamPassHostAtStart`: `checked` and `load`. The operations of the view step are imports of that step today and join the check when the view takes them from its caller.

## Decision 5. How a missing operation surfaces

The three rules of the neighbouring modules hold:

1. **Entry.** An entry checks every member its run needs in its first statement, before any `try`, early answer, read or write. It raises `MissingOperationError` through the helpers of the `core/paths` door. `DreamHostMissingError` and `DreamHealEnrichmentMissingError` become subclasses of it with their present messages.
2. **Inside.** A catch around a call that takes a port rethrows that error first. What it absorbs for another reason stays absorbed.
3. **Outside.** A caller that absorbs failures for its reader checks the members it hands over before its block of best effort.

| Place | Rule | Answer a missing operation could get without it |
| --- | --- | --- |
| `dream.ts`, the lane repair | 1, 2 | no repair |
| `dream-scan.ts`, the readers of signals, rules and retired rules | 1, 2 | a readable file reported as damaged |
| `dream-apply.ts`, receipts, both catches of a retirement, both signal moves, the heal step | 1, 2 | a rule reported as retired, a signal left in place |
| `dream-stage.ts`, sources and metrics | 1, 2 | a bundle without a source |
| `queue/agent-executor.ts`, the release of leases at the end of a session | 1, 2 | a release error in the report |
| `src/mcp/dream-executor.ts`, both catches of a call | 2, 3 | a refusal of the work item |
| `owner/create.ts`, `owner/status.ts` | 1, 2 | no owner, no primary agent |
| `queue/pass.ts`, `queue.ts`, `serve.ts` | 1, 2 | a warning, an answer kept as failed |
| `replay/loop.ts`, `replay/status-view.ts` | 1, 2 | a window reported as waiting |
| `trigger/check.ts`, `due.ts`, `forget.ts`, `line.ts`, `outcome.ts` | 1, 2 | "nothing to do", or a day left open |
| `brain summary`, `brain_brief`, the maintenance lane | 3 | an error line |
| `store-side-pass.ts`, whose loop absorbs every failure of a soft check | 3, before the loop | a missing finding |
| `brain reject`, the scan for similar rules | 3, before the retirement | a warning, after the rule is retired |
| `ensure-current.ts`, the look of the owner | 3 | a line among the maintenance errors |

`review-candidates.ts` has no catch around its dry pass, so the refusal reaches its caller without a rule.

**The session hook, the server and the worker.** Here an error that escapes does harm of its own: the hook would end without the rules of the user, the server would refuse its handshake, and the worker would keep its claim.

1. `hooks/active-inject.ts` calls the look and the due step each in a block of its own. A refusal is written to standard error with the name of the member, and the injection goes on. This is a report and not an absorbed answer: the test of the hook fails when the line appears in a complete installation.
2. The server does the same: the handshake and the call go on without a note, the reason is on standard error, and the mark of the day is taken back, so that the next call looks again.
3. `dream run` checks the members of the outcome before it takes the claim and installs its handlers. No refusal can then arise inside a handler.

The unit had 84 catch blocks on the base (M) and has 102 at the head. Task 4.1 gives each one a line of evidence, with its rule or with the reason why no port call lies inside.

## Decision 6. Loads

The comparison is of file sets on the merged base. A growth this section names is written to `accepted-loads.json` of this folder, the accept file of the measurement, and to nothing else. A file may arrive only if this section names it for that point. No pin is raised, and a pin with slack is lowered.

**New files.** L: `src/core/dream/replay/window-ledgers.ts`, with the versions and readers of the two ledgers that `replay/ledgers.ts` takes today from `dream-plan-cross-topic.ts` and `rollup-ladder.ts`. Those two files import a large part of the planning. D: `index.ts` and `open.ts` of the module. P: `pass-operations.ts`. N: the `index.ts` and `open.ts` of rules, notes, search, store migration and the decision model, each only where a point does not load it yet.

The column "Leaves" counts files before a group the point really uses loads some of them back.

| Traced point | Base, of it dream (M) | Leaves (P) | May arrive |
| --- | --- | --- | --- |
| `active-inject` | 853, 26 | 5 | L; on a day that is due, D |
| `session-capture`, `pulse-reply`, `pulse-session-end` | 509, 2; 533, 3; 525, 3 | none | none |
| All other hooks | no dream file | none | none |
| `brain reject` | 404, 1 | 3 | D, P, N of the scan, and no total above the base |
| `brain set-primary` | 412, 14 | 48 | L, D |
| `brain settings list` | 365, 3 | 3 | none |
| `brain note` | 414, 17 | 26 | L |
| `store status`, `store path` | 540, 13 | 17 | L, D |
| `brain migrate-store --dry-run` | 775, 14 | 14 | L, D |
| `brain digest`, `brain health` | 573, 18; 964, 33 | 4; 3 | L; `brain health` also P and N of the decision model, and no total above the base |
| `brain doctor` | 999, 33 | 3 | L, D, P, N of the scan and of the decision model, and no total above the base |
| `brain status` | 1043, 58 | 33 | L, D, P, N of the decision model, and no total above the base |
| `brain maintenance status` | 901, 61 | 64 | L, D |
| `brain pulse` | 476, 3 | none | none |
| Every MCP tool that runs no pass | 1572 to 1594, 70 | 6 | L, D; `brain_dream_owner`, `brain_review_candidates` and the health, status and doctor tools also P and N, and no total above the base |

`brain reject` loads the scan only when the comparison with similar rules is switched on, which it is not by default, and it does so before the retirement. As installed it stays below its base. With the comparison on, the two files of the door come on top of the base: the scan has no other way in.

`brain reject` and the doctor have little room. Where the composer does not fit, the caller builds D2 from the groups it loads already, and P and N do not arrive. The total decides.

**Dream's own infrequent routes.** These run a pass or manage the role. They are the only ones that may exceed their base, and only by the files named here:

| Route | Base, of it dream (M) | May arrive |
| --- | --- | --- |
| `brain dream`, live, dry and `--step`; `brain_dream` | 845, 64; 1579, 70 | L, D, P, N: at most 14 files (P). Of the 87 that leave, those of the staged forms and of the queue reports stay away |
| `brain dream stage`, `list` | 829 on the base, 805 on the head | as above |
| `dream run` | 840, 67 | as above |
| `dream status`, `owner`, `queue`, `agent` | 820, 67 | L, D, P, N of the decision model; 91 leave |
| `brain summary`; `brain_brief` when it runs its dry pass | 1009, 58; the second is traced in task 0.2 | L, D, P, N; rules and notes are loaded there today, so at most 8 (P) |
| `brain settings set` and `unset` of `dream.auto` | traced in task 0.2 | D |

**The day check.** `trigger/check.ts` loads `due.ts` by `require` today, and `trigger/record.ts` loads the local lock twice in the same way. The lock is loaded at every traced point that loads `record.ts` (M), so those two become static imports. The check is split. `dreamDayLook` stays synchronous and light in `check.ts`; it answers "nothing", or returns the input of the due step. `runDueDreamDay` in `due.ts` does the rest and is the only member of the group `dayDue`. The look and the two readers of the day record are the group `dayLook`, which the server loads before it serves; one group for both would load the due step on a closed day. The session hook is asynchronous and awaits `dayDue` only when the look asks for it. In the MCP server `checkDreamDay` becomes asynchronous. It marks the day as checked before it awaits, so that parallel calls start one step, reads the stamp of the record again after the wait, because the step writes the record, and takes the mark back when the step fails. A refusal as stale leaves the day unmarked, as today. Because `initialize` waits now, a request that arrives while it is answered is answered after it, in the order of the base. The claim file still prevents a second worker.

**Load points of the graph.** The measurement counts the static closure of every point, which is not the list of traced routes above. Of its 733 points the files that arrive are only `window-ledgers.ts`, at 27 points where it replaces planning files, and the opener, at 13 points that open the door. Every point but one holds fewer files than on the base or as many; the exception is `src/mcp/rule-claims-operations.ts`, which holds the two files of the door more. `accepted-loads.json` lists the 40 arrivals.

**`dream.auto`.** The settings writer calls `forgetDreamOwnerCheck` only for this key, and it does so after the write. `brain settings` and the settings tool therefore ask `resolveSettingName(name).key`, the function the writer itself uses, and load the group `forget` before the write when the key is `dream.auto`. A comparison of the raw text would miss `brain.dream.auto` and a padded name. A name this function refuses is left to the writer, which refuses it with the value in its message. For any other key they pass an operation that raises an error if it is called. That form exists twice, in `role-tokens.ts` and `schema-mutate-store.ts`. The writers of pulse names and order, of the primary agent and of the health baseline never write the key, so they pass it too and lose their import of `trigger/forget.ts`.

Time is stated for `active-inject`, `brain dream` and `dream run`: the median of 20 runs on base and head.

## Decision 7. The door

`index.ts` exports `openDream` and types. `open.ts` has the method `groups` and one method for each group, by literal relative dynamic imports. Members are identical bindings. Opening loads no file and holds no state.

| Group | Members from | First users |
| --- | --- | --- |
| `pass` | `dream.ts`, `dream-gates.ts` | `brain dream`, `dream run`, `brain summary`, `brain_brief`, `brain_dream`, the lane, `review-candidates.ts` |
| `operations` | the three composers of `pass-operations.ts` | every command, tool and task that runs a pass or shows a status |
| `scan` | `dream-scan.ts` | `brain reject` |
| `step` | `dream-step.ts` | the `--step` forms |
| `staged` | `dream-stage.ts`, and of `replay/behind.ts` the class `DreamReplayBehindError` | the staged forms |
| `owner` | `owner/gate.ts`, `owner/owner.ts`, `owner/status.ts` | `dream owner`, `set-primary`, `brain_dream_owner`, `store-migration-host.ts` |
| `creation` | `owner/create.ts` | `store init` |
| `run` | `trigger/claim.ts`, `trigger/outcome.ts`, `trigger/record.ts` | the entries that hold a run claim |
| `dayLook` | `trigger/check.ts` | the MCP server |
| `dayDue` | `trigger/due.ts` | the MCP server and the session hook, on a due day |
| `dayStatus` | `trigger/status.ts` | `dream status` |
| `forget` | `trigger/forget.ts` | the settings verbs and tools |
| `queue` | under `queue/`: `queue.ts`, `constants.ts`, `operations.ts`, `records.ts`; `readDreamOwner` of `owner/` | `dream queue`; the part the board and the topics take in a pass, the topic review and the digest |
| `queueStatus` | `queue/status-view.ts` | the status forms |
| `replayStatus` | `replay/status-view.ts` | the status forms |
| `agent` | under `queue/`: `agent-config.ts`, `agent-check.ts`, `agent-presets.ts`, `agent-verified.ts` | `dream agent` |
| `executor` | under `queue/`: `dream-session.ts`, `operations.ts`, `queue.ts`, `run-record.ts`, `serve.ts`, `rollup-work.ts`, `agent-check.ts`; `openDreamOwnerStore` and `readDreamOwner` of `owner/` | `src/mcp/dream-executor.ts` |
| `executors` | under `queue/`: `decision-executor.ts`, `agent-executor.ts`; `assertDreamOwner` of `owner/` | the topics, before a live pass that may ask a model |

An operation of the queue is handed what it needs of the queue in its context, which one function builds for every call: `work` with `dreamWorkInputHash`, and `boardReads`, what the caller read of the session logs before the pass, for an apply at the start of that pass and for no other call. The types of the reads stand beside the context. A step of the pass only runs; the hook `beforePass`, with which the board's step wrapped the apply in a value held by the process, ends. The requirement for the context stands in the change `task-board-door`, whose operations read it.

The composers are a group of their own, because a status, the doctor and the queue take them without a pass or a scan. The two members of `owner/` stand in the executor group too, so that the server of an agent session does not load `owner/status.ts`. For the same reason `readDreamOwner` stands in the group `queue` and `assertDreamOwner` in the group `executors`. The group `queue` loads neither `rollup-work.ts` nor an executor, because the topic review and the digest open it.

**The registry of work operations stays.** The topics and the board register their operations while they load. Handing one list to every reader of the queue would touch about every function of `queue.ts` and could change the order in which work is served. The map holds code and nothing of a brain, a store or an identity. The contract page records it, and a test pins the set and order of operations at each surface as they are on the base, extending `dream-queue/surface-registrations.test.ts`.

**Remembered claim releases stay.** `trigger/claim.ts` keeps the tokens of releases that failed, by path, and gives them back at the next claim of the process. A handle for each call would forget them and leave a claim standing for as long as the MCP server lives. It is an exception to S1 on the contract page, until the composition root of the server holds a dream handle for its lifetime. G7 exercises it for two brains.

**Recorded edges.** An importer that does not move keeps its edge with one reason and one disposition of `docs/module-graduation.md`:

| Importers | Reason | Disposition |
| --- | --- | --- |
| Files under `tests`, `scripts/feature-catalog.ts`, `scripts/store-golden.ts` | Development | recorded (D5) |
| Under `src/core/board/`: `board-candidates-operation.ts`, `board-item-spec.ts`, `board-questions-operations.ts`, `dream-operations.ts`, `dream-reads.ts`, `dream-step.ts` | Work of undeclared units inside a pass, and registration at load | 3, the door when its own module is declared |
| Under `src/core/brain/doctor/`: the four dream checks, `inbox-archive-check.ts`, `preference-hygiene.ts`, `repair.ts`, `run.ts`, `store-integrity.ts`, `store-side-pass.ts` | Synchronous checks | 3 |
| `src/core/brain/index.ts`; under `src/core/delivery/`: `digest-brief.ts`, `inject-governor.ts`, `pin.ts` | Forwarded names and pure rules read at load | 3 |
| `src/core/install/init-store.ts` | A synchronous claim inside the creation of a store | 3 |
| `src/cli/store-migration-host.ts` | It hands `claimDreamOwner` to the synchronous finish of a migration, whose operations the declaration of `core/store-migration` makes a value of its caller | 3, the door with that declaration |
| `src/core/maintenance/ensure-current.ts` | One synchronous call on a path with no file to spare | 3 |
| `hooks/active-inject.ts`, the look and its notice code | A synchronous read at the start of a session, in a hook that no module will own | 5, open question 4 |
| `src/mcp/tool-error-codes.ts`, the two error classes | The table compares classes while it loads | 5, open question 4 |

Type imports of all these files, and of the files that import only types, move to the door, because a type loads nothing. The other shipped importers move to the door: `src/cli/brain/verbs/dream.ts`, `reject.ts`, `set-primary.ts`, `settings.ts`, `summary.ts`; the five files of `src/cli/dream/` that import the unit; `src/cli/store.ts`; `src/core/upkeep/maintenance/lane-tasks.ts`; `src/core/brain/review-candidates.ts`; `src/mcp/server.ts`, `src/mcp/dream-executor.ts` and, under `src/mcp/brain/`, `brief-view-tools.ts`, `dream-owner-tool.ts`, `dream-tools.ts`, `settings-tools.ts`. The names `feedback-tools.ts` and `config-template.ts` take are lowered by Decision 3. `session-lifecycle.ts` and `dream-transcript.ts` read the marker from the `core/paths` door. The door test pins the final list, and holds that no edge past the door is of a type alone.

**The two censuses that follow a handle know the door.** `tests/helpers/opener-forms.ts` reads the forms in which a file takes the handle, and `openDream` is one of the openers the census of durable writes and the visibility census follow. So a composer names each member it hands over and never passes a loaded group on as a whole: a write that a pass reaches through its operations keeps its handlers in the census.

## Decision 8. Declaration

Layer `domain`, tier 2, level declared. `allow` and `exceptions` are the lines the measurement prints after the slices. No exception names a shim, a host file or a file of a later module. Three exceptions name files that `core/store-migration` claims, `detached-launcher.ts`, `lane-id-repair.ts` and `worker-log.ts`: that module is not declared yet, stands before this one in the catalogue and is planned for them, so the form of the graduation page applies. Its declaration turns the three into its door, with the member `laneRepair` of the operations of a pass and the required launcher of the day check. The module imports nothing of `node:child_process` itself any more, because D6 passes the probe. It still reaches it through the snapshot files, which start a program and belong to no declared module. So `forbidExternal` is omitted, as step 3 of the graduation page allows, and the contract page names the condition that adds it: the declaration of `core/snapshots`. The exception of `core/brain/sessions` for `dream-session.ts` is deleted before the declaration.

Of the 77 carried entries, those of C2, C3, L1 and R4 end. The D1 entries of outside importers remain as far as Decision 7 records them. The evidence states the count of each unmet condition of graduation.

Four rows of `docs/module-store-remainder.md` name this module: the one of `src/core/store/constants.ts` with two setting keys, and those of `events-mark.ts`, `read-view.ts` and `viewed-read.ts` under `src/core/store/read/`. The last three expire on the day of the declaration. None of them is a file of the dream alone: the rule module and the reading files of the store import them too (M). The two keys are read by the settings writer and the settings fold as well (M). The catalogue rows of `core/pulse`, `core/brain/temporal` and `core/pages` lose `core/dream`, which none of them imports any more. So before the declaration all four rows of the remainder are corrected to the storage owner with its predicate; no file moves. The inventory refuses two rows of one file with the same owner and layer, so the two keys join the present row of `constants.ts` for `core/store-engine` in the layer `domain`. The catalogue row of `core/dream` still says `hypothesis`; the declaration settles it in both forms of the catalogue.

`docs/modules/core/dream.md` lists the state on disk, the two process values of Decision 7 and seven promises: one owner for each set of records and a gate that follows it; an interrupted pass is finished, not repeated; a device waits for the coverage it takes over; a rule is retired or rewritten only behind a snapshot and is reported truthfully; work is applied once; a dry run writes nothing; brains do not affect each other.

## Contract and tier 2 evidence

The model of the owner protocol exists under `verification/dream-owner/`: 13 checks at a bound of ten steps, four row files with their controls and witnesses, and 24 traces. Three invariants are accepted, `convergence` is a candidate and one property is deferred. There is no replay against the code and no seeded fault yet; both belong to the change that declares the module. The invariants and the deferred property below are the sentences `source-packet.md` quotes and stay word for word.

- **Invariants.**
  - I1, convergence: two devices whose folded owner-record sets are equal name the same owner, pending request and request outcomes, whatever the order and duplicates.
  - I2, local gate soundness: a device passes the live gate only if its own fold names it owner and the gate's look did not hand a pending request over; for a role held through its own non-forced claim, only after an earlier look on that device noted that claim; for a role held through a forced claim, through a request recorded while no owner was bound, or through a release that names the pending request, at once; and a pass starts only if the recheck under the pass lock still names the device. An unbound fold passes; unreadable owner records refuse and are never read as unbound.
  - I3, quiescent agreement: once every record is delivered to every device, every device the fold names owner has looked since, and no request is pending, every device names the same owner or none and the same outcome for each request. An ownership period runs, in the fold's order, from the record that gave a device the role to the record that ends it; within one period at most one request is `granted`, the one a release names as the pending request, and every other request of that period is `lost`, whether a later request superseded it, a relinquishment ended the period or a forced take did; a request ordered after the release that ends a period belongs to the next period; a request ordered while no owner is bound is `granted` at once and starts a period. A look that finds the pass lock held writes no release, and its request stays pending until a later look.
  - I4, hand-over continuity: a device that became owner through a release runs no replay window until it holds the coverage the release names, that window's admission and every shard the admission names up to its recorded offset; after a forced take it continues from the newest coverage it holds.
- **Deferred.** "No two devices pass the live gate at the same moment" is `deferred` (rule 11): the protocol allows it by design after a forced take, after a claim race that outlasts one look (the settle look is a look, not a sync), and in a request race where the owner releases to the first request one device has seen while a second is in transit. `invariants.md` keeps the three witness traces. A follow-up change, `dream-owner-exclusive-pass`, changes the protocol model-first (rule 9).

**What this change adds.** Nothing of today's evidence is removed, reworded or bounded lower.

1. **Convergence.** A row that keeps each device's arrival order and sorts it by the store's rule, with repeats applied once. Two devices receive; device 0 only writes, and its two records stand on its shard from the start, because no other device can tell when they were written; a third receiver would add cost and no new kind of pair. Its control ignores the sort. Its witness needs two devices that received the same records in different orders. The row that computes the sort from the arrivals exceeds the time of rule 13, also with one invariant to a file, and the bound is not lowered. So the row takes the records of a set in the written order of the store, the property holds by construction, and both convergence rows stay candidates (`invariants.md`); the order of arrival is checked against the code, by the replay, the generated histories and the faults `fold-order` and `fold-superseded`.
2. **Rows that can show the faults.** Three gaps of today's rows are closed by additions; the present variants, bounds and traces stay.
   - In the quiescence row both requests come from one device, and the fold keeps the latest request of each device. Against the code the outcome of the first is therefore not visible there. The adapter compares for each device its latest request, as the fold documents it. A second variant with the requests on two devices makes both outcomes visible.
   - No trace changes the owner records between a gate pass and the start, or between the two reads of a release. Two schedules are added: a forced claim delivered after the gate passed and before `startPass`, which must refuse; and a forced claim delivered to the owner after the first read of a release, which must append nothing. The second needs a delivery to device 0 inside the hand-over row and a control that skips the second read.
   - The hand-over row delivers coverage and admission in one step. A choice that delivers the coverage alone is added, so that the wait for the admission is reached; the two records may lie in shards of different months.
3. **Replay.** `tests/verification/dream-owner/adapter.ts` follows `mapping.md`: one folder, home, configuration, store and device-local state for each device. Protocol actions are members of the door: `claimDreamOwnerOnCreate`, `takeDreamOwner`, `releaseDreamOwner`, `maintainDreamOwner`, `assertDreamOwner`, `withDreamPassLock`, `readDreamOwner`, `dream`, `replayStatus`. The fold of a device is observed through `readDreamOwner`, and coverage and the wait through `replayStatus`. `mapping.md` names the inner functions `foldDreamOwner`, `readConfiguredReplay`, `foldDreamReplay` and `waitForSync` beside them; its rows are changed to the door calls, which return the same facts. No group exists for the test alone. Environment actions change the files of the devices: a copied shard prefix, a damaged shard, a planted lock of a stopped or of a live process. No model is asked and no agent is started. Each of the 24 traces and each added one is replayed, the three witnesses of the deferred property included, because they are histories the protocol allows.
4. **Seeded faults.** One patch for each, in a disposable copy, with the replayed trace that reports it by name: the fold without the store's order; the gate without the settle look; the start without the second check under the lock; the release without the second read under the lock; the replay without the wait for coverage, without the wait for the admission, and without the wait for the offset; the fold that grants a superseded request of a period; the release that names a window it could not read (F4). A missing patch is refused, and the unpatched copy agrees with the checkout.
5. **Counters.** Each situation is reached by at least ten generated histories with a fixed seed. For I1: one set received in two orders, and a repeated record. For I2: a first and a second look after an own claim, a forced claim, a request without an owner, a named release, an unbound brain, unreadable records, and a fold that changed before the recheck. For I3: a superseded request, a relinquishment and a forced take with a request pending, a request ordered after the release, and a look that finds the lock held. For I4: coverage missing, admission missing, offset short, and a forced take behind the newest coverage.
6. **Time.** The checks and the derivation of the traces took 219 of the 900 seconds rule 13 allows on the base (M). With the added rows and variants the checks take 803 seconds on a machine under heavy load (M); no check takes more than 128.

If the replay shows a behaviour the model forbids, the work stops with the code unchanged, and the pull request names it as a product defect (rule 8).

## Decision 9. Tests

1. `tests/contract/dream-direction.test.ts` lists the edges from the unit to host files, later modules and inner files, as measured. The list shrinks with each slice and is empty at the end.
2. `tests/contract/dream-door.test.ts` pins groups, members, the files of each group, the closure of two files and the recorded edges. It forbids any `require`, and a dynamic import outside `open.ts`, `pass-operations.ts` and the two executors.
3. `tests/cli/dream-routes.test.ts` pins the routes of Decision 6. The hook pins stay in their file.
4. `tests/contract/dream-operations.test.ts` compares every composer with the declared bindings, for the operations of a pass and of a scan, and takes each member away. `tests/contract/dream-place.test.ts` does the latter for the records of the place, the process and the agent. No test compares what an entry hands over for those records with the binding of its owner.
5. The censuses keep their populations and allowed counts: write sites, append shards, migration gates, window contexts, progress, self spawn, vault guards and brain literals. A write reached through a port keeps its handler. Three of them recognise a site by its text, so the text stays: `launcher.spawn(` in `due.ts`, the `o2bCommand(` call in `agent-executor.ts`, and the direct write calls of the dream files that `vault-guard-census.test.ts` lists with a reason. The census of window contexts reads imports only and cannot see a clock or a log reader that arrives as a member of D1. D1 carries two exports of `evidence-read.ts`, `privateEvidenceCounts` and `readEvidenceDays`, which `tests/contract/rules-door.test.ts` pins to their file; that census does not count them.
6. Reports of `brain dream`, `dream run`, the statuses and the tools are recorded on the base, after both corrections, and compared byte for byte.
7. Each guard and promise has one recorded run that fails with the behaviour removed.

## Decision 10. What the declaration of `core/store-migration` replaces

That unit stands before this one in the catalogue and is not declared yet. Nothing of the declaration of `core/dream` depends on it: the graduation page gives an exception the form "claims this file and the import uses its door" for exactly this case. The change that declares `core/store-migration` makes these edits, because only then does its door exist:

1. Its handle gets the group `laneRepair` with `repairLaneEntryIds` of `lane-id-repair.ts` alone. `loadDreamOperations` takes the group, `repairLaneEntryIds` joins the checked members of a pass, and `dream.ts` loses its import. The row of the operations test gives the refusal by name.
2. The caller of the due step awaits the two members of the worker log and hands them to `runDueDreamDay`. Today `due.ts` imports them.
3. The type of the detached launcher comes from that door, and the caller supplies the check of it.
4. The three exceptions of `module.json` go, and `core/store-migration` joins `allow`.
5. `src/cli/store-migration-host.ts` awaits the group `owner`, and its line leaves the recorded edges of the door test and the baseline.

Loads are measured again then: the files of that door arrive at the routes that run a pass.

**Carried out** when the two declarations were joined, with these differences:

- The group `laneRepair` is taken by the caller of a pass and not by `loadDreamOperations`: a dry pass repairs nothing and does not load it. A pass that writes without it is refused by name before its first write.
- `runDueDreamDay` takes the group `workerLog` as its second argument. The hook and the server load it on a due day only.
- The checks of the doctor read the dream through the new group `diagnostics` and the topics through their group `titles`, handed over by the command or the tool. The creation of a store takes `claimDreamOwnerOnCreate` from the group `creation` through its caller.
- Edit 5 is not made. `storeMigrationHost()` hands over one function of `owner/owner.ts`, and the group `owner` would load the gate and the status with it. The edge stays recorded until that function has a group of its own.

## Risks

- **The base moves.** Search and store migration change `dream-scan.ts`, `dream-rollup.ts`, `rollup-ladder.ts`, `freshness-trend.ts`, `lane-tasks.ts` and `dream-pass-steps.ts`. Task 0.2 measures again before any load is decided.
- **A default decides again.** The scope of the correction would hide a lower call that lacks its configuration. The second run of G5, without the scope, shows it.
- **Two day checks at once in the server.** Making the check asynchronous opens a window between two calls. The mark set before the wait and the claim file both close it; a test runs two calls in parallel.
- **A wide change of tests.** 134 test files import inner files. They keep doing so (D5) and change only where a signature gains a required member; one fixture builds the operations for them.

## Open questions

1. **At most one owner.** The ownership specification says that a brain has at most one dream owner at a time, while its forced transfer lets the old owner continue until its next catch-up. Recommendation: read the sentence as one owner for each set of records, keep the exclusive pass deferred with its three traces, and change the protocol, if at all, in `dream-owner-exclusive-pass`.
2. **The lost log line.** A pass on a brain without a store that stops after its writes and before the log never writes that line. Recommendation: leave it documented, because such brains move to the store, where the replay completes the audit.
3. **Brains that F2 mixed.** Recommendation: no automatic repair. The case needs a second configuration file on one machine, and the pass cannot tell a mixed rule from a real one. The release note of the correction says how to recognise it.
4. **Two recorded importers without a module.** Dated 2026-12-22: the look of the session hook and the table of tool errors. Recommendation: the first moves when the start of a session reads its notices asynchronously, the second when modules hand their coded errors to the table. Until then the edges stay recorded.
