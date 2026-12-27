# Design

## Context

`src/core/topics/` folds topic records into topics, serves the changes a person or an agent asks for, lets a note join a topic, and lets the nightly pass group and route records with the help of closed questions. The catalogue gives it layer `domain` and tier 1, after `core/dream` and before the board, the pulse board and the view.

M is a measurement on the branch of the search module, P a projection. Task 0.2 repeats them on the merged base.

| Fact | Figure |
| --- | --- |
| Files, lines | 29, 9191 (M) |
| Files above 700 lines | 5: `planning.ts` 1110, `decide-operations.ts` 1004, `plan.ts` 937, `fold.ts` 871, `actions.ts` 757 (M) |
| Declared modules it imports | 7: policy, secrets, decision model, paths, rules, store engine, text (M) |
| Inner files of declared modules it imports | 7: `config-exports.ts` of policy, `owner-protection.ts` of secrets, `scoped-rule-key.ts` of rules, and `contract.ts`, `questions.ts`, `questions-topics.ts`, `topic-operation-vocabulary.ts` of the decision model (M) |
| Host files it imports | 2: `src/core/config.ts`, `src/core/runtime/platform-dirs.ts` (M) |
| Files of a later module, shims, planned files outside the root | 0 (M) |
| Other source files it imports | 47, among them 24 under `src/core/store/`, 12 of the dream, 1 of store migration and the 2 host files (M) |
| Carried baseline entries | 10, all of D1 (M) |
| Names and edges from outside | 96 names; 269 edges; 88 test files import inner files (M) |
| `require`, reads of `process`, child processes, dynamic imports | none (M) |
| State at module level | the memo `HEAD_TOKENS` in `plan.ts`, a `WeakMap` keyed by a folded topic (M) |
| Effect at load | `decide-operations.ts` registers eight work operations: the seven closed questions and `topic-wording` (M) |
| Cycles | the unit is in the one large cycle of units; no line of `boundaries/cycle-cuts.jsonl` names it (M) |
| Catch blocks | 15 (M) |

**Loads on the base (M).** The files under `src/` a fresh process resolved on the fixture of the route tests. The last two columns count the files of the two units among them.

| Route | All | Topics | Dream |
| --- | --- | --- | --- |
| `topic list`, `review`, `create`, `show` | 422 each | 19 | 18 |
| `brain digest` | 550 | 16 | 18 |
| `brain note` | 409 | 5 | 17 |
| `brain note --topic` | 434 | 21 | 18 |
| `brain dream`, live and dry | 829 | 22 | 64 |
| `dream run` | 824 | 22 | 67 |
| `dream status`, `dream queue` | 804 each | 22 | 67 |
| `brain doctor` | 993 | 14 | 33 |
| `brain status` | 1038 | 14 | 58 |
| `store status` | 538 | 2 | 13 |
| `view render` | 433 | 10 | 0 |
| `brain_topic`, `brain_storage` | 1496 | 28 | 72 |
| `brain_note` | 1499 | 28 | 72 |
| `brain_dream` | 1503 | 28 | 72 |
| `brain_brief` with the digest view | 1510 | 28 | 72 |
| `o2b://topic/{id}` | 1504 | 28 | 70 |
| `o2b://digest/latest` | 1510 | 28 | 70 |

`topic show` and `brain note --topic` were traced with an id and a name the fixture lacks, so both end in a refusal. `brain maintenance run` loaded 918 files and ended with exit code 1, because the index step found its lock taken. Task 0.2 traces the three on their successful path.

The static closures of seven hooks hold topic files: `active-inject` 6, `neighbour-updates` 5, `pulse-reply` 10, `pulse-session-end` 10, `session-capture` 4, `stop-log-guardrail` 10 and `view-render` 10 (M).

**Commands.** `bun run boundaries:measure -- --module core/topics` prints the files, the edges and their classes. `bun run boundaries:measure -- --save <dir> --base origin/main` saves the load sets and the graph. `tests/helpers/route-load-trace.ts` traces a route, a tool, a resource or a hook. `rg -n 'catch' src/core/topics` lists the catch blocks.

## What the earlier version said and why it changed

