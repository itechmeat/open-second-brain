# Design

## Context

`src/core/board/` folds the private task board of this machine from its records, captures cards from sessions and notes, completes pledges, obligations and milestones, and takes part in the daily pass. The catalogue gives it layer `domain` and tier 1. The unit is the whole row, so no file moves.

M is a measurement on the branch of the search module, P a projection. Task 0.1 repeats the measurements on the merged base.

| Fact | Figure |
| --- | --- |
| Files, lines | 56, 17921 (M) |
| Edges and names from outside | 435 edges, 124 names; every shipped importer has the class `eligible` (M) |
| Exceptions a declaration needs today | 62, most of them files of storage; 14 edges reach the daily pass, 19 reach topics (M) |
| Inner files of declared modules it imports | 4: `board-settings.ts` and `untrusted-source.ts` of policy, `gates/view-guard.ts` and `scoped-rule-key.ts` of rules (M) |
| Host files it imports | 3: `src/core/config.ts`, `src/core/project-history/git/reader.ts`, `src/core/runtime/host-facts.ts` (M) |
| Shims | 1: `src/core/brain/time.ts`, by `session-paths.ts` (M) |
| Carried baseline entries | 12: 3 of C2 (7 uses), 8 of D1, 1 of R4 (M) |
| Cycles | no cycle of files; the unit is in the one large cycle of units; no line of the cut list names it (M) |
| `require`, dynamic imports, started programs | none (M) |
| Values at module level that change | 2: `unreachedItems` and `applyReads` of `board-candidates-operation.ts`; 1 registration at load, `dream-operations.ts` (M) |
| Exceptions of other declarations that name a board file | 2, both of `core/brain/sessions`: `machine-settings.ts`, `regular-file.ts` (M) |
| Load points that hold a board file | 58 of 632 (M) |

```bash
bun run boundaries:measure -- --module core/board > "$T/board.txt"
rg '^(inner|host|later|shim|carried|exception|allow|door)' "$T/board.txt"
rg '^incoming' "$T/board.txt" | rg -v ' tests/'
rg -n 'configuredBoardStore|lookAtConfigured|resolve(DeviceId|AgentName|ConfiguredStoreRoot)|discoverConfig|process\.env|homedir' src/core/board
rg -n '\bcatch\b' src/core/board
git grep -n '"core/board/' -- 'src/**/module.json'
```

**Preconditions.** The correction `dream-one-brain` and the correction of topics and freeze are on the base of the slices of section 3: they change what a tool writes and what a stop refuses, and this change must be able to state that no result changes. The change `dream-door` before section 4. `MissingOperationError` is on the base.

**What changed since this design was first written, and why.**

| Earlier statement | Now |
| --- | --- |
| Nine earlier changes merge first, topics among them | The base holds the kernel and storage work and the door of topics. The board is declared second, so its edges to topics go through that door (Decision 8) |
| The door exports about 68 values, with a ceiling of 75 added files and a fallback loader | The light door of rules, link graph and search is the accepted form. No route needs an allowance (Decision 6) |
| The builder returns values for the host under the name `BoardHost` | That name exists: `BoardHost` in the `core/paths` door, filled by `BOARD_HOST` in `src/core/install/board-host.ts`. It is extended instead of doubled |
| No board file names a configuration path | Functions of storage and of the view target take one. The board hands on the path it received and resolves nothing itself (Decision 4) |
| The work operations are built for each pass | The dream keeps its registry, so what a pass knows arrives in the context of the operation (Decision 5) |
| Characterization tests are to be written | They exist: `tests/contract/board-characterization.test.ts`, `tests/mcp/shared/board-open-connection.test.ts`, `tests/cli/board-door.test.ts`, `tests/mcp/board-door.test.ts` |

## Decision 1. One pull request

| Work | Acceptance | A violation that must fail |
| --- | --- | --- |
| Missing tests | each row of the second table of Decision 2 has a passing test | the guard of the row removed |
| Names and inputs | no `inner`, `host`, `later` or `shim` line of `core/board` | one member left out at one entry |
| Pass and state | no value of the dream is imported | `readDreamWork` imported by `dream-reads.ts` |
| Loads | the table of Decision 6 | a static import of `actions.ts` in `src/mcp/brain/board-tools.ts` |
| Door and declaration | the gate accepts the module; the door closure is three files | a value of `actions.ts` exported by the door |

