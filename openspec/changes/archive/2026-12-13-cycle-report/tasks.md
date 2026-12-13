# Tasks: cycle report and cut list

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

This change is the third of three in one pull request on the branch `chore/module-boundaries-gate`. It starts after `boundaries-gate` and `declared-modules` are implemented and archived on the branch, and it ends with the push and the pull request.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 6 | `scripts/module-boundaries.ts`; files under `scripts/boundaries/`; new files `tests/scripts/boundaries-*.test.ts`, the test files the two earlier changes added, and `tests/scripts/boundaries-report.test.ts`; files under `tests/helpers/` whose name starts with `boundaries-`; `boundaries/cycle-cuts.jsonl` and `boundaries/recorded.txt`; `package.json` (one script line) and `CLAUDE.md`, exactly as design Decision 7 states | `openspec/changes/cycle-report/tasks.md` (ticks) and `review.md` |
| Archive | 7 | none | the move of `openspec/changes/cycle-report/` to `openspec/changes/archive/<date>-cycle-report/` and the new file `openspec/specs/cycle-report/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there; files under `boundaries/`, only as that section says | none |

Nothing else changes in any phase: no file under `src/`, `docs/`, `hooks/`, `plugins/` or `skills/`, no other file under `.github/`, not `.githooks/pre-commit`, `CHANGELOG.md`, no manifest and no version.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, the archived design of `boundaries-gate` (under `openspec/changes/archive/`, in the directory whose name ends in `boundaries-gate`), `CLAUDE.md`, `openspec/project.md` and `docs/module-catalogue.json`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The archive is committed before the branch is pushed, so the pull request holds the three archived changes and the three new specs from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog line.
4. Fixed by the design and not to be changed: the two rules of design Decision 2; the keys of the JSON form; the path, the line format and the order of the cut list; the findings of Decision 5; the report key; the edits of Decision 7. Left to the implementation: file and function names, the layout of the text form, the wording of the detail of a finding, the organisation of the tests.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: the two earlier changes are not on the branch (`openspec/specs/boundaries-gate/spec.md` or `openspec/specs/declared-modules/spec.md` is missing); a name the design relies on (`fileCycles`, `unitCycles`, `stronglyConnected`, `EDGE_SETS`) does not exist or behaves differently; or a file at a deliverable path exists and is not work of this pull request. Do not stop for a number: every count of design "Context" and Decision 6 goes stale and is measured again and recorded, old and new. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Probes. Every cycle, catalogue, list and base of every check lives in a tree in a directory from `tempDirs()`. No check edits a tracked file to see a test or the gate fail, none creates a file under `src/`, and none uses a command that restores or discards files.
7. Written for Windows from the start: the Windows decision of `boundaries-gate` holds for the cut list as for the baseline files.
8. During a section run only the test files of this program (`bun test tests/scripts/boundaries-*`). The whole gate runs once, in section 5.

## 0. Preconditions

- [x] 0.1 Read this change's artifacts, then the archived designs of `boundaries-gate` and `declared-modules`, then `scripts/boundaries/cycles.ts`.
- [x] 0.2 `openspec/specs/boundaries-gate/spec.md` and `openspec/specs/declared-modules/spec.md` exist, and `bun run boundaries:check -- --base HEAD` exits with code 0. `boundaries/cycle-cuts.jsonl` and `openspec/specs/cycle-report/` are absent, or this change is partly done (go on from the first open box).
- [x] 0.3 Run `bun test tests/scripts/boundaries-*` and record the counts.

## 1. Proposals (design Decisions 1 and 2; spec "Proposals follow the planned order and the kinds of an edge", "Proposals do not depend on how cycles are found")

- [x] 1.1 Test first: the starting tree T of design Decision 8 and the proposals of cases 1 to 3, 13 and 14, at the level of the function that computes them. See them fail.
- [x] 1.2 Compute the planned module of a file, the module cycles and the proposals. Verified by 1.1.

## 2. The form (design Decision 3; spec "The members of every cycle are printed")

- [x] 2.1 Test first: case 1 through `runModuleBoundaries`, the exit codes of cases 15 and 16, and two runs with the same bytes. See them fail.
- [x] 2.2 Add the form `--cycles` and the line of `package.json`. Verified by 2.1.

## 3. The list, the gate and the update (design Decisions 4 and 5; spec "The cut list is made once and only shrinks", "The gate holds every entry to the tree")

- [x] 3.1 Test first: cases 4 to 11, 14 and 17 to 20. See them fail.
- [x] 3.2 Add the cut list to the update and to the gate. Verified by 3.1.

## 4. The report, `CLAUDE.md` and the first list (design Decisions 6 and 7; spec "The report counts the cuts")

- [x] 4.1 Test first: case 12 and schema 4 expectations in earlier report fixtures. See them fail, then add the report key. Keep the separate cycles schema at 1. Extend earlier passing gate fixtures with the `cuts` recording and any initial proposals. Retain missing-line cases as failures.
- [x] 4.2 Add the paragraph of `CLAUDE.md`.
- [x] 4.3 Make the first list: `bun run boundaries:update -- --base HEAD`. It creates `boundaries/cycle-cuts.jsonl`, adds the line `cuts` and changes no baseline file. Then `bun run boundaries:check -- --base origin/main` exits with code 0, and a second update changes no file.
- [x] 4.4 Read the list as data: record the output of `bun run boundaries:cycles -- --json` for `moduleCycles`, `fileCycles`, `unassignedFiles`, `listed` and `unlisted`, and the `cuts` key of the report; compare with design "Context" items 3 and 4 and record each difference, old and new. `unlisted` is 0. Check up to ten entries of each level that has entries against the source by hand: the import is there, and for the `module` level the module of the importing file comes before the module of the target in `docs/module-catalogue.json`.
- [x] 4.5 Record the elapsed time of `bun run boundaries:check -- --base origin/main`, three runs, against the ten seconds of the gate.

## 5. The gate of the repository

- [x] 5.1 `bun test tests/scripts/boundaries-*`: no new failure against 0.3, and every case of design Decision 8 exists.
- [ ] 5.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [x] 5.3 `wc -l` of every file this change created or changed under `scripts/`: each below 700.
- [x] 5.4 `git status --short --untracked-files=all` lists only paths the implementation phase may change.

## 6. Summary and commit

- [x] 6.1 Write the summary for the pull request text, for the three changes together: what each added; the numbers recorded in the three task lists; the result of each check; every figure that drifted, old and new; every deviation from a design with its reason.
- [x] 6.2 Commit the implementation on the branch.

## 7. Archive (same pull request)

- [x] 7.1 Tick this box and 7.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive cycle-report --yes`. It moves this directory to `openspec/changes/archive/<date>-cycle-report/` and writes `openspec/specs/cycle-report/spec.md`.
- [x] 7.2 After the command: `openspec validate cycle-report --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch. Then bring the branch onto the current `main` as section "After CI" item 1 says, push it and open the pull request with the summary.

## After CI (same pull request, for the three changes; a procedure without boxes, because the archived list holds none that is open)

1. Whenever the branch is brought onto a newer `main`, before the first push included: resolve `package.json`, `.github/workflows/ci.yml`, `.githooks/pre-commit` and `CLAUDE.md` by keeping the edits of both sides. Then, because `main` may have gained or lost breaches and imports, make the first recording again as the designs allow while the base holds no `boundaries/recorded.txt`: delete the directory `boundaries/` of the branch, run `bun run boundaries:update`, run `bun run boundaries:check -- --base origin/main` and see exit code 0, and commit the result.
2. Read the Linux job `validate` of the pull request. The step "Module boundaries" passes. If it fails with `grown` findings although item 1 was done, the checked-out commit is not the merge commit the design assumes: record what the base was and stop.
3. Read the Windows shards for the test files this pull request added (`tests/scripts/boundaries-*.test.ts`). For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept. If no file is above 5000 milliseconds, no timing file changes.
4. `.github/linux-test-timings.json` is not changed by this pull request.