| Earlier text | Now | Reason |
| --- | --- | --- |
| The door exports about 45 values, and consumers import them | The door exports an opener, types and load-time constants | Every accepted door is light. A door with values loads the whole unit at each consumer |
| A `TopicsContext` for every function, and no file takes a configuration path | A function names the inputs it reads. The configuration path stays an explicit parameter | The accepted modules keep it. The context would change 12 files of the board and 14 of the view while their own changes are open |
| Topics follow the operations list of their caller | The registry stays in the dream; topics register by an explicit call | `dream-door` keeps the registry |
| The seven request builders lie in the topic operations | They lie in `queue/decision-executor.ts` of the dream and stay there | They never moved; `decide-questions.ts` holds the text and the use of an answer only. The requirement about their requests is dropped |
| The closed questions import the dream door inside the call | A composer loads it before the pass | No dynamic import stands inside an operation that writes |
| A route may gain up to 75 files | No route gains a file | The rule of the series |
| A digest without a topics context renders no topic section | It is refused by the name of the missing operation | A section that disappears is a hidden failure |
| The digest resource needs an asynchronous request handler | `readResource` is asynchronous already and takes the group | An earlier change made it so |
| A characterization test is to be written | `tests/contract/topics-characterization.test.ts` exists | An earlier change wrote it |
| One pull request after nine named changes | Two, and part 1 starts now | Only the dream is still open |

## Decision 1. Two parts, and what each one accepts

Part 1 changes behaviour in five places and dependencies in the rest. Part 2 moves consumers and declares. The parts have different preconditions, so one pull request would hold all of it back until the dream is declared.

The template asks for one kind of work per pull request. So each correction is a commit of its own, comes before the seams, and depends on none of them. C1 to C4 are written first, as a change of their own on a branch that part 1 merges; C5 follows that merge, because it edits the file C4 edits.

| | Part 1 | Part 2 |
| --- | --- | --- |
| Accepted when | every row of Decision 2 has a passing test that failed once without its guard; the listing prints no `host` line and no `inner` line; no load set grows | the listing prints `level declared` and no `inner`, `host`, `later` or `shim` line; the door test, the route pins and the promises pass |
| A violation that must fail | a static value import of the dream in `planning.ts`; a rejected signal in a request; a composer without one member | a value export of `actions.ts` in the door; a static import of a group file in `src/cli/topic.ts`; a tier that differs from the catalogue |

**Why not declare before the dream.** The unit imports 12 files of the dream. Declared first, they would be 12 exceptions, and the declaration of the dream would have to remove them in its own pull request (rule M2).

| Step of the template | Here |
| --- | --- |
| Admission, measurement | Context, task 0.2 |
| Cuts | Decisions 3 to 6, part 1 |
| Door and handle | Decision 8 |
| Declaration, exceptions, catalogue | Decision 9 |
| Consumers | Decision 8 |
| Contract page, promises | Decision 10 |
| Loads | Decision 7 |
| Acceptance | section 9 of the tasks |

## Decision 2. The promises and the tests that hold them

**Held today.** Each guard was removed once in a disposable copy, and the named test failed.

| Promise | Guard in | Test |
| --- | --- | --- |
| A caller below local reach sees and changes no private topic | `read.ts` | `tests/mcp/brain-topic.test.ts`, "below local reach a private topic does not exist" |
| It sees no shared record that carries a private region | `read.ts` | same file, "a shared topic record that carries a private region is withheld" |
| An agent cannot undo a record of the user | `records.ts` | `tests/core/topics/fold.test.ts`, "an agent cannot undo the user's record" |
| The title of a private decision page names no shared event | `decision-titles.ts` | `old-decision-titles.test.ts`, "a private decision page's title never names a shared event" |
| A caller below local reach cannot claim human authority | `actions.ts` | same file, "below local reach human authority is refused and nothing is written" |
| Such a caller gets topic text fenced | `actions.ts` | same file, "every topic text of list and show is fenced" |
| It gets no text of a held signal made private later | `held-records.ts` | `topic-page-records.test.ts`, "a signal made private later is listed at local reach and withheld below it" |
| The held listing shows no signal the product forgot | `held-records.ts` | same file, "the held listing never shows a signal the product forgot" |
| The status counts leave private records out | `plan-outcome.ts` | `record-project-review.test.ts`, `record-project-topics.test.ts` |
| A record captured as private becomes a private topic only | `candidates.ts` | `decide-privacy-matrix.test.ts`; `planning.test.ts`, "a cluster of private records becomes a private topic" |
| A private region reaches no title, goal or provider | `candidates.ts` | `decide-privacy-and-owner.test.ts` |
| An edit of a private item, a move of a private record and an undo of a private record stay private | `write.ts` | `brain-topic.test.ts`, `brain-note-topic.test.ts` |
| A malformed change writes nothing | `records.ts` | `tests/core/topics/write.test.ts`, `brain-topic.test.ts` |
| A change over an unreadable shard writes nothing, and no path is named below local reach | `write.ts` | `brain-topic.test.ts`, "a partly unreadable topics shard" |
| A route the user took back is not taken again | `plan.ts` | `decide-topic-route.test.ts`, "a blocked topic is never offered as an option" |
| Quarantined records count toward no topic | the planning read | `decide-topic-new.test.ts` |
| A pass past its deadline writes no topic | `planning.ts` | `dream-topics.test.ts`, "a pass whose deadline passes while it waits for the planning lock writes no topic" |

