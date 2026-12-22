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

These commands derive every list of this design, in both directions. A list here is a reading of their output and decides nothing by itself:

```sh
bun run boundaries:measure -- --module core/dream > "$T/dream.txt"
rg '^(inner|host|later|shim|carried|exception|allow)' "$T/dream.txt"  # out of the unit
rg '^incoming' "$T/dream.txt" | rg -v ' tests/'                       # into the unit
rg '^door' "$T/dream.txt"                                             # names used outside
rg -n 'require\(|await import\(|process\.(env|pid|platform)|homedir\(|Date\.now|new Date\(\)' src/core/dream
rg -n '\bcatch\b' src/core/dream
```

**Preconditions.** Both parts of `search-door`, both parts of `store-migration-door`, and the correction of Decision 2 are merged. `MissingOperationError` arrives with the first part of `search-door`.

## Decision 1. One pull request, after one correction

| Work | Acceptance | A violation that must fail |
| --- | --- | --- |
| Missing safety tests | each row of Decision 2 has a passing test | the guard of the row removed |
| Names, ports, refusals | no `inner`, `host`, `later` or `shim` line of `core/dream` | one member left out at one entry |
| Day check, ledgers, loads | the sets of Decision 6 | an import of `due.ts` added to `trigger/check.ts` |
| Door and declaration | the gate accepts the module; the door closure is two files | a value exported by the door |
| Protocol evidence | the checks, controls and traces of today plus the additions below | each seeded fault |

One pull request carries all of it. The neighbours needed two because their early part had to merge below other open work. Nothing waits for the ports of the dream, so a second pull request would only merge a half-changed module.

The correction is a pull request of its own and merges first, for a safety reason: it changes what a pass writes, while this change must be able to state that no result changes. It also reaches users without waiting for two other modules.

The deltas for rules, search and store migration modify requirements that the neighbouring changes add. They are archived after those changes. If one of the capabilities is still missing in `openspec/specs/` then, its delta is carried there first.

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
| A pinned rule stays; a rule with fresh evidence is not retired; a retirement by a person is not undone | `tests/core/brain.dream.test.ts`, `dream-destructive-gate.test.ts`, `dream-replay/equivalence-retire.test.ts` |
| A removal that arrives during a pass is not undone | `dream-store-reads.test.ts` |
| No effect before the snapshot exists; one snapshot for a replay; a restore is ordered, contained and has its own recovery point | `snapshot-gate.test.ts`, `dream-replay/commit.test.ts`, `snapshot-restore-order.test.ts`, `snapshot-extract-containment.test.ts`, `snapshot-recovery-point.test.ts` |
| A staged bundle that drifted, or that has windows behind it, is refused without a write | `dream-stage.test.ts`, `dream-replay/staged.test.ts` |
| A dry run writes nothing | `dream-progress.test.ts`, `dream-owner/gate.test.ts` |

**Broken today.** The correction repairs these three, each with a test that fails first.

| Id | What happens | Repair |
| --- | --- | --- |
| F1 | On a brain that is not on the store, a retirement whose move fails, for example because the retired page exists, is caught and written to standard error only. The summary and the brain log report the rule as retired, the rule stays active, and every later pass repeats this. By the code the same catch covers a failed write on a store | A retirement counts only after its write. A failure becomes a warning of the summary, and the log names only what happened |
| F2 | `dream run --config <file>`, on a machine whose own configuration names another store, reads signals from the machine's store and writes the resulting rule, admission, plan and coverage into the store of the file. Signals of the machine's store become consumed. Those of the named store never are, although their days count as covered. The exit code is 0 | Every read and write of a pass takes the configuration of the call. The calls without it are in `dream.ts`, `dream-apply.ts`, `dream-refresh.ts`, `dream-stage.ts`, `dream-step.ts` and the scan |
| F3 | On a brain that is not on the store, moving a consumed signal replaces a file of the same name in the `processed` folder. The other text then exists only in the snapshot, until that is pruned. The archive move does check its destination | A destination with other content is kept, the signal stays in place and a warning names it; equal content completes the move |

**Without a test.** G1, G3 and G4 were probed on scratch brains and hold today; of G2 the case of a missing snapshot folder was. Their tests are the first tasks. The rule for all rows: a property test that fails is stated here and repaired before a slice touches its file.

