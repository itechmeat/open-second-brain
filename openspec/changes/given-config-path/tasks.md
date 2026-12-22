# Tasks

One pull request.

## Rules

1. Without a given path nothing changes, and a test proves it for each operation.
2. Tests use two scratch brains and compare every file of both, so that a write into the wrong one is seen even when the right one is written as well.
3. No load point gains a file.

## 1. The digests (can start now)

- [ ] 1.1 Failing first: regeneration, read and render for a reader of both digests, given brain A while the environment names B. Nothing of B changes, and the path carries the store id of A.
- [ ] 1.2 Failing first: A keeps its digest in the vault and B renders on demand, and the other way round.
- [ ] 1.3 Hand the path on in `active.ts` and `lessons.ts`. The digest tool of the server follows once the open change of the pulse board, which edits that file, is merged.

## 2. The repair of lane ids (the parameter can start now)

- [ ] 2.1 Failing first: a pass with the path of A repairs A and leaves B and its marker as they are.
- [ ] 2.2 Add the parameter, and pass it in the daily pass once the open changes of that file are merged.

## 3. Receipts, summary, lineage, checkpoint (after the open changes of these files)

- [ ] 3.1 Failing first: each operation given A, with B in the environment.
- [ ] 3.2 Failing first: a checkpoint given A writes its signal, summary, note and receipt into A alone, and a second call with the same key finds the receipt there.
- [ ] 3.3 Failing first: a checkpoint that fails half way leaves the scope of its caller as it was.
- [ ] 3.4 The option on each operation, and the path in the input of the checkpoint.
- [ ] 3.5 The callers of the design hand on the path they hold. List those that hold none.

## 4. Acceptance

- [ ] 4.1 A search for `configuredStore()` without an argument in the changed files gives no place that holds a path.
- [ ] 4.2 The snapshots of the tools, the commands and the stored data are unchanged, and so are all load sets.
- [ ] 4.3 The full gate, the changelog, the version by its command, and this change archived in the same pull request.