**Held twice.** Removing one guard changes no result, because a second one stands behind it. Both stay.

| Promise | Guards | Test |
| --- | --- | --- |
| Only the device of the dream owner plans | the gate before the lock and under it, and the read of the role before the first write | `planning-queue.test.ts`, "only the dream owner's device plans" and "a forced takeover that lands after the gate" |
| A dry pass writes no topic | the pass calls no step on a dry run, and the step returns early | `planning-refusals.test.ts`, "the topic step of a dry pass writes nothing by itself", for the second guard |
| Planning over an unreadable queue plans nothing | the planning read, which meets the same shard first, and the read of the queue | `planning-refusals.test.ts`, "a work queue that cannot be read in full plans nothing"; it fails only without both |

**Corrected here.** Each was reproduced on scratch data. The correction and its test are one slice.

| Id | Today | Correction |
| --- | --- | --- |
| C1 | `topicCandidates` drops only a removed signal. A signal that was rejected, or made private by a later lifecycle record, is still routed and grouped as a shared one. Its text is copied into a shared `dream-work-item` and may be sent to a hosted provider | The planning read keeps the lifecycle records, and the candidates follow the signal fold: a rejected signal is no candidate, a private one is a private candidate. When a lifecycle record is pending or unreadable, planning and the questions report an incomplete read |
| C2 | `topic list` and `show` drop what an unreadable shard held. The list is short with exit code 0, and `show` answers that no such topic exists | Both answers carry `incomplete: true`, and the command ends with the code an incomplete review has. A `show` that finds nothing in a partial read is refused with a text that says the topics could not be read in full. Below local reach no shard is named. The resource `o2b://topic/{id}` gives that refusal too and does not answer that the topic is unknown |
| C3 | `topic-wording` answers an unreadable state with an input hash and no `unavailable`, so a stale item passes the recheck | It answers `unavailable: true`, as the seven closed questions do |
| C4 | On a machine that has not switched to the store, the freeze marker belongs to the vault or to the fresh machine state. The admission of the store looks at the store only, so a topic change goes through while `brain feedback` is refused | `writeTopicEvents` calls `assertStoreNativeWrite` with the vault of its caller, or with the configured one, before it reads or writes. It refuses a held migration gate too, on a brain that keeps its pages. The command answers a refusal, not an uncaught error |
| C5 | A shared topic that was merged into a private one keeps its id, and an item it owns is edited under that id. The new text, typed on the private topic, is written to the shared partition | The writer judges the privacy of a topic by the topic it resolves to as well as by its own, and so does the completion of the board on a store it was handed. An undo carries no text and stays beside the record it undoes. A caller below local reach sees no such merge: its change of the shared topic stays shared, as on the base, since a change that vanished would tell it of the private topic |

C4 does not change `brain note` without a topic. Its log event belongs to the audit lane, which a freeze leaves open by design. With a topic the note is written and the answer says that it was not attached, with the freeze as the reason.

**Without a test.** The test comes first. A failure is a finding, stated here before a slice goes on. For G1 to G4 and G10 the guard was removed and the present tests stayed green.

