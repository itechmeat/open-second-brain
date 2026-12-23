# Tasks

One pull request.

## Rules

1. Without a given path nothing changes, and a test proves it for each operation.
2. Tests use two scratch brains and compare every file of both, so that a write into the wrong one is seen even when the right one is written as well.
3. No load point gains a file.

## 1. The digests (can start now)

- [ ] 1.1 Failing first: regeneration, read and render for a reader of both digests, given brain A while the environment names B. Nothing of B changes, and the path carries the store id of A.
- [ ] 1.2 Failing first, writer and reader together: a digest written with the path of A is the one the doctor check measures and the quote check reads, while the environment names B.
- [ ] 1.3 Failing first: A keeps its digest in the vault and B renders on demand, and the other way round.
- [ ] 1.4 Hand the path on in `active.ts`, `lessons.ts` and the two readers. The digest tool of the server follows once the open change of the pulse board, which edits that file, is merged.

## 2. The repairs of lane ids and drifted rules (can start now)

- [ ] 2.1 Failing first: `repairLaneEntryIds`, called directly with the path of A, repairs A and leaves B and its marker as they are.
- [ ] 2.2 A test that passes before and after: a daily pass given A repairs A.
- [ ] 2.3 Failing first: the repair of drifted rules, given A, repairs A and leaves B as it is.
- [ ] 2.4 Add the parameters. The daily pass may hand it on; it does not have to.

## 3. Receipts, summary, lineage, checkpoint (after the open changes of these files)

- [ ] 3.1 Failing first: each operation given A, with B in the environment.
- [ ] 3.2 Failing first: a checkpoint given A writes its signal, summary, note and receipt into A alone, and a second call with the same key finds the receipt there.
- [ ] 3.3 Failing first: a checkpoint that fails half way leaves the scope of its caller as it was.
- [ ] 3.4 Failing first: a preference and a batch of notes, each created with a key and the path of A, find their receipt in A on the second call.
- [ ] 3.5 The board step of a checkpoint given A sees the configuration of A; a step that opens its own scope keeps it; after a step that throws, the caller has its scope back.
- [ ] 3.6 The option on each operation, and the path in the input of the checkpoint.
- [ ] 3.7 The callers of the design hand on the path they hold. List those that hold none.

## 4. The limit

- [ ] 4.1 Tests that pass before and after: with the store root, the vault variable or a project pointer set, an operation given A follows that setting.

## 5. Acceptance

- [ ] 5.1 A search for `configuredStore()` without an argument in the changed files gives no place that holds a path.
- [ ] 5.2 The snapshots of the tools, the commands and the stored data are unchanged, and so are all load sets.
- [ ] 5.3 The full gate, the changelog, the version by its command, and this change archived in the same pull request.
