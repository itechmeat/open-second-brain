# Tasks

One pull request.

## Rules

1. Without a given path nothing changes, and tests prove it for the operations whose body moved into a scope.
2. Tests use two scratch brains and compare the files of the other one, so that a write into the wrong one is seen even when the right one is written as well.
3. No load point gains a file.

## 1. The digests

- [x] 1.1 Failing first: regeneration, read and render for a reader of both digests, given brain A while the environment names B. Nothing of B changes, and the digest holds the rules of A.
- [x] 1.2 Writer and reader together: a digest written with the path of A is the one the doctor check measures and the quote check reads, while the environment names B. Failing first once the writer followed the path.
- [x] 1.3 Failing first: A keeps its digest in the vault and B renders on demand, and the other way round.
- [x] 1.4 The path in `active.ts`, `lessons.ts`, the two readers and the digest tool of the server.

## 2. The repairs of lane ids and drifted rules

- [x] 2.1 Failing first: `repairLaneEntryIds`, called directly with the path of A, repairs A and leaves B and its marker as they are.
- [x] 2.2 A test that passes before and after: a daily pass given A repairs A.
- [x] 2.3 Failing first: the repair of drifted rules, given A, repairs A and leaves B as it is.
- [x] 2.4 The parameters, and the daily pass hands on the one it holds.

## 3. Receipts, summary, lineage, checkpoint

- [x] 3.1 Failing first: each operation given A, with B in the environment.
- [x] 3.2 Failing first: a checkpoint given A writes its signal, summary, note and receipt into A alone, and a second call with the same key finds the receipt there.
- [x] 3.3 A checkpoint that fails leaves the scope of its caller as it was.
- [x] 3.4 Failing first: a preference and a batch of notes, each created with a key and the path of A, find their receipt in A on the second call.
- [x] 3.5 The board step of a checkpoint given A sees the configuration of A; a step that opens its own scope keeps it; after a step that throws, the caller has its scope back.
- [x] 3.6 The option on each operation, and the path in the input of the checkpoint.
- [x] 3.7 The callers of the design hand on the path they hold.
- [x] 3.8 Failing first: the pinned context, a schema change, the write protection, the apply step of the daily pass and the work id of a session, each given A by a direct call.

## 4. The command line

- [x] 4.1 Failing first: `claims`, `decision`, `lifecycle` and `search` with `--config` of A read and write A alone.
- [x] 4.2 The scope where a command line is routed.
- [x] 4.3 `topic` stays as its contract test holds it.
- [x] 4.4 Every command that takes `--config` checked on two brains; `init`, `discipline report`, `mcp token`, `bootstrap`, `install`, `uninstall` and `setup` join the scope.
- [x] 4.5 Failing first: the printed release of a parked index, run as printed, acts on A. The next steps, the checklist and the line at the end of a run.
- [x] 4.6 Failing first: a line on which a flag takes `--` or `--config` as its value is refused, and nothing is written.

## 5. The limit

- [x] 5.1 Tests that pass before and after: with the store root, the vault variable or a project pointer set, that setting wins over the file of A.

## 6. Acceptance

- [x] 6.1 The snapshots of the tools, the commands and the stored data are unchanged, and no load set grows.
- [x] 6.2 The changelog and the command line reference.
- [x] 6.3 The full gate, the version by its command, and this change archived in the same pull request. Done: merged, and archived with the other merged changes. The version is raised by the release that holds it.