| Id | Promise | Test to write |
| --- | --- | --- |
| G1 | A pass whose topic records changed since it read them writes nothing | a second writer between the read and the fence |
| G2 | Planning over an unreadable or pending record plans nothing | one case for a topic shard, a log shard and a pending body |
| G3 | Planning over an unreadable queue plans nothing | a queue shard with a line no reader can parse |
| G4 | A question over an unreadable state is unavailable, for all eight operations | the recheck of each |
| G5 | A freeze refuses every topic change in the three layouts of the machine state | create, attach by note, a completion through the board |
| G6 | A rejected, private or removed signal causes no shared work item, no request to a hosted provider and no shared route | C1, with a rejection through the review lane |
| G7 | Two vaults in one process stay apart, for changes, reads, planning and questions | the order A, B, A |
| G8 | `dream run --config` and `topic --config` read and write only the named store while the environment names another | two stores compared byte by byte |
| G9 | While a store migration holds its gate, a brain that keeps its pages refuses a topic change; on a brain served from the store the gate is a leftover, and the change goes to the store and to no file of the vault | both layouts, since C4 refuses for the gate as well. What the pass does under the gate is a promise of the dream |
| G10 | The topic step of a dry pass writes nothing by itself | the step called with a dry run |
| G11 | An entry of a private lane cannot be put into a topic | an assign that names one; an existing test that covers it is named instead |
| G12 | Undo records that name each other fold the same in any order | a cycle of two undos, which only a forged record can make |
| G13 | What is typed on a private topic stays private when the item belongs to a shared topic merged into it | C5: `tests/core/topics/merged-into-private.test.ts` |

Secrets: the unit holds none. It passes `protectToOwner` to the executors, which require it.

## Decision 3. Names that need no port

| Names | Taken today from | Home |
| --- | --- | --- |
| `scopedRuleKey` in `fold.ts`, `records.ts`, `topic-names.ts` | an inner file of rules | the `core/text` door, which exports it |
| type `OwnerProtection` in `decide-auto.ts` | an inner file of secrets | type import of the `core/paths` door |
| types of `contract.ts` and `TopicUse` | inner files of the decision model | type imports of its door |
| `TOPIC_ACTIONS`, `TOPIC_RECORD_ACTION_KINDS` | `actions.ts` | `constants.ts` of the unit, which imports nothing |
| types of the dream | inner files | type imports of its door, in part 2 |

The tool table reads the two lists and `TOPIC_STATUSES` while it is built. With all three in `constants.ts` it needs no operation of topics at load.

## Decision 4. Ports

There is no common container. A function names with `Pick` what it reads. No member is optional and none has a default. `runTopicAction` serves fifteen actions and only `review` reads T7: there the set is one field of the context, and `review` without it, or without a member of it, is refused by name.

| Port | Members | Used by | Passed by |
| --- | --- | --- | --- |
| T1 host facts | the device, the agent, the platform folders | `decide-auto.ts`, `planning.ts`, `plan-outcome.ts` | the commands, the tools, the lane and the status block |
| T2 budget | `loadBrainConfig` and `preferencePageProse` of the operations of the dream, which every caller holds | `decide-auto.ts` | the commands, the tools and the lane |
| T3 facts of the questions | from `questions`: `BUILTIN_USE_THRESHOLDS`; from `topicQuestions`: `EVENT_KIND_OPTIONS`, `TOPIC_DECISION_LIMITS`, `TOPIC_SAME_QUESTIONS`, `TOPIC_USE_QUESTION_VERSION`; from `operations`: `CLOSED_OPERATIONS`, `THRESHOLD_NAME`, `isClosedOperation`, `useOfOperation` | `decide-operations.ts`, `verdicts.ts`, `planning.ts` | the composer, from the three groups of the decision model |
| T4 work of the dream | `dreamQueueOn`, `readDreamWork`, `readDreamWorkLater`, `produceWorkBatch`, `closeDuplicateWork`, `markAppliedByPlanning`, `recheckAccepted`, `dreamWorkItemBody`, `dreamWorkInputHash`, `askedAgainOccurrence`, `DreamQueueIncompleteSnapshotError`, `DREAM_WORK_LIFE_OVER_NOTE`, `readDreamOwner` | `planning.ts`, `decide-operations.ts`, `decide-auto.ts` | the composer |
| T5 executors | `assertDreamOwner`, `runDecisionExecutor`, `runAgentExecutor`, `RELEASE_EGRESS_REFUSED`, `RELEASE_SHADOW` | `decide-auto.ts` | the composer |
| T6 registry | `registerDreamWorkOperation`, `dreamWorkOperation` | the registration | the composer, the doctor, the three commands and the server of the queue, and `brain_dream_owner` |
| T7 standing work | `readDreamWorkAt` | the merge hints of the review | the callers of the review |

