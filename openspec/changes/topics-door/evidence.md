# Evidence

## Guards removed

Each guard was removed once in a disposable copy of the tree, the named test ran, and the guard was put back. "Fails with" is the assertion that failed first. A timeout counts for nothing.

| Id | Guard removed | Test | Fails with |
| --- | --- | --- | --- |
| G1 | the comparison with the fence in `planning.ts` | `planning-refusals.test.ts` | the report is not `raced` |
| G2 | the refusal of an unreadable or pending planning read | the same, three cases | the store changed, or a status other than `incomplete-read` |
| G3 | the refusal of an unreadable queue | the same | passes: the planning read meets the shard first. Without both guards the store changes |
| G4 | the `unavailable` mark of the closed questions | the same, seven cases | an input without `unavailable` |
| G7 | a read of topics that keeps the first store it opened | `topics-two-vaults.test.ts` | a topic of one vault is unknown in the other |
| G8 | the configuration path the command hands over | `topics-one-store.test.ts` | the store of the environment lists the topic |
| G9 | the body of `assertTopicWriteAllowed`, which the action and `writeTopicEvents` both ask | `migration-gate.test.ts`, the first case | the create under the gate does not throw |
| G10 | the early return of the topic step on a dry run | `planning-refusals.test.ts` | the summary is another object |
| G11 | the refusal of a record no topic can hold | `assign-lane-entry.test.ts`, four cases | the assign is written |
| T7 | the check of the operations in the review action, in the read of the digest, in the merge hints and in `renderDigest`, one at a time | `topics-operations.test.ts`, two cases each | the call was not refused |
| G13 | the body of `resolvesToPrivate`, which the action and the writer both ask | `merged-into-private.test.ts`, four cases | the record lies in the shared partition |
| G13 | the writer's own call of it | `write.test.ts`, the topic merged into a private one | the same |
| G13 | the same in `route-completion.ts` | `merged-into-private.test.ts`, a store the caller opened | the same |
| G13 | the exception of an undo; the limit to local reach | the same, one case each | the undo, or the remote change, lies in the private partition |
| G12 | the cut of an undo cycle | `fold-undo-cycle.test.ts` | the fold does not end |
| T1 | the check of the owner protection and of the three host operations in `prepareClosedQuestions` | `questions-host-facts.test.ts`, eight cases | the call resolves, or answers no refusal |
| T1 | the check of the device and the platform folders in `readTopicPlanOutcome` | the same, two cases | the answer is "no pass yet" |
| T3 to T5 | the entry of `runTopicPlanning` | `topics-pass-operations.test.ts`, 18 cases | no refusal by name |
| T3 to T5 | the entry of `runAutoTopicPlanning`, with no store and with no device | the same, 18 cases | the early answer |
| T3 to T5 | the entry of the topic step, a dry run among them | the same, 18 cases | the summary comes back |
| T3 to T5 | the entry of `prepareClosedQuestions` | the same, 21 cases | the answer is "no questions" |
| T2 | the check of `loadBrainConfig` and `preferencePageProse` there | the same, two cases | the answer is "no questions" |
| T3 to T5 | the check of the members in `topicDreamPassStep`, before the pass opens a window | `dream-callers.test.ts`, four cases | the call is not refused by name |
| T6 | the entry of `registerTopicWorkOperations` | `topics-pass-operations.test.ts`, 13 cases | a `TypeError` without the name |
| T6 | the registration by the composer of a pass | `surface-registrations.test.ts`, eight surfaces | the eight operations are missing |
| T6 | the board before the topics in the executor server | the same, one surface | another order |

## Catches

Each rethrow was removed once in the same way. "Another failure" is a plain `Error` thrown by the same member, which stays absorbed as on the base.

| Catch | Port call inside | Held by |
| --- | --- | --- |
| `decide-auto.ts`, `prepareClosedQuestions` | T3 to T5 | `topics-pass-operations.test.ts`: the refusal leaves, another failure answers "no questions"; four cases fail without the rethrow |
| `decide-auto.ts`, the budget | T2 | the same: the refusal leaves, another failure takes the default budget |
| `planning.ts`, `runAutoTopicPlanning` | T3 and T4 | the same: the refusal leaves, another failure is the report of an error |
| `planning.ts`, the marks of the queue | T4 | the same |
| `planning.ts`, the records of the plan | none | the owner is read again before the block, and the block only appends |
| `planning.ts`, a batch of records | none | the appender alone |
| `verdicts.ts`, the merge hints | T7 | `topics-operations.test.ts` |
| `plan-outcome.ts`, write and read | none | the entries check the host facts before the block |
| `note-topic.ts`, three catches | none | they take no operation of the dream or the decision model |
| `dream-topic-step.ts`, the deadline | none | the safeguard of the pass alone |
| `writer-state.ts`, two reads | none | a file of the device |

The callers that absorb failures await the composer before their block, and the entries above check what they are handed before any answer: the maintenance lane, `brain dream`, `dream run`, `brain_dream`. The doctor registers in `doctorReadOperations`, which every caller of `runDoctor` awaits outside its own block.

## Files loaded

Measured with 39 entry forms in processes of their own, on the merged base (the topics lifecycle corrections in, no port yet) and after the slices 3.1 to 3.4 and the free parts of 4.1 and 4.2. The exit codes are equal, and so are the outputs after times and record ids are replaced.

