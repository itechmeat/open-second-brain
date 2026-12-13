# Tasks: verification toolchain

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

Write and run each failing test before adding the corresponding behaviour.
The process check in 3.4 runs after 4.1 when both test groups exist.

## Phases and what each may change

The branch `chore/relocation-and-verification-tools` carries `relocation-tool`, `verification-toolchain` and `store-compat-baseline` in one pull request. The three edits to `CLAUDE.md` belong to “Module conventions”, “Verification” and “Stored data baseline” respectively. Preserve all three and any shared `.github/windows-test-timings.json` updates. The phase limits below apply only to this change.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | all files of Decisions 1 to 8 plus the following shared files from Decision 9, `package.json`, `bun.lock`, `.github/workflows/ci.yml`, `CLAUDE.md`, `docs/README.md` | `openspec/changes/verification-toolchain/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/verification-toolchain/` to `openspec/changes/archive/<date>-verification-toolchain/` and the new file `openspec/specs/verification-toolchain/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

For this change exclude files under `src/`, `.githooks/`, `hooks/`, `plugins/` or `skills/`, other files under `docs/` or `.github/`, and `CHANGELOG.md`, `package-files.txt`, `tsconfig.json` or any other manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md` and `openspec/project.md`.
2. Keep implementation and archive commits separate. Push and open the single pull request only after `relocation-tool`, `verification-toolchain` and `store-compat-baseline` have all been archived, including each resulting spec.
3. Use English only, spell “Open Second Brain” in full and omit exclamation marks and commit hashes from prose. No version bump or changelog entry.
4. Fixed by the design and not to be changed: the deliverable paths, the three checks of the sample and their expected words, the keys of `checks.json` and its refusals, the command and its options, the three result words and their classification, the exit codes, the self-test, the exact versions of Decision 9. Free: the decomposition into files and functions, the wording of the rules page within the content Decision 8 lists, the names of helpers and of test cases.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: the pinned Quint does not start under the Bun of CI or of the local machine; the three checks of the sample cannot be brought to their expected words with the pinned versions; `bun run pack:check` reports a path under `verification/`; or a file at a new, unshared deliverable path exists and is not work of this change. Do not stop for a number or a wording: a version, size, timing or output line of design "Context" that differs is re-measured, recorded old and new, and the constants of the runner follow what the pinned version prints. A newer version of a tool on the registry is no reason to change the pin. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Safety. A negative control never edits a tracked file: the bad model is a separate module, the self-test works on a copy in a temporary directory, and the seeded fault of the property sample is a parameter of a file under `tests/`. No check edits a tracked file to see a test fail, and none uses a command that restores or discards files. Every model and every test uses invented data.
7. Written for Windows from the start (design Decision 9 item 5). No test starts Quint, Java or a download.
8. During a section run only the test files of this change. The whole gate runs once, in section 6.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the section "Windows test shards" in full), the jobs `validate-static` and `mcp-shared-mode` of `.github/workflows/ci.yml`, `tests/helpers/temp-dir.ts`, then this change's artifacts.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Each new, unshared deliverable path of design Decisions 1 to 8 is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [ ] 0.3 Run `java -version` and record it; the local model check needs 17 or newer. Without it, sections 2 and 5.1 cannot be done locally: stop and say so.

## 1. Pinned tools (design Decision 9 item 1; spec "Verification material lives outside the published package")

- [ ] 1.1 First add the pin assertions in 1.2. Add the Decision 9 dependencies and script and run `bun install`. Check both files with `git diff --stat -- package.json bun.lock` independently of other edits.
- [ ] 1.2 Run `bun test tests/scripts/verify-models*.test.ts` against the actual `package.json`. Require both development pins to match `/^\d+\.\d+\.\d+$/` and the specified versions. Reject a range such as `^0.35.0` in a fixture. `bun node_modules/.bin/quint --version` must agree. Require `bun run pack:check` to pass and `git status --short package-files.txt` to print nothing.

## 2. The sample model (design Decision 2; spec "The sample model has an invariant, a negative control and a witness")

- [ ] 2.1 Create the three Decision 2 files. With temporary `QUINT_HOME`, run `bun node_modules/.bin/quint typecheck <file>` for each model and the Decision 4 verify command under Bun for each check with separate temporary ITF paths. Record status and diagnostics. Expect 0, 1, 1 with two named counterexamples. An unknown definition must never count as one.
- [ ] 2.2 Create `verification/README.md` (design Decision 1).

## 3. The runner (design Decisions 3 to 6; spec "Every check ends in exactly one result word", "The run succeeds only when every check has its expected word", "An invariant without a negative control and a witness is refused", "The CI job is proven able to fail", "The same tests on every platform")