**The composer.** In part 2 the file is split into three loaders (Decision 8). `src/core/topics/dream-operations.ts` holds `loadTopicPassOperations` for T3 to T6, `registerTopicWork` for the surfaces that only read the queue, and `loadTopicReviewOperations` for T7. It is the only file of the unit that loads values of the dream or the decision model, and it loads them through the doors of both. The door of the decision model is opened only where questions are asked, so the review and the digest do not load it: the hints of `topic-same` carry the version of their own item and need no fact of the questions.

The ports and the check of the planning stand in `decide-questions.ts`, beside the texts and shapes the questions are made of, because every file that takes a port loads it.

**The step stays synchronous.** The pass calls its steps inside one synchronous run. `topicDreamPassStep(operations)` closes over members its caller has awaited, and `dreamPassHost` in `dream-pass-steps.ts` takes them as a parameter. `dreamPassHostAtStart` is asynchronous and loads them itself, so its two callers do not change. `loadTopicPassOperations` registers the operations too: planning rechecks accepted answers through the registry, and that entry has no other place to register them.

**The registration.** `registerTopicWorkOperations` registers the eight operations in their present order. A name that is registered already is left as it is, so a server can call it for every request. That is safe because an operation is a function of code alone and takes its store from the context of the queue. The doctor, `dream status`, `dream queue`, `dream owner`, `brain_dream_owner`, the executor server and every pass call it. `dream owner` has the operations today only because it imports the other two commands. The three commands become asynchronous; a synchronous reader, such as the doctor, is called after its asynchronous caller awaited the registration.

`decide-operations.ts` also loads `queue/rollup-work.ts` of the dream for its effect. That import leaves with T6: the status view, the pass and the server of the queue load the file themselves. The order of the registry is the order a session is offered work in. Each surface therefore registers at the place the effect import had: the topics after the rollup, and before the board where the board was loaded after them. For the executor server the agent check comes last, so its registration is a function, `registerAgentCheckWork`, in the file of the session task, and the server no longer loads the program that starts sessions. The merge hints need no registration: the fold of the queue reads the traits of an operation for readiness, order and review only, never for a finished item of `topic-same`. `tests/contract/topics-operations.test.ts` holds that in a process that registered none.

`tests/core/brain/dream-queue/surface-registrations.test.ts` runs each surface in a process of its own and compares the whole list, in order, with the one recorded on the base.

**The configuration.** A function that reads or writes takes the path as a required parameter. `undefined` keeps its meaning, the configuration of the process, because callers on recorded edges pass it today. An undo command names a path only when the caller named one, which the characterization test holds.

## Decision 5. How a missing operation surfaces

The rules of the neighbouring modules hold. An entry checks every member it needs in its first statement, before any `try`, early answer, read or write, and raises `MissingOperationError` through the helpers of the `core/paths` door, as search does for its own ports. A fact that may be `null`, such as the device, is missing only when it is `undefined`. `prepareClosedQuestions` checks the owner protection there too: today a missing one is thrown inside its block and answered as no questions. A catch around a call that takes a port rethrows that error first. A caller that absorbs failures checks what it hands over before its block.

| Catch | Absorbs today | Rule |
| --- | --- | --- |
| `decide-auto.ts`, the whole of `prepareClosedQuestions` | everything, answered as no questions | entry and rethrow |
| `decide-auto.ts`, the budget | a settings error, answered as the default budget | entry and rethrow |
| `planning.ts`, `runAutoTopicPlanning` | everything, answered as an error report | entry and rethrow |
| `planning.ts`, around the marks of the queue | a failed write, answered with what landed | rethrow |
| `planning.ts`, around the records of the plan | a failed write, answered with what landed | none: no port inside, the owner is read again before it |
| `planning.ts`, a batch of records | nothing: it keeps the records that landed and throws | none: no port inside |
| `verdicts.ts`, the merge hints | everything, answered as no hints | entry in the review, and rethrow |
| `plan-outcome.ts`, write and read | everything, answered as no outcome | entry before the block |
| `note-topic.ts`, three catches | a store that cannot be judged, a name, a failed assignment | entry before the note is written |
| `dream-topic-step.ts`, the deadline | nothing: the stop of the pass is kept for the report | none: no port inside |
| `writer-state.ts`, two reads of a device file | an absent file | none: no port inside |
| callers: the doctor loop, the maintenance lane, `brain summary`, the brief view, the status block, and what task 5.1 finds besides | an error line or a missing section | check before the block |