The ports alone would leave a half-changed module, and the tests and names are too small for a pull request of their own. The slices stay separate commits until review ends, so that a reader can take them one by one.

| Step of `docs/module-graduation.md` | Decided in |
| --- | --- |
| 1 measure, 2 level | Context, Decision 8 |
| 3 dependencies | Decisions 3, 5 and 8 |
| 4 context, host inputs, state | Decisions 4 and 5 |
| 5 door and own imports | Decisions 3 and 7 |
| 6 declaration | Decision 8 |
| 7 handlers and importers | Decision 7 |
| 8 contract page and tests | Decisions 2 and 8 |
| 9 tier 2 evidence | not due: tier 1 |
| 10 records and loads | Decisions 6 and 8 |

## Decision 2. Promises

**Held today.** Thirty guards were removed one at a time in a copy, and the tests that failed are named (M). Rows without a removed guard name the tests that assert the property: device files, retries, the owner of the pass, the export and the stale server. Paths are under `tests/core/board/` unless they begin with `tests/`.

| Property | Held by |
| --- | --- |
| Below local reach the tool answers one fixed line and reads nothing | `tests/mcp/board-tools.test.ts`, `tests/mcp/board-door.test.ts`, `tests/contract/board-characterization.test.ts` |
| Below local reach an action, a write, a capture, an intake, the projection, the expiry, the triggers, the capture health, the quiet questions and the queue's rereads answer their refusal or nothing | `actions.test.ts`, `write.test.ts`, `capture-order.test.ts`, `intake-order.test.ts`, `visibility.test.ts`, `triggers.test.ts`, `capture-health.test.ts`, `dream-step.test.ts`, `dream-offer-recovery.test.ts`, `dream-questions.test.ts` |
| A machine without the private partition has no board; every call answers `needs-private` | `write.test.ts`, `tests/cli/brain-board.test.ts`, `tests/mcp/board-tools.test.ts` |
| A lost partition takes the page and the transcript index with it | `tests/contract/board-characterization.test.ts`, case 4, alone |
| Every record is private and of this device; another device's shard changes nothing | `write.test.ts`, with its censuses, `read-local.test.ts`, `visibility.test.ts` |
| Work items of the board are private; an agent that may take no private item is offered none | `dream-operations.test.ts`, `dream-private-not-allowed.test.ts` |
| A withheld note answers the same whether it exists or not; a hidden item answers `unknown-target` | `intake-order.test.ts`, `owner-scope.test.ts` |
| A private page or a page of another scope is not shown to a caller who may not read it | `visibility.test.ts` |
| A rendered page is no source of a card; a quote rests on a turn of its role | `intake.test.ts`, `intake-sources.test.ts`, `intake-order.test.ts` |
| Card text stands in a fence, in the text form and in the session block; the page escapes it | `render-text.test.ts`, `tests/hooks/active-inject-board.test.ts`, `render-html-hostile.test.ts` |
| An exported file carries no credential and does not enter a vault while a migration holds its gate | `tests/cli/brain-board.test.ts` |
| A transition is judged before it is written; nothing is judged on a fold that may lack a record | `write.test.ts`, `store-incomplete.test.ts` |
| A completion on a store that is not the configured one refuses pledges and obligations | `route-completion.test.ts` |
| Device files are 0600 in a 0700 folder | `state-modes.test.ts` |
| A retry makes no second card and no second completion | `retries.test.ts`, `capture-retries.test.ts`, `route-completion.test.ts` |
| A machine that is not the owner of the pass gives no work and raises no trigger | `dream-step-pass.test.ts` |
| A server whose files changed refuses every call | `tests/mcp/board-tools.test.ts` |

**Without a test.** These are the first tasks. A test that fails on the present code is a finding: it is stated here and repaired before a slice touches its file.

