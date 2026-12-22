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
| G9 | the call of `assertStoreNativeWrite` in `writeTopicEvents` | `migration-gate.test.ts`, the first case | the create under the gate does not throw |
| G10 | the early return of the topic step on a dry run | `planning-refusals.test.ts` | the summary is another object |
| G11 | the refusal of a record no topic can hold | `assign-lane-entry.test.ts`, four cases | the assign is written |
| T7 | the check of the operations in the review action, in the read of the digest, in the merge hints and in `renderDigest`, one at a time | `topics-operations.test.ts`, two cases each | the call was not refused |
| G13 | the check of the topic a change resolves to in `write.ts` | `merged-into-private.test.ts`, four cases | the record lies in the shared partition |
| G13 | the same in `route-completion.ts` | the same, a store the caller opened | the same |
| G13 | the exception of an undo; the limit to local reach | the same, one case each | the undo, or the remote change, lies in the private partition |
| G12 | the cut of an undo cycle | `fold-undo-cycle.test.ts` | the fold does not end |
| T1 | the check of the owner protection and of the three host operations in `prepareClosedQuestions` | `questions-host-facts.test.ts`, eight cases | the call resolves, or answers no refusal |
| T1 | the check of the device and the platform folders in `readTopicPlanOutcome` | the same, two cases | the answer is "no pass yet" |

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

## Work operations registered

The order in which each surface registers them. It is the same before and after, except that `topic list` and `brain digest` register the three operations of the board alone, since they no longer load the closed questions.

- T: `topic-wording`, `topic-route`, `topic-new`, `topic-same`, `event-kind`, `question-resolved`, `milestone-done`, `human-readable`.
- B: `board-candidates`, `board-same`, `board-route`.

| Surface | Set in order |
| --- | --- |
| `brain doctor`, `brain status` | `rollup-summary`, T, B |
| `dream run`, `dream status`, `dream queue`, `dream owner` | `agent-check`, B, `rollup-summary`, T |
| `brain dream`, `brain maintenance run`, `brain_dream`, `brain_dream_owner`, `brain_doctor` | B, `rollup-summary`, T |
| the executor server | `rollup-summary`, `agent-check`, T, B |