Early answers count as well: a pass without a store, a device without an id, a device that is not the owner's, and a dry run return before a port is used. The check stands before them.

## Decision 6. The files after part 1

One file is new: `dream-operations.ts`. Three small files join a neighbour that is always loaded with them, and each saves a file that the door brings. None joins a file above 700 lines, which would grow it further.

| File | Change |
| --- | --- |
| `verdicts.ts` | takes the standing verdicts, their form for the planner and the merge hints from `decide-operations.ts`, and `judgedHistoryNotes` from `verdict-writes.ts`; the hints read the queue through T7. The doctor and the digest then load no `verdict-writes.ts` |
| `wording-operation.ts` | joins `decide-questions.ts`, which then holds the texts and shapes of all eight operations; about 160 lines (P) |
| `decide-produce.ts` | joins `decide-auto.ts`, its only importer; about 430 lines (P) |
| `undo-fold.ts` | joins `records.ts`, which every route that folds loads; about 250 lines (P) |

`dream-topic-step.ts` takes the line of the dream report from `planning.ts`: the step is its only reader, and `planning.ts` stays below its size on the base. The answer values move from `decide-operations.ts` to `decide-questions.ts` for the same reason.

Outside the unit two joins pay for the composer at every route that loads it. `topic-operation-vocabulary.ts` of the decision model joins `questions-topics.ts`, the only file it imports and one the same group loads. The three release reasons of the decision executor move to the constants of the queue, so the view of the queue no longer loads the executor.

`planning.ts` and `plan.ts` are not cut further: each is one algorithm, and no load or port asks for it. The unit has 27 files after part 1 and 25 after part 2, with the joins of Decision 7.

## Decision 7. Loads

A measured set replaces every projection. A pin is the measured figure, and no pin is raised.

| Point | Base | Part 1 | Part 2 |
| --- | --- | --- | --- |
| `topic list`, `show`, `create`, `archive` | 382 | 381 | 382 |
| `topic review` | 385 | 384 | 384 |
| `brain note` without and with `--topic` | 382, 395 | the same | 382, 394 |
| `brain digest` | 540 | 539 | 539 |
| `brain doctor`, `brain health` | 990, 948 | 989, 947 | 990, 948 |
| `brain status`, `brain summary`, `brain trigger scan` | 1030, 994, 956 | 1029, 993, 955 | 1030, 994, 956 |
| `dream status`, `dream queue`, `dream owner` | 723, 715, 722 | 718, 710, 717 | 714, 706, 713 |
| `dream run`, `brain dream`, `brain maintenance run` | 813, 822, 921 | the same | the same |
| the executor server | 534 | 530 | 531 |
| `brain_topic` with `list` and `show`, with `review` | 1449, 1450 | not measured | 1435, 1435 |
| `brain_note` with a topic, `brain_brief` with the digest, `brain_dream` | 1449, 1464, 1496 | not measured | 1436, 1450, 1492 |
| `o2b://topic/{id}`, `o2b://digest/latest` | 1458, 1465 | not measured | 1444, 1451 |

Every figure counts the files of `src` a fresh process loads (M). The base is the merged state with the door of the dream, before the ports. A hook loads no file of part 2.

Measured again once the door of the search is in, against the state that has that door and no door of the topics (M):

| Point | Without the door of the topics | With it |
| --- | --- | --- |
| `topic list`, `show`, `create`, `archive` | 413 | 373 |
| `topic review` | 413 | 375 |
| `brain note` without and with `--topic` | 400, 425 | 373, 385 |
| `brain digest` | 541 | 530 |
| `brain_topic` | 1494 | 1436 |
| `brain_note` with a topic, `brain_brief` with the digest, `brain_dream` | 1494, 1508, 1501 | 1437, 1451, 1493 |
| `o2b://topic/{id}`, `o2b://digest/latest` | 1504, 1510 | 1445, 1452 |

The commands lose nine files to the door of the search. Every tool and resource gains one, `src/core/upkeep/payload-store-references.ts`, which the correction of the payload inventory brings to the server with or without this door; the pins were the figures of this second table until the door of the upkeep was in. They are lower since, and the last table of `evidence.md` holds them.

The door brings two files to a route, `index.ts` and `open.ts`; `constants.ts` is loaded there already. Four joins inside the unit pay for them:

