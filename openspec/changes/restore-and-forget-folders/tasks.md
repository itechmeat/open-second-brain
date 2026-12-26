# Tasks

Slices 1, 2 and 5 can be built side by side. 3 needs 2. 4 needs 1 and 3. Every check stands and is seen to fail before the code it holds.

## 1. Restore a rule

- [x] 1.1 The model first: `verification/rule-lifecycle/`: the row `restoreMatches` with control, witness, traces and fault; the restore as an owner's write in `retiredStays`, `ownerWins` and `stateAsOne`; the schedules and the adapter under `tests/verification/rule-lifecycle/`.
- [x] 1.2 Test first, beside the tests of the pass's retirements: an old use and a new confirmation, a confirmation repeated by the owner, no confirmation, a pinned rule; the property of the window. Then the one line in `src/core/dream/dream-plan-retires.ts`.
- [x] 1.3 Test first: `tests/core/brain/rule-restore.test.ts`: every row of the classes with its counterpart, the hash, a retirement that changed between two rules, a stopped run, who the words belong to, a private rule, a restored trial, a window made longer, a late use that broke the rule, a rule made private later, who may remove it afterwards, a part of the store that cannot be read, a machine without the store.
- [x] 1.4 `src/core/dream/restore-plan.ts` (new: classes, plan, hash, apply) and `src/core/rules/restore.ts` (new: the write of one rule), their groups in the doors, the door tests of both, its row in the census of the owner's authority.
- [x] 1.5 Test first, then the check in `src/core/brain/doctor/`, its exit and its place in the run.
- [x] 1.6 `src/cli/brain/verbs/rules.ts`, `help-text.ts`, `src/cli/registrations/core/rules.ts`.

## 2. A forget is one write

- [x] 2.1 Test first: `tests/core/brain/source-cleanup-batch.test.ts`: the number of appends for 1, 2 and 200 entries, shared and private together, a failed append, an entry another process removed, a rule whose signal stays; the property that compares the batch with single removals. The present tests of the forget stay as they are.
- [x] 2.2 `src/core/sources/source-cleanup.ts`: build, append in steps, read back. The present builders are called, not copied.

## 3. A folder of sources

- [x] 3.1 The model first: `verification/source-purge/` with the row `purgeMatches`, control, witness, traces, fault; adapter and replay under `tests/verification/source-purge/`.
- [x] 3.2 Test first: `tests/core/brain/source-scope.test.ts`: the scenarios, every protection of the forget of one source once more for a folder, spellings of a path, a link with a heading, a bare name, summaries and entities, the entries of the manifest, `--include-originals`; the property of the scope.
- [x] 3.3 `src/core/sources/source-scope.ts` (new), `source-cleanup.ts`, `source-cleanup-reach.ts`: the scope, the plan and its hash.
- [x] 3.4 `src/cli/brain/verbs/forget-source.ts`, `help-text.ts`, `src/cli/registrations/core/sources.ts`; the census of destructive places. A test holds that `brain_delete_by_source` takes no folder.

## 4. The owner's table, records and acceptance

- [x] 4.1 Test first: the present tests of the owner's commands with the two new rows, in the program and in the hook. Then `OWNER_VERBS` in `src/core/store/constants.ts` and the table in `docs/cli-reference.md`.
- [x] 4.2 `docs/brain-store.md`, `docs/how-it-works.md`, `docs/dream.md`, `docs/updating.md`, `docs/modules/core/rules.md`; the present features of the catalog get their commands and `INDEX.md` stays within its limit; the changelog and the generated files.
- [x] 4.3 In a scratch home with two scratch devices: a rule retired, a late use synchronised, preview, apply, the next pass; a folder with 200 entries, preview, a write in between, the refusal, a new preview, the confirmation, a restart. The load tests pass with their present pins.

## 5. Three smaller faults

- [x] 5.1 Test first, then the file writers of the store and the refusal of a freeze: what the administrator creates is the owner's. By hand with real rights on a scratch brain, before and after.
- [x] 5.2 Test first, then `src/core/brain/notes/lifecycle.ts` and `src/core/sources/source-cleanup-reach.ts`: a note, an original and a derived page with a private part below local reach.
- [x] 5.3 Test first, then `src/core/sources/provenance/reach-read.ts` and `src/mcp/brain/reach-readable.ts`: a page behind a link, for the reader and for the sender.