| Id | Property | Test to write |
| --- | --- | --- |
| G1 | A pass on a brain without a store, stopped at any checkpoint or between a rule write and the moves of its signals, ends after a rerun with the same rules and signals | `dream-interrupted-tree.test.ts`, one case for each checkpoint. It also records a known limit: a stop after the writes and before the log loses that log line, and only the open run journal shows it |
| G2 | A pass whose snapshot cannot be made, or fails part way, leaves rules and signals as they were | cases beside "dream reports the archive directory" in `snapshot-gate.test.ts`, which asserts the message and no bytes |
| G3 | Restoring the snapshot of a pass gives back every file the pass changed, and the next pass finds the same signals | `dream-snapshot-restore.test.ts` on a brain without a store. On a store the restore is refused, held by `tests/cli/brain-snapshot-store-only.test.ts` |
| G4 | A bundle applied but not yet archived is refused as drifted when applied again, and nothing changes | a case in `dream-stage.test.ts` |
| G5 | One configuration decides every read and write | `dream-one-configuration.test.ts`: the environment names a decoy store that must stay byte-identical, for each entry. It holds after the correction and becomes the decoy case of the ports |
| G6 | A missing operation is refused by name before the first read or write | one case for each entry and member (Decision 5) |
| G7 | Two brains in one process do not affect each other, a failed claim release included | `tests/contract/dream-two-vaults.test.ts` |

## Decision 3. Names that need no port

A name goes to a file of the kernel or of storage that already holds its subject and that every point loading the name loads today. Its owner keeps it in its own inventory.

| Names | Home |
| --- | --- |
| `isoDate`, `isoSecond`, `compactRunStamp` | `isoDateAt`, `isoSecondAt`, `compactRunStampAt` of the `core/paths` door, with a test of equal results |
| `isTombstoned`, `SUPERSEDED_BY_KEY`, `resolveChainTip`, `isValidDeviceId`, `UNCONFIGURED_AGENT_NAME`, `stateRootDir`, type `OwnerProtection` | the `core/paths` door |
| `resolveAgentName` | `resolveAgentNameWith` of the same door, over the host values of the caller |
| `describe`, the description of a JSON value | the `core/text` door; policy imports it from there |
| `DREAM_OWNER_STATE_DIR`, `DREAM_PASS_LOCK` | `src/core/brain/path-constants.ts`; both modules import them |
| `DREAM_STEP`, `DREAM_STEP_RUNNABLE`, `DREAM_GATE`, `DREAM_GATE_NAMES`, `DREAM_NOT_OWNER_CODE`, `DREAM_REPLAY_BEHIND_CODE` | `src/core/brain/types.ts`. Tool schemas, usage lines and the error table read them while they load |
| `DEFAULT_FACT_ROLLUP_THRESHOLD`, `DEFAULT_ROLLUP_IDENTITY_THRESHOLD` | the same file; `src/core/brain/config-template.ts` reads them while it loads |
| `freshness-trend.ts` of the unit | it only forwards names of search. `src/core/brain/temporal/freshness-trend.ts` takes them where their owner declares them, and the file is removed |

## Decision 4. Ports

There is no common container. A function declares a `Pick` of what it reads. `dream()` stays synchronous, so its operations are loaded before it starts.

| Port | Members | Taken by | Passed by |
| --- | --- | --- | --- |
| D1 `DreamOperations` | the values listed below | `dream()`, `stageDream`, `applyDreamBundle`, the replay loop, for live and dry runs | every caller of a pass, from `loadDreamOperations` |
| D2 `DreamScanOperations`, a `Pick` of D1 | what `dream-scan.ts` reads | `scanBrain`, `scanInboxForArchive`, `runDreamStep` | `brain reject`, `inbox-archive-check.ts`, from the same composer |
| D3 `DreamHost`, extended | today's three members; `openReceiptBatch`; `collectBetweenSteps` | live passes | `src/core/upkeep/maintenance/dream-pass-steps.ts`, for its five entries |
| D4 `DreamPlace` | device id, agent name, view target, configuration path, `PlatformDirsEnv`, environment, home folder, the store root of the trigger, the switch for near-duplicate siblings | owner, queue, replay, trigger | the caller, from the resolvers it uses today |
| D5 `DreamProcess` | `pid`, platform, `processAlive`, clock | pass lock, claims, run records, day record | the caller |
| D6 `DreamAgentHost` | `findProgram`, `runProgram`, the probe that starts a program, `resolveConfiguredSecret`, owner protection | `agent-check.ts`, `agent-executor.ts`, `decision-executor.ts`, `status-view.ts` | the entries that run or report the agent |
| D7 `DreamWarnings` | one writer | the direct writes to standard error | the entry, with its present stream |