| File | Joins | Saves a file at |
| --- | --- | --- |
| `dream-operations.ts` | the files that name the sets: `decide-auto.ts`, `decide-questions.ts` with `decide-operations.ts`, and `verdicts.ts` | every route that loads the composer |
| `verdict-writes.ts` | `verdicts.ts` | the daily pass |
| `settings.ts` | `verdicts.ts`, which both of its importers load; `read.ts` would hand its imports to the hook that greets a neighbour | `topic`, the digest |
| `named-topic.ts` | `note-topic.ts`, its only importer | `brain note --topic` |

1. `topic` keeps files of the dream after this change, because `src/cli/topic.ts` loads the registrations of the board for their effect. `task-board-door` owns that import.
2. The margin of the doctor, of the daily pass and of `topic list` is zero. If a total rises above the base, the slice stops and the design names a further file that leaves; the pin does not move.
3. C4 adds an import of `src/core/store/content-write-gates.ts`, which the appender of the store loads today at every point that loads `write.ts`.
4. A module declared later than this text is imported statically only where its door is light and the total stays. Otherwise its value becomes a member of a loader.
5. `accepted-loads.json` lists the arriving files per point and nothing else; the reasons stand here. It names no hook. The figure of each new demand point, the groups of `open.ts`, is copied here from its `route` line when it exists.

## Decision 8. The door

`index.ts` exports `openTopics`, the types, and three values a table reads while it loads: `TOPIC_ACTIONS`, `TOPIC_RECORD_ACTION_KINDS` and `TOPIC_STATUSES`. The door of search has the same form. Its static closure is `index.ts`, `open.ts` and `constants.ts`.

`openTopics()` is synchronous, reads nothing and holds no state.

| Group | Members | Users |
| --- | --- | --- |
| `actions` | `runTopicAction`, `TopicActionError`, `TopicWriteError`, `topicRefusalCode`, `loadTopicReviewOperations` | `topic`, `brain_topic`, `o2b://topic/{id}` |
| `note` | `planNoteTopic`, `attachNoteToTopic`, `NoteTopicError` | `brain note`, `brain_note` |
| `review` | `readTopicReview`, `renderTopicReview`, `loadTopicReviewOperations` | the three callers of the digest |
| `questions` | `prepareClosedQuestions`, `decideBudgetWithin`, `loadTopicPassOperations` | `brain dream`, `dream run`, `brain_dream`, the lane, `dreamPassHostFor` |
| `step` | `topicDreamPassStep` | `dreamPassHostFor`, `dream run` |
| `work` | `registerTopicWork` | every surface that reads the queue |
| `fold` | `foldTopics` | the store source of the task board, the rewrite of its page, the board's step of a pass, the server of a dream session |
| `reads` | `readTopics`, `readTopicsOf` | the command and the tool of the task board, the board's step of a pass, the server of a dream session, the command of the queue |
| `writes` | `topicBodyRejection`, `topicsUnreadable`, `writeTopicEvents` | the command and the tool of the task board |
| `viewWriter` | `readViewWriter` | the board's step of a pass |

The opener forwards members and composes nothing, because the two censuses that follow a handle read it that way. So the composer of part 1 becomes three loaders, `loadTopicPassOperations`, `registerTopicWork` and `loadTopicReviewOperations`, each in the file that declares the set it returns. They are the only places of the unit that open the doors of the dream and the decision model. `loadTopicReviewOperations` is a member of two groups, since `topic review` never loads `review.ts` and the digest never loads `actions.ts`.

`dreamPassHost` takes the topic step as a value, so it stays synchronous. `dreamPassHostFor` loads the group `step` itself.

A group exists when a consumer of this change uses it. The groups `fold`, `reads`, `writes` and `viewWriter` came with the declaration of the task board, whose loads were measured with them. The view adds the groups of pages in its own change.

**The digest.** `renderDigest` is synchronous. Its callers are the command, the brief view and the reader of the digest resource. The first two are asynchronous; the third is called by `readResource`, which is. They await `review` and the review operations and pass the members. A digest without them is refused by name.

**The topic resource.** Its reader, `readTopicById`, is asynchronous: it awaits `actions` itself and takes `TopicActionError`, `TopicWriteError` and `topicRefusalCode` for its tests of a refusal.

**Recorded edges.** They get disposition 3 of the graduation template: the door, when their own module is declared. Their type imports move to the door now.

