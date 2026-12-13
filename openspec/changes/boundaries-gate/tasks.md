# Tasks: the boundaries gate

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the corresponding requirements of both spec deltas. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

This change is the first of three in one pull request on the branch `chore/module-boundaries-gate` (design "One pull request, three changes"). It has two phases of its own; the branch is not pushed by this change.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | `scripts/module-boundaries.ts`; files under `scripts/boundaries/`; new files `tests/scripts/boundaries-*.test.ts` and `tests/scripts/boundaries-report.test.ts`; files under `tests/helpers/` whose name starts with `boundaries-`; `boundaries/recorded.txt` and files under `boundaries/baseline/`; `package.json` (the two script lines), `.github/workflows/ci.yml`, `.githooks/pre-commit` and `CLAUDE.md`, each exactly as design Decision 9 states | `openspec/changes/boundaries-gate/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/boundaries-gate/` to `openspec/changes/archive/<date>-boundaries-gate/` and the new file `openspec/specs/boundaries-gate/spec.md`, plus the update of `openspec/specs/module-boundaries/spec.md` by the archive command |

Nothing else changes in any phase: no file under `src/`, `docs/`, `hooks/`, `plugins/` or `skills/`, no other file under `.github/`, not `CHANGELOG.md`, no manifest and no version. The procedure after CI, timing files included, is in the `tasks.md` of the change `cycle-report`.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, both spec deltas, `CLAUDE.md`, `openspec/project.md`, `docs/module-conventions.md` and `docs/module-catalogue.json`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. Nothing is pushed.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog line.
4. Fixed by the design and not to be changed: the paths and the line formats of design Decisions 1 and 2; the forms, arguments, finding classes, output lines and exit codes of Decisions 4 to 6; the report keys of Decision 8; the edits of Decision 9. Left to the implementation: file and function names under `scripts/boundaries/`, how git blobs are read under Decision 10, the wording of the detail of a finding, the organisation of the tests.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: `docs/module-catalogue.json` does not exist or does not have the shape of design "Context" item 5; a name the design relies on (`collectBreaches`, `partitionUnit`, `BoundaryPolicy`, `runModuleBoundaries`, `writeBoundariesTree`, `tempDirs`) does not exist or behaves differently; `bun run boundaries:report` reports an extraction error on the real tree; or a file at a deliverable path exists and is not work of this change. Do not stop for a number: every count and timing of design "Context" and Decision 8 goes stale and is measured again and recorded, old and new. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Probes. Every check that needs a breach, a wrong baseline, a wrong catalogue or a base uses a tree in a directory from `tempDirs()`. No check edits a tracked file to see a test or the gate fail, none creates a file under `src/`, and none uses a command that restores or discards files. The one deletion this list prescribes is that of the branch's own new directory `boundaries/` in design Decision 9 item 6.
7. Written for Windows from the start (design Decision 10).
8. During a section run only the test files of this program (`bun test tests/scripts/boundaries-*`). The whole gate runs once, in section 6.

## 0. Preconditions

- [ ] 0.1 Confirm that `module-graph-report` is archived and read `openspec/specs/module-boundaries/spec.md`. Read `openspec/project.md`, `CLAUDE.md` (the sections "Module conventions" and "Windows test shards" in full), `docs/module-conventions.md` (the sections "Status and reach", "Vocabulary" and "The baseline"), then this change's artifacts, then `scripts/module-boundaries.ts` and the files under `scripts/boundaries/`.
- [ ] 0.2 Run `bun install --frozen-lockfile`. `docs/module-catalogue.json` exists and parses, and has modules of the layer `host`. The paths `boundaries/` and `openspec/specs/boundaries-gate/` are absent, or hold partial work of this change (keep it and go on from the first open box). Anything else at those paths is a conflict: stop.
- [ ] 0.3 Run `bun run boundaries:report -- --json` and record `breaches`, `errors` and the elapsed time of the text form. `errors` is 0, or rule 5 applies.
- [ ] 0.4 Run `bun test tests/scripts/boundaries-*` and record the counts.

## 1. The policy from the catalogue (design Decision 3; spec "Host code is decided by the module catalogue")

