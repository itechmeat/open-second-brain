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