| Importers | Values |
| --- | --- |
| 3 files of `src/core/repairs/` | constants and the fold |
| `heads.ts`, `topic-tail.ts` and `store-status.ts` of `src/core/delivery/` | constants, the outcome of the last planning |
| `src/core/brain/doctor/review-obligation-check.ts` | the titles of decisions |
| `hooks/lib/agent-context-blocks.ts`, `hooks/neighbour-updates.ts` | `readTopicsOf`; see open question 1 |
| `scripts/store-golden.ts` and the test files | as recorded |

`topic show` is served by `runTopicShowWithPage` of the view. It stays an edge of the command to the view.

## Decision 9. The declaration

`module.json` has layer `domain`, tier 1 and no `forbidExternal`: store files the unit imports reach host files that start processes, so a promise about them would be false. `allow` is what the listing prints. Expected: `core/decision-model`, `core/dream`, `core/paths`, `core/store-engine` and `core/text`, with nothing else. `core/store-migration` was not declared then, so its one file was an exception; since that module is declared, the mark of an imported record they read from it lies in `src/core/store/lane-records.ts`, a file they import already. Policy, secrets and rules leave.

The exceptions fall from 47 to 34 (M): the 12 files of the dream and the 2 host files leave, and the freeze gate of C4 arrives. `src/core/brain/delivery-shaping.ts` and `src/core/brain/record-origin.ts` have no planned owner and take the form "a module claims this file". The catalogue row is changed to the measured `allow`. `docs/module-store-remainder.md` keeps its row of the six topic settings: its condition is that the names leave `src/core/store/constants.ts`, which this change does not do.

## Decision 10. Contract page and tests

`docs/modules/core/topics.md` has at most 80 lines and seven promises, the last one the promise rule T4 fixes:

1. The same records give the same topics in any order and with repetitions (`tests/core/topics/fold-property.test.ts`).
2. A caller below local reach cannot see or change what is private.
3. What comes from private input stays private, and what the owner rejected or made private is not asked about in shared records.
4. A change is applied as records or refused with nothing written, under a freeze as well, and an incomplete read is said, never shown as a complete one.
5. A name never opens a topic; a note joins one open topic of its project or none.
6. A choice the user took back is not made again, and only the device of the dream owner plans.
7. Vaults do not affect each other (G7).

Exceptions on the page: S1, the memo of head words, until the fold a topic belongs to holds it; C1, the reach of the caller read from the scope of the store, until the store door takes it as a value; C1, a configuration path of `undefined`, until the board, the pulse board, the view and the lane are declared.

| Test | Holds |
| --- | --- |
| `tests/contract/topics-door.test.ts` | inventory, group members, recorded edges |
| `tests/contract/topics-loads.test.ts` | closure, the dynamic imports, the files of a group in a fresh process |
| `tests/contract/topics-promises.test.ts` | promises 2 to 6 through the door; the fold property test holds the first, the test of two vaults the seventh |
| `tests/contract/topics-two-vaults.test.ts` | G7 |
| `tests/contract/topics-operations.test.ts` | the operations of the review: a missing one is refused |
| `tests/contract/topics-pass-operations.test.ts` | every member of the composer of a pass is the binding of its owner, and every missing member is refused |
| `tests/cli/topics-routes.test.ts`, `tests/mcp/topics-routes.test.ts` | the routes of the context, each with its outcome and its pin |

Existing tests change an import or a call only where a signature or a path changed. No assertion is weakened.

## Risks

| Risk | Answer |
| --- | --- |
| C1 changes which records join a topic on an existing brain | Only rejected and private signals change. Nothing written before is removed, and the change log says that work items of the past keep their text |
| A shared topic already holds a signal that became private | The assignment stays. The held listing withholds the text below local reach today |
| C2 changes the exit code of a list over a damaged store | The answer is still printed; the change log names it |
| A surface forgets the registration | The test runs each surface and compares set and order |
| Two changes of the series edit the same command files | `tasks.md` names the files each slice shares |
| The dream changes a name of its door | Only the composer reads it |

## Open questions

1. The two hooks read topics synchronously before they answer, and a dynamic import would add the door files to them. They keep their edges until a measured change says otherwise.
2. Text of a rejected or private signal that was copied into shared work items before C1 stays there. Whether a repair removes it is a decision of its own.
3. The board registers its operations by an effect at load, beside the explicit call of topics. `task-board-door` decides its form.
4. The digest resource passes no configuration, so under a server started with another configuration it may read the topics of the store the process names. This was read in the code and not run. It stays as it is here.