**What replaces each import of another module's inside:**

| Module | Names | Replacement |
| --- | --- | --- |
| rules | the values the pass uses, among them `loadPreference`, `moveToRetired`, `writePreferenceTxn`, `storePreferenceEntry`, `routeSignalState`, `computeConfidence`, `matchEvidenceForSlug`, `planRetireSiblings`, `regenerateActiveQuiet` | D1, from the new read group `dreamPass` |
| rules | `parseSignalPage`, `parsePreferenceMeta`, `buildChainLookup`, `legacyMemoryPage`, `storeMemoryPages` | D2, from the new read group `dreamScan` |
| rules, policy, decision model | types | type imports of the door |
| secrets | type `OwnerProtection` | Decision 3 |
| policy | `loadBrainConfig`, `resolveGuardrails` | D1, from the new read group `dreamSettings`; `owner/status.ts` takes the first as a member of its own port |
| notes | `linkCandidateSchemaHint`, `buildLinkCandidateManifest` | D1, from the group of the notes handle that holds them, or their kernel home. They are moving; task 0.2 finds their owner |
| search | `chainVerdict` | D2, from the new read group `correctionReads` |
| store migration | `repairLaneEntryIds` | D1, from the new group `laneRepair` |
| store migration | `beginWorkerLogAttempt`, `workerLogAttemptHeader` | its group `worker`, awaited by the caller of the due step |
| store migration | `requireDetachedLauncher` and its type | a required member of the due step; the type from the door |
| decision model | values of `config`, `questions`, `questions-topics`, `request-floor`, `run`, `state`, `egress-guard`, `use-thresholds`, `topic-operation-vocabulary` | its present groups `config`, `run`, `questions`, `topicQuestions`, `operations`, `thresholds`, `egress`, awaited by the two executors; the status takes them as members |

The opposite direction, imports of the dream's inside by others, is Decision 7.

The new groups are needed because the existing ones are too wide: for the pass they would add 29 files to `brain dream` and 17 to `brain summary` (P). A read group repeats bindings over files a pass loads today.

1. **One composer.** `src/core/dream/pass-operations.ts` holds `loadDreamOperations` and `loadDreamScanOperations`. A test compares each member with the binding its owner declares. The policy handle wraps its members, so there it compares results.
2. **The executors are asynchronous already.** They await their groups before they take a first lease. Questions, limits, thresholds and the records of a request do not change.
3. **A value is not a missing field.** An empty device id or an absent owner keeps its meaning. Only an absent member is refused.
4. **Everything loads before the first write.** An installation that is replaced during a pass must not change its code half way.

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
| `owner/create.ts`, `owner/status.ts` | 1, 2 | no owner, no primary agent |
| `queue/pass.ts`, `queue.ts`, `serve.ts` | 1, 2 | a warning, an answer kept as failed |
| `replay/loop.ts`, `replay/status-view.ts` | 1, 2 | a window reported as waiting |
| `trigger/check.ts`, `due.ts`, `forget.ts`, `line.ts`, `outcome.ts` | 1, 2 | "nothing to do", or a day left open |
| `brain summary`, `brain_brief`, the maintenance lane, the doctor checks, `review-candidates.ts` | 3 | an error line or a missing finding |

The unit has 84 catch blocks (M). Task 4.1 gives each one a line of evidence, with its rule or with the reason why no port call lies inside.

## Decision 6. Loads

The comparison is of file sets on the merged base. A file may arrive only if this section names it for that point. No pin is raised, and a pin with slack is lowered.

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
| `brain digest`, `brain health` | 573, 18; 964, 33 | 4; 3 | L |
| `brain doctor` | 999, 33 | 3 | L, P, N of the scan, and no total above the base |
| `brain status` | 1043, 58 | 33 | L, D |
| `brain maintenance status` | 901, 61 | 64 | L, D |
| `brain pulse` | 476, 3 | none | none |
| Every MCP tool that runs no pass | 1572 to 1594, 70 | 6 | L, D |