| Id | Property | Test to write |
| --- | --- | --- |
| G1 | Below local reach `boardHeldHere`, `completeItem`, `checkTask`, `withBoardPass`, `readBoardDreamLogs`, `boardItemSpec`, `boardSessionStore` and `boardSessionBlock` answer their refusal or nothing and read nothing. Removing each guard failed no test (M); the tool above them refuses first. `boardHeldHere` has no guard: it looks at the configured store. It gains one and answers that the board is not held | `below-reach.test.ts`, one case for each function |
| G2 | The reads made for one store are not applied to an item of another | a case in `dream-operations.test.ts` with reads of a second store |
| G3 | A pledge or an obligation that a repair holds in quarantine is not on the board; a lane whose state cannot be read hides nothing silently | `projection-quarantine.test.ts`. The second half records what happens today, an empty quarantine list |
| G4 | One configuration decides every read and write | `tests/contract/board-one-configuration.test.ts`: the environment names a decoy brain that must stay byte-identical and must not appear in an answer, for each action of the tool, the capture tool, the session block, the briefs, the doctor and the reads of the pass. `tests/core/board/in-process-configuration.test.ts` calls the board with no scope around it, where only the path handed on decides (Decision 4) |
| G5 | On a brain served from the store a freeze refuses every board write and every part of the pass at the door of the store, and nothing is written: a capture answers it for each item, a part of the pass as its warning; a gate left by a finished migration refuses nothing | `write-stops.test.ts` |
| G6 | On a brain that still keeps its pages a freeze and a held migration gate refuse every board write, the completion of a pledge and the board's part of the pass | the same file. The correction of topics and freeze decided this and tests the writer; the cases here go through the action |
| G7 | A missing operation is refused by name before the first read or write | one case for each entry and member (Decision 4), extending `host-inputs-required.test.ts` |
| G8 | Two brains in one process do not affect each other, the memory of unreachable items included | `tests/contract/board-two-vaults.test.ts`; the memory in `tests/core/board/dream-candidates-pointer.test.ts` |

**The fault this change removes at its root.** With configuration A handed to the tool server and configuration B in its environment, on a machine served from the store (M):

| Call | Before the correction |
| --- | --- |
| `show` | lists the pledges of B on the board of A |
| `close` of a pledge | completes it in B and writes its grounds on the private board of B; A is unchanged |
| `close` of a card of A | answers `unknown-target` |
| `capture` | writes to A, as it should |

On a brain that keeps its pages the page of A changes while the event and the grounds go to B. `writeAnswer` in `actions.ts` hands `completeItem` no configuration, and `completeItem`, `isConfiguredStore`, `readTopics` and the lane readers resolve the default one. With the correction every write goes to A (M).

## Decision 3. Names that need no port

| Names | Home |
| --- | --- |
| `fenceUntrustedContent`, `scopedRuleKey` | the `core/text` door, which declares both; the files of policy and rules forward them. Four and two files of the board change one import |
| `isoSecond` of the shim | `isoSecondAt` of the `core/paths` door |
| `BOARD_SETTINGS`, `BOARD_INBOX_EXPIRY_DAYS_DEFAULT`, type `BoardSetting` | `src/core/paths/policy-vocabulary.ts`, exported by the door. The settings registry of policy, the settings tool and the board import them there; `board-settings.ts` of policy is deleted |
| `inVault` | `src/core/fs/path-inside.ts`, exported by the `core/fs` door; `view-guard.ts` imports and forwards it, because the group `gates` of the rules door promises the name, and the declaration of `core/rules` gains `core/fs`. It turns separators itself, because `path-safety.ts` imports the files module. The contract page of files says which of its functions resolve the path they get |
| `realPathOf`, `realPathKeyLookup`, `realPathResolver` | the same file; `host-facts.ts` imports `realPathOf` for its own use and forwards the three names it exports today |
| the names `regular-file.ts` and `state-destination.ts` forward | the doors of `core/fs` and `core/paths`. Both files are deleted |
| `readSessionDetectHead`, `tryReadSessionDetectHead` | `src/core/paths/session-adapter.ts`, beside the two bounds they read. The exception of `core/brain/sessions` for `regular-file.ts` is deleted |
| `claudeSessionRootsSetting`, `claudeSessionRootsSettingOf` and their key | `src/core/paths/session-adapter.ts`, exported by the door. The scanners of the sessions module, the pulse board and the board read them there. A declared module may keep no edge to an inner file of another (rule D1), so `discover.ts` cannot keep one to `machine-settings.ts` once the board is declared, and the door of the board would raise the load of `session-capture` |
| `BOARD_ACTIONS`, `BOARD_SLICES`, `BOARD_READY_HEADING`, `BOARD_READY_ORIGIN`, `BOARD_FENCE_ORIGIN`, `SESSION_BLOCK_MAX_CHARS` | `constants.ts` of the board, so that tables and hooks read them without the actions, the slices and the renderers |

