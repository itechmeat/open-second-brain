# Tasks: verification toolchain

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `chore/relocation-and-verification-tools`. The same branch and pull request carry the change `relocation-tool`, which has its own task list and its own deliverables; the two share only `CLAUDE.md`, where each adds text to a different section.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | the files of design Decision 1; and the shared files of design Decision 9, each only as stated there: `package.json`, `bun.lock`, `.github/workflows/ci.yml`, `CLAUDE.md`, `docs/README.md` | `openspec/changes/verification-toolchain/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/verification-toolchain/` to `openspec/changes/archive/<date>-verification-toolchain/` and the new file `openspec/specs/verification-toolchain/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `.githooks/`, `hooks/`, `plugins/` or `skills/`, no other file under `docs/` or `.github/`, and not `CHANGELOG.md`, `package-files.txt`, `tsconfig.json` or any manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The branch is pushed and the pull request opened once, when neither `openspec/changes/verification-toolchain/` nor `openspec/changes/relocation-tool/` exists any more, so that the pull request holds both archived changes from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes in documents (the pinned identifier of an action in the workflow file is the one exception, as in every other job). The rules page and the `README.md` name nobody who performs the work. No version bump and no changelog entry (design Decision 9).
4. Fixed by the design and not to be changed: the paths of Decision 1, the three checks of the sample and their expected words, the keys of `checks.json` and its refusals, the command and its options, the three result words and their classification, the exit codes, the self-test, the exact versions of Decision 9. Free: the decomposition into files and functions, the wording of the rules page within the content Decision 8 lists, the names of helpers and of test cases.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: the pinned Quint does not start under the Bun of CI or of the local machine; the three checks of the sample cannot be brought to their expected words with the pinned versions; `bun run pack:check` reports a path under `verification/`; or a file at a deliverable path exists and is not work of this change. Do not stop for a number or a wording: a version, size, timing or output line of design "Context" that differs is re-measured, recorded old and new, and the constants of the runner follow what the pinned version prints. A newer version of a tool on the registry is no reason to change the pin. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Safety. A negative control never edits a tracked file: the bad model is a separate module, the self-test works on a copy in a temporary directory, and the seeded fault of the property sample is a parameter of a file under `tests/`. No check edits a tracked file to see a test fail, and none uses a command that restores or discards files. Every model and every test uses invented data.
7. Written for Windows from the start (design Decision 9 item 5). No test starts Quint, Java or a download.
8. During a section run only the test files of this change. The whole gate runs once, in section 6.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the section "Windows test shards" in full), the jobs `validate-static` and `mcp-shared-mode` of `.github/workflows/ci.yml`, `tests/helpers/temp-dir.ts`, then this change's artifacts.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Each deliverable path of design Decision 1 is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [ ] 0.3 Run `java -version` and record it; the local model check needs 17 or newer. Without it, sections 2 and 5.1 cannot be done locally: stop and say so.

## 1. Pinned tools (design Decision 9 item 1; spec "Verification material lives outside the published package")

- [ ] 1.1 Add the two development dependencies and the package script exactly as design Decision 9 item 1 gives them, and run `bun install`. `git diff --stat` shows `package.json` and `bun.lock` only.
- [ ] 1.2 `bun node_modules/.bin/quint --version` prints the pinned version. `bun run pack:check` passes and `git status --short package-files.txt` prints nothing.

## 2. The sample model (design Decision 2; spec "The sample model has an invariant, a negative control and a witness")

- [ ] 2.1 Create `verification/sample/model.qnt`, `controls.qnt` and `checks.json`. With `QUINT_HOME` pointing into a temporary directory, run `quint typecheck` on both model files and the three `quint verify` commands of design Context item 3 by hand, and record for each the exit code and the last three lines of output beside the table of Context item 4.
- [ ] 2.2 Create `verification/README.md` (design Decision 1).

## 3. The runner (design Decisions 3 to 6; spec "Every check ends in exactly one result word", "The run succeeds only when every check has its expected word", "An invariant without a negative control and a witness is refused", "The CI job is proven able to fail", "The same tests on every platform")

- [ ] 3.1 Test first: the cases of design Decision 6 for the classification, with the output recorded in 2.1 as strings in the test file. Run and see them fail.
- [ ] 3.2 Test first: the cases of design Decision 6 for the list refusals, the expected words, the exit codes and the self-test, with a stand-in for the checker and lists written into directories from `tempDirs()`. Run and see them fail.
- [ ] 3.3 Write `scripts/verify-models.ts` and its helpers. Verified by 3.1 and 3.2.
- [ ] 3.4 `grep -rn "quint\b" tests/scripts/verify-models*.test.ts` shows no call that starts the real checker: every run goes through the stand-in.

## 4. The property sample and the documents (design Decisions 7 and 8; spec "The property library is proven with a seeded fault", "The rules of protocol verification are a tracked page")

- [ ] 4.1 Test first: `tests/verification/sample/claim-properties.test.ts` with the three cases of design Decision 7; see them fail because `claim.ts` does not exist; then write `tests/verification/sample/claim.ts`.
- [ ] 4.2 Write `docs/verification.md` with the twelve rules of design Decision 8, and add its line to `docs/README.md`. `wc -l docs/verification.md` prints at most 120, and `bun run link-ratchet:check` passes. Read the page and `verification/README.md` once against the last paragraph of design Decision 8: every sentence states what holds for a model, a property, a trace or a result, and none says who does the work.
- [ ] 4.3 Add the section of design Decision 9 item 3 to `CLAUDE.md`. `git diff CLAUDE.md` shows added lines only, apart from lines the change `relocation-tool` added to another section.

## 5. The real run and the CI job (design Decisions 4, 5 and 9; spec "The CI job is proven able to fail")

- [ ] 5.1 With `QUINT_HOME` pointing into a temporary directory: `bun run verify:models` exits with 0 and prints `PASS`, `FAIL`, `FAIL` for the three checks; `bun run verify:models --self-test` exits with 0. Then, as the proof that the real run can fail, copy `verification/` into a temporary directory, change `guarded = true` to `guarded = false` in the copy of `model.qnt`, run `bun run verify:models --root <copy>` and record that it exits with 1 and reports `one-holder` as `FAIL`. The tracked files are not touched.
- [ ] 5.2 Add the job `verification` to `.github/workflows/ci.yml` as design Decision 9 item 2 states. `git diff .github/workflows/ci.yml` shows added lines only, in one block. Run the tests that read the workflow file, `bun test tests/scripts/ci-scope.test.ts tests/scripts/ci-validate-shards.test.ts`.
- [ ] 5.3 Record the three run times of `bun test tests/scripts/verify-models*.test.ts tests/verification` against the 5 seconds of design Decision 9.

## 6. The gate

- [ ] 6.1 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 6.2 `git status --short --untracked-files=all` lists exactly: the files of design Decision 1, the five shared files of design Decision 9, files under `openspec/changes/verification-toolchain/`, and, when the change `relocation-tool` was worked in the same tree, paths its own task list names. No path under `.quint` or another download directory is listed.

## 7. Summary and commit

- [ ] 7.1 Write the summary for the pull request text: the files and their line counts; the versions of Quint, Apalache, fast-check and Java used; the records of 2.1 and 5.1; the run times of 5.3; the result of each check of section 6; every figure or output line of "Context" that drifted, old and new; every deviation from `design.md` with its reason.
- [ ] 7.2 Commit the implementation on the branch.

## 8. Archive (same pull request)

- [ ] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive verification-toolchain --yes`. It moves this directory to `openspec/changes/archive/<date>-verification-toolchain/` and writes `openspec/specs/verification-toolchain/spec.md`.
- [ ] 8.2 After the command: `openspec validate verification-toolchain --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`, apart from uncommitted work of `relocation-tool`. Commit the archive on the branch. Push and open the pull request only under rule 2.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the job `verification` of the pull request. It passes only with the three expected words and a successful self-test. If it fails because the checker does not start under the Bun of CI or the download fails, record the output; a failed download is run again once by hand, and a checker that does not start is the stop condition of rule 5.
2. Read the Windows shards for the new test files `tests/scripts/verify-models*.test.ts` and `tests/verification/sample/claim-properties.test.ts`. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