`brain reject` and the doctor have little room. Where the composer does not fit, the caller builds D2 from the groups it loads already, and P and N do not arrive. The total decides.

**Dream's own infrequent routes.** These run a pass or manage the role. They are the only ones that may exceed their base, and only by the files named here:

| Route | Base, of it dream (M) | May arrive |
| --- | --- | --- |
| `brain dream`, live, dry and `--step`; `brain_dream` | 845, 64; 1579, 70 | L, D, P, N: at most 14 files (P). Of the 87 that leave, those of the staged forms and of the queue reports stay away |
| `brain dream --stage`, `--list-staged` | 825, traced in a fixture that refuses them; task 0.2 traces a form that succeeds | as above |
| `dream run` | 840, 67 | as above |
| `dream status`, `owner`, `queue`, `agent` | 820, 67 | L, D, N of the decision model; 91 leave |
| `brain summary`; `brain_brief` when it runs its dry pass | 1009, 58; the second is traced in task 0.2 | L, D, P, N; rules and notes are loaded there today, so at most 8 (P) |
| `brain settings set` and `unset` of `dream.auto` | traced in task 0.2 | D |

**The day check.** `trigger/check.ts` loads `due.ts` by `require` today, and `trigger/record.ts` loads the local lock twice in the same way. The lock is loaded at every traced point that loads `record.ts` (M), so those two become static imports. The check is split. `dreamDayLook` stays synchronous and light in `check.ts`; it answers "nothing", or returns the input of the due step. `runDueDreamDay` in `due.ts` does the rest and is a member of the group `day`. The session hook is asynchronous and awaits that group only when the look asks for it. In the MCP server `checkDreamDay` becomes asynchronous. It marks the day as checked before it awaits, so that parallel calls start one step. A refusal as stale leaves the day unmarked, as today. The claim file still prevents a second worker.

**`dream.auto`.** The settings writer calls `forgetDreamOwnerCheck` only for this key. `brain settings` therefore loads the group `forget` only when the key of the write is `dream.auto`. For any other key it passes an operation that raises an error if it is called.

Time is stated for `active-inject`, `brain dream` and `dream run`: the median of 20 runs on base and head.

## Decision 7. The door

`index.ts` exports `openDream` and types. `open.ts` has the method `groups` and one method for each group, by literal relative dynamic imports. Members are identical bindings. Opening loads no file and holds no state.

| Group | Members from | First users |
| --- | --- | --- |
| `pass` | `dream.ts`, `dream-gates.ts`, `loadDreamOperations` | `brain dream`, `dream run`, `brain summary`, `brain_brief`, `brain_dream`, the lane, `review-candidates.ts` |
| `scan` | `dream-scan.ts`, `loadDreamScanOperations` | `brain reject` |
| `step` | `dream-step.ts` | the `--step` forms |
| `staged` | `dream-stage.ts` | the staged forms |
| `owner` | `owner/gate.ts`, `owner/owner.ts`, `owner/status.ts` | `dream owner`, `set-primary`, `brain_dream_owner`, `store-migration-host.ts` |
| `creation` | `owner/create.ts` | `store init`, `init-store.ts` |
| `run` | `trigger/claim.ts`, `trigger/outcome.ts`, `trigger/record.ts` | the entries that hold a run claim |
| `day` | `trigger/check.ts`, `trigger/due.ts` | the MCP server; the session hook on a due day |
| `dayStatus` | `trigger/status.ts` | `dream status` |
| `forget` | `trigger/forget.ts` | the settings verbs and tools |
| `queue` | `queue/queue.ts`, `queue/constants.ts` | `dream queue` |
| `queueStatus` | `queue/status-view.ts` | the status forms |
| `replayStatus` | `replay/status-view.ts` | the status forms |
| `agent` | under `queue/`: `agent-config.ts`, `agent-check.ts`, `agent-presets.ts`, `agent-verified.ts` | `dream agent` |
| `executor` | under `queue/`: `dream-session.ts`, `operations.ts`, `queue.ts`, `run-record.ts`, `serve.ts`, `rollup-work.ts`, `agent-check.ts` | `src/mcp/dream-executor.ts` |