After this `constants.ts` imports nothing, and no `inner` or `shim` line is left. No new file appears at any load point. The allowed list gains `core/text` and loses `core/rules` and `core/brain/policy`; the measurement decides.

## Decision 4. Inputs from the caller

**The store.** `BoardStoreSource`, a type of the board, is made for one configuration and reads nothing until it is called:

| Member | Answer |
| --- | --- |
| `look()` | the handle of a read-only look, none, or the error of a store that cannot be inspected or of a device id that cannot be resolved |
| `openWriter(vault)` | the validated handle for a write, or none |
| `root(vault)` | the store root, for the removal of a lost page when no store can be opened |
| `configPath` | the path, or `undefined` for the machine's own configuration; the key is always present. The board only hands it to functions of other modules that take one |

The three functions stay apart because each has an answer the others cannot give. A handle looked up before the call would inspect the store below local reach, where the board answers before anything is resolved. The check that a store holds the board stays in the board.

`src/core/maintenance/board-store.ts`, new, builds the source with the code `read.ts`, `write.ts` and `actions.ts` have today. It imports no board file. `configuredBoardStore` and `lookAtConfiguredBoardStore` keep their names and take the source. The type and its checks stand in `read.ts`, because a file of their own would arrive at the hooks and at the pulse board.

A function that a pass or a writer calls with the handle it already holds takes the handle in place of the source. Where the function hands the path on, the handle comes with the key `configPath`, checked as the one of the source is; a render of the pages, which takes no path, names `undefined`. The today and morning briefs take the source as the request for their board section, and none for a brief without one. The notice of the digest takes the source or the board the session hook has read; at local reach it refuses the absence of both by name.

No reader of the board resolves a store of its own: the pass and its session logs take the source from the entry of the pass, `session-lifecycle.ts` builds it from the configuration of its options, and the session hook from the configuration it runs with.

**The order of an action stays the board's:** refuse a missing member; below local reach answer the fixed refusal and call nothing; remove a lost page over `root`; look, and throw the error of the look; answer `needs-private`; act.

**The host.** `BoardHost` gains the members below; `BOARD_HOST` fills them. A function names only the members it reads.

| Member | Replaces |
| --- | --- |
| `environment()`, the environment of the calling session, and `homeFolder()` | `process.env` and `homedir()` in `show.ts`, `dream-reads.ts` |
| `machineConfig(configPath)` | `discoverConfig` in `show.ts`, `machine-settings.ts` |
| `agentName(configPath)` | `resolveAgentName` in `write.ts`, `route-completion.ts` |
| `repositoryLayout(directory, options)` | the git reader in `project-resolver.ts` |
| `sessionRoots(context)`, of `SessionHost` | `resolveSessionRootsFor` and `SESSION_RUNTIME_IDS` in `session-logs.ts` |

`claudeSessionRootsSettingOfProcess` becomes `claudeSessionRootsSettingOf(read)`, a pure function over what the caller read, in the paths door (Decision 3); `discover.ts` of the sessions module, host code, reads the configuration itself. A writer names the agent or passes the host that does; the type and the first statement of `writeBoardRecords` ask for one of the two. The session hook passes the git reader alone, the one member the resolver reads, because `BOARD_HOST` would load the session adapters there. Each site keeps its own rule for the home folder. `process.platform` is no process state and stays. `environment()` asks for the environment of the caller at each call and keeps no copy, so a connection of the shared server sees its own.

The types of these members are structural types beside `BoardHost`: the board imports no type of a host file either, because rule M2 reads every kind of edge. The time limit of the git reader is the default of the host, not of the board.

**Who builds them.** Commands, tools, hooks and `session-lifecycle.ts` build the source at the call. Domain callers receive it and import nothing of the host: the today, weekly and morning briefs and the digest from their commands and tools, `lane-tasks.ts` from its two entries, the doctor as an optional `board` of its options from the entries of `brain doctor`, `brain health` and the health tool. The other callers of the doctor pass none; without it the capture health is skipped, which changes no answer they read, because the check writes only uncertain entries.

**The configuration.** The scope of the correction is the safety net of a command and a tool, and no file of the board uses it. Seven functions of other modules took a vault and no configuration: `listPledges`, `listObligations`, `fulfillPledge`, `completeObligation`, `readTriggers`, `createTriggers` and `readLineageLedger`. A board called in process, with no scope around it, therefore wrote a completion and a trigger into the brain the environment names. Each now takes an optional `configPath`, the board and the brief of today hand it on, and a caller that passes none keeps what it had. The function opens the scope for its own body, as the entries of a pass do, because the lane readers and writers below it resolve the configuration in many places, and a path threaded through each could miss one. G4 calls the board in process for this reason; the run through a server cannot show the fault.

