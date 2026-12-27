# Tasks

Slices 1, 2 and 3 can be built side by side: they share no source file but the help text of the command line. 4 needs all three.

## 1. A merge names what it would lose (side by side with 2 and 3)

- [x] 1.1 Test first: `tests/core/brain/merge-details.test.ts`: the pairs of the scenarios, the accepted refusals ("one line" and "1 line"), accented text; a property over generated texts: a kept text that holds all details in another order, case and separator is accepted, one with any single detail removed is refused with exactly that detail.
- [x] 1.2 The reader in `src/core/rules/merge.ts`, pure: a file of its own would add a load to every command that loads the merge.
- [x] 1.3 Test first: in `tests/core/brain/merge.test.ts`, `tests/cli/brain-merge.test.ts` and the hygiene apply: refusal before any write (the store's files are the same bytes), dry run, `--force` alone, `--drop-details` with its log event, a caller below local reach (the fixed answer, with the flag too).
- [x] 1.4 `src/core/rules/merge.ts`, `src/cli/brain/verbs/merge.ts`, `src/cli/brain/help-text.ts`. `src/core/upkeep/hygiene/apply.ts` needs no edit; a test holds that.
- [x] 1.5 A seeded fault for the property (the names are not compared). The replay of `verification/rule-lifecycle` runs unchanged.

## 2. Entities held apart (side by side with 1 and 3)

- [x] 2.1 Test first: `tests/core/brain/entities/not-same.test.ts`: record, repeat, undo, order, one private side, both private, an unknown id in the list, a page an older version updated.
- [x] 2.2 `types.ts` and `index-builder.ts` read the field; `heldApart` in the latter answers; `src/core/claims/entities/not-same.ts` (new) writes and takes back through the locked writer, and is imported by neither; `src/core/claims/open.ts` and the places that hand the operations to doctor.
- [x] 2.3 Test first: a property over generated registries, records and merges: the nominations equal those without records minus the pairs held apart; a seeded fault (the order of the pair counts).
- [x] 2.4 `semantic-dedup.ts`, `src/core/brain/doctor/entity-checks.ts`, the advice in `exits.ts`. `entity-alias-verdicts.ts` reuses the candidates and needs no edit.
- [x] 2.5 Test first, then `page-merge.ts`: refusal of the pair with and without `--force`, the pairs of the absorbed entity recorded for the survivor before the merge, each page under its own privacy; the plan and its hash show them.
- [x] 2.6 `src/cli/brain/verbs/entity.ts`, `help-text.ts`; `tests/cli/brain-entity.test.ts`.

## 3. A late answer meets its source again (side by side with 1 and 2)

- [x] 3.1 The model first: `verification/dream-queue/` with the row `applyFresh`, its control (no recheck), its witness, traces and `source-packet.md`; the adapter and replay under `tests/verification/dream-queue/`. Record its time.
- [x] 3.2 Test first: in `tests/core/brain/dream-queue/` (beside `rollup-producer.test.ts`): the scenarios of `dream-late-answers`, with the source removed, retired, made private and unreadable. The present tests of a source made private after the acceptance stay as they are.
- [x] 3.3 `src/core/dream/queue/queue.ts`: the recheck of the step (not the entry point, which takes the lock) in `applyAccepted` before `apply`, inside the handling of one item's failure, with the state folded again after it closed or replaced an item; `skipped` in the result. `operations.ts`: the trait. `src/core/board/board-questions-operations.ts`, `board-candidates-operation.ts`: declare it.
- [x] 3.4 Test first, then `src/core/dream/queue/rollup-work.ts`: the upper rung without cancelled items, and the answer that the input cannot be read when a part of the store cannot.
- [x] 3.5 `src/core/dream/queue/pass.ts`, `src/core/dream/dream-types.ts`, `src/cli/brain/verbs/dream.ts`: the count.
- [x] 3.6 A property over orders of accept, remove, retire, make private, pass and crash: no note is written with a word of a source that was gone when the pass began, and none stays shared once a pass has applied it with a private source.

## 4. Records and acceptance

- [x] 4.1 `docs/cli-reference.md`, `docs/how-it-works.md`, `docs/dream.md`, `docs/modules/core/rules.md`, `claims.md`, `dream.md`; the present features in `docs/catalog/consolidation.json` and `knowledge.json` get a line each, no new feature; `bun run catalog:build` and `catalog:check`, `INDEX.md` within 22000 bytes.
- [x] 4.2 `CHANGELOG.md` under Unreleased, `package-files.txt`, `boundaries/`, `openclaw/index.js` generated, the door tests of rules, claims and dream.
- [x] 4.3 In a scratch home with a scratch store: the three faults of the proposal, before and after. The load tests of hooks, rules, claims, dream and doctor pass with their present pins.