**The registry of work operations stays.** The topics and the board register their operations while they load. Handing one list to every reader of the queue would touch about every function of `queue.ts` and could change the order in which work is served. The map holds code and nothing of a brain, a store or an identity. The contract page records it, and a test pins the set and order of operations at each surface as they are on the base, extending `dream-queue/surface-registrations.test.ts`.

**Remembered claim releases stay.** `trigger/claim.ts` keeps the tokens of releases that failed, by path, and gives them back at the next claim of the process. A handle for each call would forget them and leave a claim standing for as long as the MCP server lives. It is an exception to S1 on the contract page, until the composition root of the server holds a dream handle for its lifetime. G7 exercises it for two brains.

**Recorded edges.** An importer that does not move keeps its edge with one reason and one disposition of `docs/module-graduation.md`:

| Importers | Reason | Disposition |
| --- | --- | --- |
| Files under `tests`, `scripts/feature-catalog.ts`, `scripts/store-golden.ts` | Development | recorded (D5) |
| Under `src/core/board/`: `board-candidates-operation.ts`, `board-item-spec.ts`, `board-questions-operations.ts`, `dream-operations.ts`, `dream-reads.ts`, `dream-step.ts`; under `src/core/topics/`: `decide-auto.ts`, `decide-operations.ts`, `decide-produce.ts`, `planning.ts`, `wording-operation.ts` | Work of undeclared units inside a pass, and registration at load | 3, the door when its own module is declared |
| Under `src/core/brain/doctor/`: the four dream checks, `inbox-archive-check.ts`, `preference-hygiene.ts`, `repair.ts`, `store-integrity.ts` | Synchronous checks | 3 |
| `src/core/brain/index.ts`, `src/core/brain/session-lifecycle.ts`, `src/core/brain/sessions/dream-transcript.ts`; under `src/core/delivery/`: `digest-brief.ts`, `inject-governor.ts`, `pin.ts` | Forwarded names, the session marker and pure rules read at load | 3 |
| `src/core/maintenance/ensure-current.ts`, `src/core/pages/pulse/watch.ts`, `src/core/pulse/handler.ts`, `src/core/upkeep/health-baseline.ts` | One synchronous call on a path with no file to spare | 3 |
| `src/cli/brain/verbs/pulse-owner.ts` | It passes the function `src/core/pulse/handler.ts` imports too; the door would add two files to a foreign route | 5, open question 4 |
| `hooks/active-inject.ts`, the look and its notice code | A synchronous read at the start of a session, in a hook that no module will own | 5, open question 4 |
| `src/mcp/tool-error-codes.ts`, the two error classes | The table compares classes while it loads | 5, open question 4 |

Type imports of all these files, and of the files that import only types, move to the door, because a type loads nothing. The other shipped importers move to the door: `src/cli/brain/verbs/dream.ts`, `reject.ts`, `set-primary.ts`, `settings.ts`, `summary.ts`; the five files of `src/cli/dream/` that import the unit; `src/cli/store.ts`, `src/cli/store-migration-host.ts`; `src/core/upkeep/init-store.ts`, `src/core/upkeep/maintenance/lane-tasks.ts`; `src/core/brain/review-candidates.ts`; `src/mcp/server.ts`, `src/mcp/dream-executor.ts` and, under `src/mcp/brain/`, `brief-view-tools.ts`, `dream-owner-tool.ts`, `dream-tools.ts`, `settings-tools.ts`. The names `feedback-tools.ts` and `config-template.ts` take are lowered by Decision 3. The door test pins the final list from the command of the context.

## Decision 8. Declaration

Layer `domain`, tier 2, level declared. `allow` and `exceptions` are the lines the measurement prints after the slices. No exception names a shim, a host file or a file of a later module. The module imports nothing of `node:child_process` any more, because D6 passes the probe.

Of the 77 carried entries, those of C2, C3, L1 and R4 end. The D1 entries of outside importers remain as far as Decision 7 records them. The evidence states the count of each unmet condition of graduation.

Four rows of `docs/module-store-remainder.md` name this module: the one of `src/core/store/constants.ts` with two setting keys, and those of `events-mark.ts`, `read-view.ts` and `viewed-read.ts` under `src/core/store/read/`. The last three expire on the day of the declaration. None of them is a file of the dream alone: the rule module and the reading files of the store import them too (M). The two keys are read by the settings writer and the settings fold as well (M). So before the declaration all four rows are corrected to the storage owner with its predicate; no file moves.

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