Five places of the board take a path today and do not hand it on: `configuredBoardHolds` of `project-resolver.ts`, `lanePagesInStore` in `projection-sources.ts`, `localProjectedSources` in `projection.ts`, the topic and store writes of `route-completion.ts`, and `purgeLostBoardHtml`, which storage declares and which gains the path as an optional argument for its clearing of the transcript index. Each of them hands it on after slice 3.3.

**A missing operation.** An entry checks its members in its first statement, before any `try`, early answer, read or write, and raises `MissingOperationError` with the name of the member through the helpers of the `core/paths` door. A member that is a function is checked to be one; `configPath` is checked by the presence of its key, because `undefined` is a value it may hold. `requireBoardHost` and its two neighbours check the members the calling function names. The three present host errors become subclasses with their names and messages. An entry is a function that code outside the module calls or that a group holds; the functions behind an entry rely on its check and on its reach guard. The board has 69 catches (M); those around a call that takes an input:

| Place | Answer a missing operation could get | Rule |
| --- | --- | --- |
| `withBoardPass`, both paths | the summary of a pass without a board part | `boardDreamPassStep` checks its inputs when it is made, before the pass starts |
| `guard` of `runBoardDreamStep` | the warning `board-step-failed` | rethrows the refusal first |
| `readBoardDreamLogs` | no reads | the check stands before the `try`, as the check of the host does |
| `sessionBoardSource`, `boardSessionBlock` | no block at session start | as above; the hook writes the name to standard error and goes on with the injection |
| `localProjectedSources` | pledges or obligations reported as partial | rethrows |
| `laneQuarantine` | nothing in quarantine, so a held item is shown | rethrows |
| `purgeLostHtml` | a lost page left in place | the entry checks before it |
| `CaptureRun.guarded` | `item-failed` | rethrows |
| `writeGrounds` | a completion without its grounds | the entry checks before the completion, and a refusal raised deeper is rethrown |
| `runBoardStep` of the checkpoint | `failed` in the answer of the checkpoint | rethrows |
| `agentName` of `write.ts` | the author `agent` | the entry checks before it |
| `buildBoard` and `recordNoticeDelivered` of the session hook, and its call of `sessionBoardSource`, which has no `try` around it | no block without a word, or no injection at all | each of the three catches the refusal, writes its message to standard error and goes on |
| `detectedSessionAdapter`, `checkCaptureQuote` | an early answer before the check | the check comes first, and the session host is a required parameter. Turns with no file, the relayed quotes of a pass and the owner's words on the pulse board, are checked by `checkTurnsQuote`, which detects no adapter and takes no host |

Every other catch stands behind an entry that has checked. The catches of the queue around an operation of the board belong to the dream, which rethrows the refusal there.

## Decision 5. The daily pass and state

`core/dream` is imported by type through its door. The values arrive so:

| Values | From |
| --- | --- |
| `dreamQueueForPass`, `produceWork`, `dreamWorkItemBody`, `readDreamWork`, `recheckAccepted`, `dreamWorkInputHash`, `readDreamOwner`, `withDreamPassLock`, for the step of a pass | `BoardDreamInputs`, a parameter of `boardDreamPassStep`. The entries that build the host of a pass have awaited the groups `queue` and `owner` |
| `readDreamWork`, for `readBoardDreamLogs` | its options, from the same group |
| `dreamWorkInputHash`, inside `currentInput` and `serve` of a work operation | the context of the operation, which `dreamWorkContext` of the queue builds: `work: { dreamWorkInputHash }` |
| the reads of a running apply | the context, as `boardReads`, set only while `applyAccepted` runs. `applyReads`, `withBoardApplyReads` and `beforePass` of the pass step end. The type of the reads is declared beside the context, since the types of the pass import the queue |
| `registerDreamWorkOperation` | no import of the board: the file that registers leaves it (Decision 7) |

`unreachedItems` holds ids of work items in one set for the process, so a thousand items of one store can evict those of another. It becomes a map by store id with the present bound and order for each store. It is an exception to S1 until the composition root holds a board handle. A handle passed through the queue was planned before; the registry has no place for one, and a store id as key gives the same separation.