- [ ] 1.1 Test first: the cases 16 to 18 of design Decision 12, as far as they concern the policy and the breach records. See them fail.
- [ ] 1.2 Give `TREE_1`, `TREE_2` and the inline extraction-error tree in `tests/scripts/boundaries-report.test.ts` a `docs/module-catalogue.json` containing `{"modules":[]}`. Build the policy from the catalogue and use it in the report form in place of the empty policy. Verified by 1.1.

## 2. The files (design Decisions 1 and 2; spec "The baseline is tracked data, one file per unit", "The same result on every platform")

- [ ] 2.1 Test first: reading and writing of `recorded.txt` and of baseline files, the canonical form, the mapping between a unit name and a file path with the inputs of cases 22 and 25, including path-only filing without a live graph, and the carriage returns of case 24. See them fail.
- [ ] 2.2 Write the code that reads and writes these files. Verified by 2.1.

## 3. The gate and the update without a base (design Decisions 5 and 6; spec "A breach without an entry fails the gate", "A stale entry fails the gate", "The update only removes")

- [ ] 3.1 Test first: cases 1 to 9, 18, 18a, 21 and 25. See them fail.
- [ ] 3.2 Add the forms `--check` and `--update` to `scripts/module-boundaries.ts`, with the findings, the output and the exit codes of the design. Verified by 3.1.

## 4. The base (design Decisions 4 and 7; spec "The baseline never grows against a base", "An entry follows a moved file")

- [ ] 4.1 Test first: cases 10 to 15, 19, 20 and 26 to 29, including a split that attempts to spend one entry twice. See them fail.
- [ ] 4.2 Add `--base` to both forms. Verified by 4.1.

## 5. The report, the shared files and the first baseline (design Decisions 8 and 9; spec "The gate runs in CI and before a commit", "The report states the progress of the baseline")

- [ ] 5.1 Test first: case 23, and the changed expectations of `tests/scripts/boundaries-report.test.ts` for `schema` 2 in text and JSON. Verify that both fixture trees and the extraction-error case use the minimal catalogue from 1.2 and still exercise their original exit codes. See them fail, then add the two report keys.
- [ ] 5.2 Make the four edits of design Decision 9 items 1 to 4, each exactly as written.
- [ ] 5.3 Make the first baseline: `bun run boundaries:update`. Then `bun run boundaries:check -- --base origin/main` exits with code 0 and prints `boundaries: ok`, and a second `bun run boundaries:update` changes no file (`git status --short --untracked-files=all` is the same before and after it).
- [ ] 5.4 Read the baseline as data: `bun run boundaries:report -- --json` gives under `baseline` the numbers of files and entries; compare them with design Decision 8 and record each difference, old and new. Start with the two largest files and check up to ten entries of each rule that has entries against the source by hand: each names a breach that is there.
- [ ] 5.5 Record the elapsed time of `bun run boundaries:check -- --base origin/main`, three runs, against the ten seconds of design Decision 11.

## 6. The gate of the repository

- [ ] 6.1 `bun test tests/scripts/boundaries-*`: no new failure against 0.4, and every case of design Decision 12 exists.
- [ ] 6.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 6.3 `wc -l` of every file this change created or changed under `scripts/`: each below 700.
- [ ] 6.4 `git status --short --untracked-files=all` lists only paths the implementation phase may change.

## 7. Summary and commit

- [ ] 7.1 Write the summary for the pull request text: the files and their line counts; the numbers of 0.3, 5.4 and 5.5; the result of each check of sections 5 and 6; every figure of the design that drifted, old and new; every deviation from `design.md` with its reason.
- [ ] 7.2 Commit the implementation on the branch.

## 8. Archive (same pull request)

- [ ] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive boundaries-gate --yes`. It moves this directory to `openspec/changes/archive/<date>-boundaries-gate/` and writes `openspec/specs/boundaries-gate/spec.md`.
- [ ] 8.2 After the command: `openspec validate boundaries-gate --type spec --strict` and `openspec validate module-boundaries --type spec --strict` both pass, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch. Do not push: go on with the change `declared-modules`.

## After CI

This change has no procedure of its own after CI. The one procedure of the pull request is the last section of the `tasks.md` of `cycle-report`.
