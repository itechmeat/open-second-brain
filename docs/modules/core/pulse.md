# Module `core/pulse`

The domain module of Open Second Brain that keeps the pulse board: the notices, questions, approvals and actions agents raise for the owner, their answers, the work lines of sessions, the numbers and names of projects, and the change command that hears of every change. It is used through its door, `src/core/pulse/index.ts`. The door exports `openPulse()` and the types; every operation is a member of one of the 14 groups of the pulse handle, loaded with its own files at the point of use. The groups with their files are pinned in `tests/helpers/pulse-groups.ts`, to which `tests/contract/pulse-door.test.ts` holds the opener, together with the edges that still reach an inner file. The promises below are tested through that door in `tests/contract/pulse-promises.test.ts` and `tests/contract/pulse-two-vaults.test.ts`, and the merge of records by the model of `verification/pulse`.

A caller supplies the operations of the vault page and the values of its host in one record: the environment, the home folder, the agent and device names, the settings of the change command and the place of a project. The settings writer, the decision model, the host of the dispatcher and the operations that find the owner's quoted words in the log of a session are records of their own, passed by the callers that need them. The device that writes the view is named by an operation of the caller too, since the topics hold its record. The ports that name them are types of this door. An operation refuses a record without a member its run uses with a `MissingOperationError` that names the member, before it reads or writes anything. After an append the answer reports a board that could not be refreshed and never asks for the write again.

The live web page, its server and the watch service lie outside the module in `src/core/pages/pulse/`, and the page of the vault in `src/core/view/`, which takes the functions of the board from its caller and imports types of this door alone. The page and its service take the reads, the wake signal, the call and the order of the projects from the groups of this door, and the name of the state folder from the function `pulseStateFolder`. The module wakes a listening watch service through its own signal and waits for nothing.

## State

The module owns the records of the pulse stream in the shared partition of a store. In the device-local folder of the store it keeps the snapshot with its index, the spellings, the marks of outdated servers, and the queue, the liveness file and the log of the change command. The records of project names and order belong to the settings of the store and are written through the policy module. The module holds no value of a vault, a store or a caller between two calls.

## Promises

1. Any order, grouping or repetition of the same records gives the same board.
2. A number is never used again, and an item displaced by an earlier claim stays addressable: it gets the next number and shows the one it had.
3. Only a board write appends, to the store it was decided from and to its shared partition: a private text and an act of the owner by an agent are refused with nothing appended, a repeated write adds nothing, a frozen store gets nothing, a write over a damaged clock of the device is refused, and a held migration gate changes no vault file. A write whose only change is a display name, with no board record due, is refused when the name cannot be recorded: its earlier answer, `ok` with `name_warning`, said that a write was recorded that was not. After a recorded board record the answer stays `ok` with `name_warning`.
4. A snapshot is written whole or not at all, from a whole read: a refresh that cannot read a shard keeps the last snapshot and names the shard.
5. The change command neither slows nor fails a write, runs in one dispatcher at a time, and changes that come close together make one call.
6. Host values come from the caller, and a missing member is refused by name before any effect.
7. Vaults do not affect each other: the board, the snapshot, the index and the queue of one vault reflect only its own operations.