## Decision 6. Loads

No pin is raised, and a pin with slack is lowered. D: `index.ts` and `open.ts` of the module. S: `src/core/maintenance/board-store.ts`. W: `src/core/maintenance/board-dream-work.ts`, which arrives where `dream-operations.ts` of the board leaves. Traced in fresh processes on a brain with a card; the base holds the modules of the dream and of search and the corrections of topics and of the freeze:

| Point | Base (M) | After (M) | Arrives |
| --- | --- | --- | --- |
| hook `active-inject` | 861 | 858 | D, S |
| hooks `pulse-reply`, `pulse-session-end` | 530; 522 | 525; 517 | none |
| hook `session-capture` | 490 | 489 | S |
| hooks `stop-log-guardrail`, `view-render` | 511; 487 | 509; 485 | none |
| hooks `subagent-inject`, `hygiene-digest` | 471; 160 | 470; 159 | none |
| `brain board`, every subcommand | 484 | 480 | D, S |
| `brain dream`; `dream status`, `dream queue` | 825; 726, 718 | 821; 718, 710 | D, S, W |
| `brain maintenance status` | 778 | 770 | D, S, W |
| `brain digest`; `brain morning-brief` | 546; 512 | 540; 488 | S, W; S |
| `brain today`, `brain weekly` | 449, 383 | 448, 382 | S |
| `brain doctor`, `brain health` | 993, 951 | 989, 947 | S, W |
| `brain summary`, `brain status` | 997, 1033 | 992, 1028 | W |
| `topic list`, `brain note` | 396, 383 | 392, 361 | W |
| `brain pulse list` | 468 | 464 | none |
| `brain settings list`, `status`, `view render` | 357, 575, 433 | 355, 574, 431 | none |
| `store partition leave` of a lost partition | 522 | 521 | none |
| the tool of the board | 1456 | 1451 | D, S, W |
| every other MCP tool | 1456 to 1520 | 1439 to 1503 | D, S, W |
| start of the launcher | 122 | 122 | none |

`store partition leave` keeps its edge to `departure.ts`: a leave that succeeds would load two files more through the door than on the base (M), because the door brings its constants as well.

With the topics and the pulse board declared as well, every point of the table is lower again or equal (M): the command of the board 471, `active-inject` 821, the tool of the board 1422; `evidence.md` holds the comparison with the tree before the doors.

The door is admitted by rule D6. `open.ts`, `board-store.ts` and `board-dream-work.ts` are not, so `accepted-loads.json` names them for each point. One further file stands there: the reader of a repository at `src/mcp/dream-executor.ts`, whose host record names it; only the server loads that file, and it held the reader before. The `route` figures of the files a group loads are the closures below, each loaded at the call and none at a start:

| File behind the door | Closure |
| --- | --- |
| `actions.ts` | 288 |
| `capture.ts` | 265 |
| `dream-reads.ts` | 284 |
| `export.ts` | 25 |
| `index.ts` | 3 |
| `machine-settings.ts` | 1 |
| `intake.ts`; `provenance.ts` | 201; 128 |
| `project-resolver.ts` | 180 |
| `quiet-notice-day.ts` | 124 |
| `session-block.ts` | 180 |

## Decision 7. The door

`index.ts` exports `openBoard`, the constants of `constants.ts` that code outside reads while it loads, and types. The constants are the names Decision 3 collects and `CLOSE_REASONS`, `COLUMN_DOING`, `COLUMN_TODO`, `COLUMN_WAITING`, `ORIGIN_KINDS`, `WAITING_ON`, `REFUSAL_LOCAL_ONLY`, `REFUSAL_NEEDS_PRIVATE` and `BOARD_NEEDS_PRIVATE`. `open.ts` has `groups` and one method for each group by literal relative dynamic imports. Members are identical bindings. Opening loads no file and holds no state. The closure is three files.

