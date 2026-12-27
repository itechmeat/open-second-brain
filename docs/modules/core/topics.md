# Module `core/topics`

The domain module of Open Second Brain that keeps topics: named strands of work with a goal, a status, decisions, open questions, milestones and the records they hold. It folds topic records into topics, applies the changes a caller asks for, attaches notes to a named topic, asks closed questions about new records and plans topics in the daily pass. It is used through its door, `src/core/topics/index.ts`. The door exports `openTopics()`, types, and the vocabulary a table or a check reads while it loads: the actions, record action kinds and statuses, the names a page of a topic is read back by, and the kinds of the two records that claim and request the view writer role. Every operation is a member of one of the eleven groups of the handle, loaded with its own files at the point of use. Four of them serve the human view and the callers that start it: `fold` (records into topics), `pages` (what the pages of a topic show and are named), `show` (one topic as stored) and `viewWriter` (which device holds the view writer role, and its records). The groups `fold`, `reads`, `writes` and `viewWriter` serve the task board, which imports no value of the topics: its callers load the groups and hand the functions over, and its own names of the stream and of the completed milestone have the types of the door. The groups are pinned in `tests/helpers/topics-groups.ts`, to which `tests/contract/topics-door.test.ts` and `tests/contract/topics-loads.test.ts` hold the opener. Promises 2 to 6 are tested through the door in `tests/contract/topics-promises.test.ts`.

A caller supplies what the module does not own: the configuration, the agent, the session, and the machine as one record, the `DreamPlace` of the dream. What the topics take from the dream and the decision model comes from three loaders, `loadTopicPassOperations`, `loadTopicReviewOperations` and `registerTopicWork`, which a caller awaits before the first read or write. An operation refuses a value without a member it reads with a `MissingOperationError` that names the member, before it answers, reads or writes; no catch of the module hides that refusal, and every other failure is reported as the operation says. Loading a pass or the work registration registers the eight topic operations with the queue of the dream; a surface awaits it where the order of its operations gives them their place. The checks of a brain take the group `titles` from the command or the tool that runs them, not from this module.

## State

In a store the module writes the `topics` stream, the verdicts on history notes in the `log` stream, and the claims of the view writer. On the device it keeps the outcome of the last planning. The answers to its questions lie in the queue of the dream, and the notes, signals and decisions a topic holds belong to the modules that write them.

One value outlives a call: the memo of head words, listed under Exceptions.

The declaration omits `forbidExternal`: store files the module imports reach host files that start processes, so the condition that adds the entry is the declaration that claims those files.

## Promises

1. The same records give the same topics, in any order of arrival and with repetitions (`tests/core/topics/fold-property.test.ts`).
2. A caller below local reach cannot see or change what is private: a private topic is absent from its lists, and its id answers as one that was never written.
3. What comes from private input stays private, and what the owner rejected or made private is not asked about in shared records.
4. A change is applied as records or refused with nothing written, under a freeze as well, and an incomplete read is said, never shown as a complete one.
5. A name never opens a topic: a note joins the one open topic of its project that the name matches, or none.
6. A choice the user took back is not made again, and only the device of the dream owner plans; with no owner the view writer's device creates and routes nothing.
7. Vaults do not affect each other: changes, reads, questions and planning of one change nothing that is reported for or written into another in the same process (`tests/contract/topics-two-vaults.test.ts`).

## Exceptions

- S1 the memo of the head words of a topic: until the fold a topic belongs to holds it
- C1 the reach of the caller is read from the scope of the store: until the door of the store takes it as a value
- C1 a configuration path of `undefined` stands for the default one: until the board, the pulse board, the view and the lane are declared and always pass it