| Entry | Base | Now |
| --- | --- | --- |
| `topic create`, `topic list`, `topic show` | 421 | 409 |
| `topic review` | 421 | 410 |
| `brain note --topic` | 439 | 427 |
| `brain digest` | 549 | 542 |
| `brain doctor` | 992 | 990 |
| `brain status` | 1037 | 1035 |
| `brain summary` | 1002 | 1000 |
| `brain dream` | 828 | 826 |
| `dream run` | 823 | 821 |
| `dream status`, `dream queue`, `dream owner` | 803 | 801 |
| `brain maintenance run`, index lock free | 926 | 924 |
| `brain_topic`, all but the review | 1495 | 1493 |
| `brain_topic`, the review | 1495 | 1494 |
| `brain_note` | 1498 | 1496 |
| `brain_dream` | 1502 | 1500 |
| `brain_brief` with the digest, `o2b://digest/latest` | 1509 | 1508 |
| `o2b://topic/<id>` | 1502 | 1500 |
| `brain note`, `store status`, `view render`, `board list` | 408, 538, 432, 241 | the same |

The one file that arrives is `src/core/topics/dream-operations.ts`, at the review and the digest.

Measured again with the ports, against the merged door of the dream. Only files of `src` are counted, so the figures are lower than those above.

| Entry | Base | Now |
| --- | --- | --- |
| `brain doctor`, `brain health` | 990, 948 | 989, 947 |
| `brain status`, `brain summary`, `brain trigger scan` | 1030, 994, 956 | 1029, 993, 955 |
| `dream status`, `dream queue`, `dream owner` | 723, 715, 722 | 718, 710, 717 |
| `dream queue retry` | 736 | 731 |
| `dream run`, `brain dream`, `brain dream stage`, `brain maintenance run` | 813, 822, 817, 921 | the same |
| `brain digest` | 540 | 539 |
| `topic list`, `topic review` | 382 | 381 |
| the executor server | 534 | 530 |

At the four entries that stay equal the composer arrives and the vocabulary file of the decision model leaves.

Measured at the end with the doors of topics and dream, against the main branch that holds the door of the upkeep, files of `src`. The two route tests pin these figures.

| Entry | Main | Now |
| --- | --- | --- |
| `topic list`, `topic show`, `topic create`, `topic archive` | 411 | 370 |
| `topic review` | 411 | 372 |
| `brain note`, with `--topic` | 397, 422 | 369, 381 |
| `brain digest` | 539 | 528 |
| `brain_topic`, `brain_note` with a topic | 1413 | 1357, 1358 |
| `brain_dream` with `dry_run` | 1451 | 1443 |
| `o2b://topic/<id>`, `o2b://digest/latest` | 1423, 1429 | 1366, 1373 |

The commands of the daily pass stand in the evidence of `dream-door`.

## Work operations registered

The order in which each surface registers them, on the base and now. `tests/core/brain/dream-queue/surface-registrations.test.ts` runs every surface of this table in a process of its own.

- T: `topic-wording`, `topic-route`, `topic-new`, `topic-same`, `event-kind`, `question-resolved`, `milestone-done`, `human-readable`.
- B: `board-candidates`, `board-same`, `board-route`.

| Surface | Set in order |
| --- | --- |
| `brain doctor`, `brain health`, `brain status`, `brain summary`, `brain trigger scan` | `rollup-summary`, T, B |
| `dream status`, `dream queue`, `dream queue retry`, `dream owner`, `dream run`, `brain dream` with and without `--dry-run`, `brain dream stage`, `brain maintenance run` | B, `rollup-summary`, T |
| `brain_dream` with and without `dry_run`, `brain_dream_owner`, `brain_doctor`, `brain_health`, `brain_brief`, `brain_trigger`, `brain_maintenance` | B, `rollup-summary`, T |
| the executor server | `rollup-summary`, T, B, `agent-check` |

## The door

Each row was broken once in a disposable copy, and the named test failed.

| Broken | Test |
| --- | --- |
| the door exports a value of `actions.ts` | `topics-door.test.ts`, the exports; `topics-loads.test.ts`, the closure |
| `src/cli/topic.ts` imports `write.ts` by a static import | `topics-door.test.ts`, the recorded edges |
| the group `note` hands over a member more | `topics-door.test.ts`, the members |
| the fold keeps `private` below local reach | `topics-promises.test.ts`, promise 2 |
| a private capture, or a group of them, counts as shared | the same, promise 3 |
| an answer over a partial read says nothing of it | the same, promise 4 |
| a name of two topics takes the first | the same, promise 5 |
| the pass plans without asking who the owner is | the same, promise 6 |

A freeze is refused by the action, by the write of a topic and by the appender below it; with one check removed the promise still holds.

Five corrections of the review, each with a test that failed before it: `bun test tests/core/topics/merged-into-private.test.ts tests/core/topics/migration-gate.test.ts`.

| Behaviour | Failed with |
| --- | --- |
| text typed on a private topic stays private when the merge is undone before the write | the record lies in the shared partition |
| text typed over a private change of an item stays private when that change is undone before the write | the record lies in the shared partition |
| a completion through the board keeps its evidence private when the merge is undone before the write | the record lies in the shared partition |
| a caller below local reach sees its change of an item the private topic changed too | the record lies in the private partition |
| a held gate is told before the topics are read | "no topic with id" in place of the refusal of the migration |