| Group | Members from | First users |
| --- | --- | --- |
| `actions` | `actions.ts`: `runBoardAction`, `boardHeldHere`, `boardNotHeldAnswer` | `brain board`, `brain_board` |
| `capture` | `capture.ts`: `captureItems`, `CAPTURE_MANUAL` | the capture tool, `brain board` |
| `project` | `project-resolver.ts`: `resolveBoardProject` | `brain board`, `brain_board`, the session hook |
| `export` | `export.ts`: `exportSlice` | `brain board export` |
| `dreamLogs` | `dream-reads.ts`: `readBoardDreamLogs` | `brain dream`, `dream run`, `brain_dream`, the lane |
| `session` | `session-block.ts`: `boardSessionBlock`, `boardSessionStore`, `sessionBoardSource`; `quiet-notice-day.ts`: `recordQuietNoticeDay` | the session hook |
| `settings` | `machine-settings.ts`: `boardMachineSettings` | `brain pulse open` |
| `quotes` | `intake.ts`: `checkTurnsQuote`; `provenance.ts`: `locateQuote`, `readSessionTurns` | the pulse board's check of the owner's quoted words, handed over by `src/core/maintenance/pulse-operations.ts` |
| `names` | `board-names.ts`: the names of the board's files in a view folder, and whose file a name there is | the record a pass of the human view receives; the doctor |
| `view` | `projection.ts`: `buildBoard`; the columns of `constants.ts`; two marks of `projection-rows.ts` | the record a pass of the human view receives |

A group exists only for a caller that moves now. The briefs and the pages get theirs when their own modules are declared, as stated additions; the human view is declared on the same base and has its two groups here. An asynchronous handler awaits its groups before its first read and passes members down; the session hook awaits `session` and `project` inside the guard that surrounds the block today. One synchronous function becomes asynchronous, `buildBoard` of the session hook, whose caller is asynchronous already. `brain pulse open` loads the door at the point of use, so that `brain pulse show` does not load it. `recordNoticeDelivered` stays synchronous and receives the member that keeps the day.

**Recorded edges.** An importer that does not move keeps its edge with one disposition of `docs/module-graduation.md`. Type imports move to the door in every case.

| Importers | Reason | Disposition |
| --- | --- | --- |
| Tests | Development | recorded (D5) |
| `morning-brief.ts`, `today-dashboard.ts`, `weekly-brief.ts`; `digest.ts`, `digest-brief.ts` | Synchronous texts of undeclared modules | 3, the door when its own module is declared |
| `board-check.ts` of the doctor | A synchronous check of the capture health | 3 |
| `dream-pass-steps.ts` | The step of a synchronous pass | 3 |
| `src/core/maintenance/board-dream-work.ts` | The registration at load, for every surface that reads the queue | 3 |
| `html-state.ts`, `opener.ts`, `render-html.ts` of `src/core/pages/` | Synchronous readers of an undeclared module | 3 |
| `store-partition.ts` of the commands | The door would pass the base of its load | 3 |
| `session-lifecycle.ts` | Synchronous, and two files more would pass the base of `session-capture` | 3 |

**The registration.** `dream-operations.ts` built the three work operations and registered them by its value edge to the registry of the dream. A file of a declared module may have no such edge, not even a recorded one, so the file moves out of the board to `src/core/maintenance/board-dream-work.ts`, in the host layer, where the board and the registry meet. `core/upkeep` is a declared module as well and may hold no such edge either. It keeps its text, its effect at load and its place in each importer, so the set and the order of the operations stay at every surface that reads the queue (M). The morning brief, the brief of the digest and the instructions of the server, which read no queue, register nothing any more: they held the registration only because the step of the pass imported it. Its recorded edge to the registry follows it by the rule for a moved file; its edges to the board are recorded with the others. An explicit call, as the topics have it, was not taken: the digest, the doctor and the notes read the queue in synchronous code. A list the dream takes from its caller stays open question 1. `tests/contract/board-door.test.ts` pins the list of recorded edges, and the test of the registry pins the set and order of the operations at each surface.

## Decision 8. Declaration

Layer `domain`, tier 1, level declared. `allow` and `exceptions` are the lines the measurement prints after the slices. No exception names a shim, a host file or a file of a later module. Unmet conditions of graduation: 2 (exceptions), 3 (recorded edges) and 5 (the exceptions to Review rules). The exception of the sessions module for `regular-file.ts` ends with the file, and the one for `machine-settings.ts` with the setting that moves to the paths door.

**Topics.** Topics has its door on this base, and between two declared modules no inner edge may be recorded, so none of the ten files that imported topics keeps one. The names of the stream and of the completed milestone stand in `constants.ts` with the types of the topics door, so a changed value there does not compile and no reader of the board loads that door for a name. Functions arrive as values:

