# Tasks: relocation tool

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `chore/relocation-and-verification-tools`. The same branch and pull request carry the change `verification-toolchain`, which has its own task list and its own deliverables; the two share no file.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | `scripts/relocate.ts`, files under `scripts/relocation/`, `tests/scripts/relocation-*.test.ts`, `tests/helpers/relocation-tree.ts`, and the one paragraph in `CLAUDE.md` of design Decision 9 | `openspec/changes/relocation-tool/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/relocation-tool/` to `openspec/changes/archive/<date>-relocation-tool/` and the new file `openspec/specs/relocation-tool/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `docs/`, `.githooks/`, `hooks/`, `plugins/`, `skills/` or `scripts/boundaries/`, no other file under `.github/`, and not `package.json`, `CHANGELOG.md` or any manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md`, `docs/module-conventions.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The branch is pushed and the pull request opened once, when neither `openspec/changes/relocation-tool/` nor `openspec/changes/verification-toolchain/` exists any more, so that the pull request holds both archived changes from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 9).
4. Fixed by the design and not to be changed: the command names and options, the exit codes, the keys of the report, the plan format, the reason codes, the exact bytes of a shim, the reference set and its exclusions, and the two reference forms. Free: the decomposition into files and functions, the algorithms, the names of helpers and of test cases.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: a function the design relies on does not exist or behaves differently (`buildGraph`, `exactFileExists`, `unitOf`, `writeBoundariesTree`, `tempDirs`); rule R2 of `docs/module-conventions.md` no longer gives the shim form of design "Context" item 1; or a file at a deliverable path exists and is not work of this change. Do not stop for a number: every count of design "Context" goes stale and is re-measured and recorded, old and new. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Safety. No test and no check of this list writes into the working tree: every tree that is moved, rewritten or broken on purpose is written from strings into a directory from `tempDirs()`. The real tree is only read, and only by the dry-run case of design Decision 8 item 4. No check edits a tracked file to see a test fail, and none uses a command that restores or discards files.
7. Written for Windows from the start (design Decision 9 item 3): forward slashes in every path that is compared or printed, exact-string matching through directory listings, files handled as bytes, temporary paths built with `node:path` and converted before comparison.
8. During a section run only the test files of this change. The whole gate runs once, in section 6.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the sections "Module conventions" and "Windows test shards" in full), `docs/module-conventions.md` (the sections "Vocabulary", "The baseline", "Layout", "The door" and "Relocation"), `scripts/boundaries/graph.ts`, `resolve.ts`, `units.ts` and `types.ts`, `tests/helpers/boundaries-tree.ts`, `tests/helpers/temp-dir.ts`, then this change's artifacts.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Each deliverable path is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [ ] 0.3 Run the three commands of design "Context" items 3 to 5 and record their output beside the figures given there.
- [ ] 0.4 Run `bun test tests/scripts --timeout 60000` and record the counts.

## 1. The plan and its validation (design Decisions 2, 3 and 7; spec "A move plan drives three separate commands", "What the shim procedure excludes is refused with a reason", "Overlapping plans are refused")

- [ ] 1.1 Test first: `tests/helpers/relocation-tree.ts` (fixture trees from strings, built on `writeBoundariesTree`) and a test file with one case per way a plan is `plan-invalid`, one case per state of Decision 2, and, for every code of Decision 3 except `overlap`, `not-moved` and `still-imported`, a tree that triggers it and a neighbouring tree that does not (for `path-sensitive`: the words inside a comment and inside a string; for `entry`: a path that only starts like the one in `package.json`; for `door`: an `index.ts` in a unit without `module.json`; for `missing`: a name that differs by letter case). Run and see the cases fail.
- [ ] 1.2 Write the plan reader, the state detection and the refusals. Add the case for `ENTRY_FILES` on the real tree (every listed path exists). Verified by 1.1.

## 2. `move` (design Decision 4; spec "The first step moves the file and leaves the exact shim", "The first step updates references that are not imports")

- [ ] 2.1 Test first: the exact bytes of the shim with and without a default export; a file that moves up, one that moves down, and two that import each other and move together; an existing shim that is retargeted; an importer in `src/` and one in `tests/` that stay byte for byte unchanged; a moved file with carriage returns that keeps them. Run and see them fail.
- [ ] 2.2 Test first: both reference forms, each with a match and the near misses of design Decision 8 item 3; a mock argument as a literal, as a `const` of the same file and as a computed value (listed in `notes`, not rewritten); one file of every excluded location, unchanged; `followUp` for each of its conditions. Run and see them fail.
- [ ] 2.3 Write `move`. Verified by 2.1 and 2.2.

## 3. `rewrite` and `remove` (design Decisions 5 and 6; spec "The second step rewrites every importer", "The third step removes a shim nothing imports")

- [ ] 3.1 Test first: one importer per form of an import edge (import, side effect, re-export, dynamic import, type import), in `src/` and in `tests/`; the door case and the inner-path case with its note; a test importer of a declared module, which gets the new path; `not-moved`. Then `remove` with no importer, and with one importer left (`still-imported`, shim still present). Run and see them fail.
- [ ] 3.2 Write `rewrite` and `remove`. Verified by 3.1.

## 4. Overlap, idempotence, dry run (design Decisions 7 and 8; spec "Overlapping plans are refused", "Every command is idempotent and resumable", "A dry run writes nothing")

- [ ] 4.1 Test first: overlap by a shared old path, by a shared new path and by a shared edited document; no overlap with a plan whose step is applied; each command run twice with a byte comparison of the whole fixture tree; a `move` resumed from a tree in which only the new file was written; for each command a dry run whose report equals the real one apart from `dryRun` and after which the fixture tree is unchanged. Run and see them fail.
- [ ] 4.2 Write the overlap check, `check` and the dry-run option. Verified by 4.1.
- [ ] 4.3 Add the real-tree case of design Decision 8 item 4 and the one case that starts the script as a process on a fixture tree and asserts the three exit codes.

## 5. Self-check against the spec

- [ ] 5.1 `git status --short --untracked-files=all` shows no path under `src/` and none under `scripts/boundaries/`.
- [ ] 5.2 `wc -l scripts/relocate.ts scripts/relocation/*.ts tests/scripts/relocation-*.test.ts tests/helpers/relocation-tree.ts`: every file below 700.
- [ ] 5.3 Run `bun test tests/scripts/relocation-*.test.ts` three times and record the largest run time it prints, against the 10 seconds of design Decision 9.
- [ ] 5.4 Add the paragraph of design Decision 9 item 1 to `CLAUDE.md`. `git diff CLAUDE.md` shows added lines only, all inside the section "Module conventions".
- [ ] 5.5 `bun run catalog:check` and `bun run pack:check` pass with no change to `docs/catalog/` or `package-files.txt`.

## 6. The gate

- [ ] 6.1 `bun test tests/scripts --timeout 60000`: no new failure against 0.4.
- [ ] 6.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run link-ratchet:check`.
- [ ] 6.3 `git status --short --untracked-files=all` lists exactly: the deliverables of the table above, files under `openspec/changes/relocation-tool/`, and, when the change `verification-toolchain` was worked in the same tree, paths its own task list names.

## 7. Summary and commit

- [ ] 7.1 Write the summary for the pull request text: the files and their line counts; the outputs of 0.3 beside the figures of the design; the largest run time of 5.3; the source file the real-tree case picked; the result of each check of sections 5 and 6; every deviation from `design.md` with its reason.
- [ ] 7.2 Commit the implementation on the branch.

## 8. Archive (same pull request)

- [ ] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive relocation-tool --yes`. It moves this directory to `openspec/changes/archive/<date>-relocation-tool/` and writes `openspec/specs/relocation-tool/spec.md`.
- [ ] 8.2 After the command: `openspec validate relocation-tool --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`, apart from uncommitted work of `verification-toolchain`. Commit the archive on the branch. Push and open the pull request only under rule 2.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for the new test files `tests/scripts/relocation-*.test.ts`. A case that fails on Windows only is a defect of the tool under design Decision 9 item 3 and is fixed in the tool, never skipped for the platform.
2. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