- [ ] 3.1 Run `bun test tests/scripts/verify-models*.test.ts` for all Decision 6 recorded output cases. Require one-state violations to fail the checked property, empty traces and suffix collisions to be inconclusive, and ANSI escapes, split streams and CRLF to preserve the word.
- [ ] 3.2 With lists in `tempDirs()` and a stand-in checker, test every input rejection before any calls, isolated ITF paths and cleanup even on timeout. Assert every verdict and self-test combination of Decision 6. A failed invariant with an inconclusive witness or control must fail the self-test.
- [ ] 3.3 Write `scripts/verify-models.ts` and its helpers. Verified by 3.1 and 3.2.
- [ ] 3.4 `grep -nE 'spawn|execFile|child_process|Bun\.\$' tests/scripts/verify-models*.test.ts tests/verification/sample/*.ts` must print nothing (status 1). A process call or a missing test file fails this check. Run once both test groups exist.

## 4. The property sample and the documents (design Decisions 7 and 8; spec "The property library is proven with a seeded fault", "The rules of protocol verification are a tracked page")

- [ ] 4.1 Run `bun test tests/verification/sample/claim-properties.test.ts` for Decision 7 before and after adding `claim.ts`. The guarded property holds, the faulty one shrinks to two acquisitions by different workers, and a one-worker generator must miss the coverage threshold.
- [ ] 4.2 Check all twelve Decision 8 rules and the local instructions. `wc -l docs/verification.md` must show at most 120. Require `grep -Fq '(verification.md)' docs/README.md && test -f docs/verification.md` to exit 0. A missing link or target fails.
- [ ] 4.3 `git diff CLAUDE.md` must show the added “Verification” section. Allow the `relocation-tool` paragraph under “Module conventions” and the `store-compat-baseline` section “Stored data baseline”. Reject unrelated edits.

## 5. The real run and the CI job (design Decisions 4, 5 and 9; spec "The CI job is proven able to fail")

- [ ] 5.1 With `QUINT_HOME` pointing into a temporary directory: `bun run verify:models` exits with 0 and prints `PASS`, `FAIL`, `FAIL` for the three checks; `bun run verify:models --self-test` exits with 0. Then, as the proof that the real run can fail, copy `verification/` to `<copy>/verification/` under a temporary root, change `guarded = true` to `guarded = false` in the copied `sample/model.qnt`, run `bun run verify:models --root <copy>` and record that it exits with 1 and reports `one-holder` as `FAIL`. The tracked files are not touched.
- [ ] 5.2 First add the cache key assertion below. Add only the Decision 9 job. Check `git diff .github/workflows/ci.yml` for the single block, action pins, shared temporary cache, pipeline failure propagation and unconditional upload. Run `bun test tests/scripts/ci-scope.test.ts tests/scripts/ci-validate-shards.test.ts tests/scripts/verify-models*.test.ts`. The verification job cache key in `.github/workflows/ci.yml` must match exported `APALACHE_VERSION` in a `tests/scripts/verify-models*.test.ts` assertion. A fixture with a stale key must fail the same assertion.
- [ ] 5.3 Record the three run times of `bun test tests/scripts/verify-models*.test.ts tests/verification` against the 5 seconds of design Decision 9.
- [ ] 5.4 Run `wc -l scripts/verify-models.ts scripts/verification/*.ts tests/scripts/verify-models*.test.ts tests/verification/sample/*.ts`. Require every individual file below 700 lines. A file of exactly 700 fails.

## 6. The gate

- [ ] 6.1 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 6.2 Compare `git diff --name-only "$(git merge-base HEAD main)"` and `git status --short --untracked-files=all` with the combined deliverables, bookkeeping and archives of `relocation-tool`, `verification-toolchain` and `store-compat-baseline`. Allow their separate scripts, tests, documentation and shared edits. Fail for any unlisted path, including downloads under `.quint/`.

## 7. Summary and commit

- [ ] 7.1 Write the summary for the pull request text: the files and their line counts; the versions of Quint, Apalache, fast-check and Java used; the records of 2.1 and 5.1; the run times of 5.3; the result of each check of section 6; every figure or output line of "Context" that drifted, old and new; every deviation from `design.md` with its reason.
- [ ] 7.2 Commit the implementation on the branch.

## 8. Archive (same pull request)

- [ ] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive verification-toolchain --yes`. It moves this directory to `openspec/changes/archive/<date>-verification-toolchain/` and writes `openspec/specs/verification-toolchain/spec.md`.
- [ ] 8.2 Require `openspec validate verification-toolchain --type spec --strict` to pass. In `git status --short --untracked-files=all` allow only this archive and spec plus paths of `relocation-tool` and `store-compat-baseline`, including their archives and pending deliverables. Reject unrelated edits. Commit this archive separately and apply rule 2.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the job `verification` of the pull request. Require the three expected words, a successful self-test and a downloadable JSON report matching the job log. A failed model run must still publish its report. If it fails because the checker does not start under the Bun of CI or the download fails, record the output; a failed download is run again once by hand, and a checker that does not start is the stop condition of rule 5.
2. Read the Windows shards for the new test files `tests/scripts/verify-models*.test.ts` and `tests/verification/sample/claim-properties.test.ts`. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