1. **Convergence.** A row that keeps each device's arrival order and sorts it by the store's rule, with repeats applied once. Its control ignores the sort. Its witness needs two devices that received the same records in different orders. `convergence` is then accepted. If its check exceeds the time of rule 13, the row file is split; the bound is not lowered.
2. **Replay.** `tests/verification/dream-owner/adapter.ts` follows `mapping.md`: one folder, home, configuration, store and device-local state for each device. Protocol actions are members of the door: `claimDreamOwnerOnCreate`, `takeDreamOwner`, `releaseDreamOwner`, `maintainDreamOwner`, `assertDreamOwner`, `withDreamPassLock`, `dream`, `replayStatus`. Environment actions change the files of the devices: a copied shard prefix, a damaged shard, a planted lock of a stopped or of a live process. No model is asked and no agent is started. Each of the 24 traces is replayed, the three witnesses of the deferred property included, because they are histories the protocol allows.
3. **Seeded faults.** One patch for each, in a disposable copy, with the replayed trace that reports it by name: the fold without the store's order; the gate without the settle look; the start without the second check under the lock; the release without the second read under the lock; the replay without the wait for coverage and offset. A missing patch is refused, and the unpatched copy agrees with the checkout.
4. **Counters.** Each situation of each accepted property is reached by at least ten generated histories with a fixed seed.
5. **Time.** The checks and the derivation of the traces took 219 of the 900 seconds rule 13 allows (M). The new row counts against the same limit.

If the replay shows a behaviour the model forbids, the work stops with the code unchanged, and the pull request names it as a product defect (rule 8).

## Decision 9. Tests

1. `tests/contract/dream-direction.test.ts` lists the edges from the unit to host files, later modules and inner files, as measured. The list shrinks with each slice and is empty at the end.
2. `tests/contract/dream-door.test.ts` pins groups, members, the files of each group, the closure of two files and the recorded edges. It forbids any `require`, and a dynamic import outside `open.ts`, `pass-operations.ts` and the two executors.
3. `tests/cli/dream-routes.test.ts` pins the routes of Decision 6. The hook pins stay in their file.
4. `tests/contract/dream-operations.test.ts` compares every composer with the declared bindings, for each of the entries that start a pass.
5. The censuses keep their populations and allowed counts: write sites, append shards, migration gates, window contexts, progress, self spawn and brain literals. A write reached through a port keeps its handler.
6. Reports of `brain dream`, `dream run`, the statuses and the tools are recorded on the base, after the correction, and compared byte for byte.
7. Each guard and promise has one recorded run that fails with the behaviour removed.

## Risks

- **The base moves.** Search and store migration change `dream-scan.ts`, `dream-rollup.ts`, `rollup-ladder.ts`, `freshness-trend.ts`, `lane-tasks.ts` and `dream-pass-steps.ts`. Task 0.2 measures again before any load is decided.
- **A default decides again.** G5 fails when one lower call lacks its configuration.
- **Two day checks at once in the server.** Making the check asynchronous opens a window between two calls. The mark set before the wait and the claim file both close it; a test runs two calls in parallel.
- **A wide change of tests.** 134 test files import inner files. They keep doing so (D5) and change only where a signature gains a required member; one fixture builds the operations for them.

## Open questions

1. **At most one owner.** The ownership specification says that a brain has at most one dream owner at a time, while its forced transfer lets the old owner continue until its next catch-up. Recommendation: read the sentence as one owner for each set of records, keep the exclusive pass deferred with its three traces, and change the protocol, if at all, in `dream-owner-exclusive-pass`.
2. **The lost log line.** A pass on a brain without a store that stops after its writes and before the log never writes that line. Recommendation: leave it documented, because such brains move to the store, where the replay completes the audit.
3. **Brains that F2 mixed.** Recommendation: no automatic repair. The case needs a second configuration file on one machine, and the pass cannot tell a mixed rule from a real one. The release note of the correction says how to recognise it.
4. **Three recorded importers without a module.** Dated 2026-12-22: `pulse-owner.ts`, the look of the session hook and the table of tool errors. Recommendation: the first moves when the pulse module is declared, the second when the start of a session reads its notices asynchronously, the third when modules hand their coded errors to the table. Until then the edges stay recorded.