| Function | Carrier | Who loads it |
| --- | --- | --- |
| `foldTopics` | `BoardStoreSource`, or beside an open store | `boardStoreSource` of `src/core/maintenance/board-store.ts`, asynchronous now, through the group `fold`; `boardStoreWith` for a caller that holds the fold; the loader of the board page step; the view |
| `readTopicsOf`, `readViewWriter` | `BoardDreamInputs.topics` | `boardDreamInputs`, through the groups `fold`, `reads` and `viewWriter` |
| `foldTopics`, `readTopicsOf` for the queue | `boardTopics` of the queue and of the context of a work operation, beside `boardHost` | the host record of a pass, the closed questions, the planning of topics, the command of the queue, the server of a dream session, and the board where it makes a queue itself |
| `readTopics`, `readTopicsOf`, `topicBodyRejection`, `topicsUnreadable`, `writeTopicEvents` | `BoardActionContext.topics` and the options of `completeItem` | the command and the tool, through the groups `reads` and `writes` |

An entry refuses a missing one by name before its first read, and so does a work operation whose queue was made without them. The dream does not know the types of the topics, which lie above it: the member of its queue is opaque, and the operation checks it by name. The capture of a session needs only the look at the store, which `boardStoreLook` gives without the topics. The instructions of the server are built synchronously, so the server hands them the source. One fold of the records of a read serves the cards and the topics; a record of another kind changes nothing in it, so the filter by kind that two callers applied first is gone.

**The pulse board.** It is declared in the same pull request, so its edge from `rename.ts` cannot be recorded. It takes the three functions of the group `quotes` as a value; what counts as the owner's words is decided by the same code.

**The remainder of storage.** Three rows of `docs/module-store-remainder.md` name the board: its setting names, `partition-leave.ts`, and the page paths in `store-paths.ts`. They stay; a leave of the partition must work without loading the board.

`docs/modules/core/board.md` holds State, seven promises and Exceptions. The specification has more requirements than promises; each promise names those it stands for:

1. The board is a function of its records.
2. It answers only at local reach on a machine that holds it; a lost partition takes the device files with it.
3. Every record is private and of this device; an item whose page the caller may not read is answered as a missing one.
4. A transition is checked before anything is written; showing the board writes no card; a freeze and a held gate keep their effect.
5. A captured card rests on a verified source, and card text reaches an agent only as fenced data.
6. The caller passes the store, the host and the pass; one configuration decides; a missing operation is refused by name.
7. Vaults do not affect each other.

The exceptions:

- C1 caller reach: until no board file reads `store/caller-reach.ts` and the caller passes the reach. The store reads the same scope, and two sources could disagree.
- C1 the configuration of `laneVaultRoot` without a vault, of `deviceStateDirFor` and of the session ledger: until each takes one.
- S1 the unreachable work items, by store: until the composition root holds a board handle.

## Decision 9. Tests

1. Behaviour: the four characterization files, both route files and every test under `tests/core/board/` stay as they are, except for the way a test passes the store and the host.
2. `tests/contract/board-door.test.ts`: groups, members, files, identical bindings, the door closure, recorded edges. `tests/helpers/board-groups.ts` holds the lists, and `tests/helpers/opener-forms.ts` learns the opener, so that both censuses keep their populations. `tests/core/brain/dream-queue/surface-registrations.test.ts` loads each surface that reads the queue in a process of its own.
3. `tests/contract/board-seams.test.ts`: no board file resolves a configuration, reads process state or imports a value of the dream; no `let`, `Set`, `Map` or `WeakMap` at module level except the one of Decision 5.
4. `tests/contract/board-promises.test.ts`: one block for each promise, through the door.
5. `tests/core/board/store-source-order.test.ts`: a source that records its calls holds the order of Decision 4.
6. `tests/contract/board-loads.test.ts` and `tests/cli/board-routes.test.ts`: the table of Decision 6 as sets.
7. The rows of the reach census keep their files and functions.

## Risks

- **A guard is lost while a parameter is added.** Eight of the thirty guards have no test today. G1 comes before any other slice of the same file.
- **The decoy test passes because of the scope.** Its second run has none.
- **The order of the queue changes.** The registration keeps its effect at load and its place in each importer, and a test runs each surface.
- **Two branches change the same lists.** `src/core/paths/index.ts`, the kernel door inventory and two sections of contract pages are shared with the dream change. The one that merges second takes both sides and regenerates.

## Open questions

1. **Registration at load (2026-12-22, by 2027-03-31).** Assumption: it stays until the dream takes its operations as a list.
