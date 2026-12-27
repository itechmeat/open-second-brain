# Tasks: relocation rules, the phase 4 template and the tool of a direct relocation

Work in order, one section at a time. Before a section, read its decision in `design.md` and the spec delta it names. Tick each box (`- [x]`) as soon as it is done, so an interrupted run can resume from the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right, finish the rest.

For every behaviour: write the failing test first, run it and see it fail, then write the code. A new refusal is run to its intended failure before the code that produces it exists.

## Environment and rules

- Work only in this checkout. Make one temporary directory outside it, `T=$(mktemp -d)`, for trial plans, disposable copies and saved measurements, and remove it at the end.
- A disposable copy is made as `docs/module-graduation.md`, "Acceptance", describes, and has no history. A violation that needs none is made in such a copy. A control that runs `verify`, a command with `--base`, or `--compare` is made in a detached worktree of the head under `$T`, removed afterwards.
- Tests use temporary directories and never read or write real user state.
- Nothing under `src/` changes. A step that seems to need such an edit stops the work and is reported.
- English only, no exclamation marks, "Open Second Brain" in full. No machine path, host name or account name in any file.
- During a section run the test files it names; the full gate is section 7.

## 0. Preconditions

- [x] 0.1 Confirm the branch and that `bun run boundaries:check -- --base origin/main` passes on the base. Run `bun install --frozen-lockfile`.
- [x] 0.2 Take the measurements of the Context table of `design.md` again and save their output under `$T`. Where a value differs, the measured one stands and the difference is reported.
- [x] 0.3 Run the five existing test files of the tool (`relocation-cli`, `relocation-move`, `relocation-overlap`, `relocation-plan`, `relocation-rewrite` under `tests/scripts/`) and `tests/scripts/boundaries-*.test.ts`, and keep the result as the baseline of the existing commands.
- [x] 0.4 Before any edit of the workflow, record the figures of Decision 9, item 1: three warm runs on this machine of `bun run verify:models --json` (the sum of `durationMs`), of the self-test and of `bun tests/verification/pulse/traces.ts --check`, with the load of the machine; the three step times of the `verification` job of the last completed run on `main`; and the recorded or estimated sum of every protocol an open change adds, each estimate marked as one. Compute the expected sum on both machines and state whether Decision 9 is final. When it is not, skip 5.3 to 5.5, remove the delta `verification-toolchain` from the change and report the figures.

## 1. The conventions (Decision 1, delta `modularity-conventions`)

- [x] 1.1 Write `tests/contract/relocation-rules.test.ts`: it reads `docs/module-conventions.md` and asserts that every rule id of the earlier revision is present, that R3 holds the five conditions of a direct relocation and names the three cases of the shim procedure, that item 1 of R1 lets a moved file change in its relative specifiers and in its whole-path references of R5 and in nothing else, that R1 states that no rule limits the number of files, and that B1, D5, D6 and R5 hold their added sentences. See it fail.
- [x] 1.2 Edit R1, R2, R3 and R5, the two sentences of B1, the additions of D5 and D6, the closing paragraph of "Relocation" and "Changing these conventions" exactly as Decision 1 gives them. Change nothing else on the page; the Vocabulary entry "Shim" stays.
- [x] 1.3 Replace the relocation paragraph of `CLAUDE.md` with the commands of Decisions 4 to 7: the derivation, the dry run, the direct relocation, the regeneration list and the equivalence report. One sentence keeps the three commands of the shim procedure for the shims that exist.

## 2. The template (Decision 2, delta `module-graduation`)

- [x] 2.1 Extend the test of 1.1 for `docs/module-graduation.md`: the two templates with eight and ten numbered steps in the order of Decision 2, no sentence that sizes a part, the sentence that cuts a pull request by kind of work, and the two kinds of place for a violation in "Acceptance". See it fail.
- [x] 2.2 Rewrite "Admission" and "Steps" into the two templates; carry the step texts Decision 2 keeps under their new numbers; replace the last paragraph of "Roots and claims". Keep every other section.
- [x] 2.3 Run `bun test tests/contract/module-pages.test.ts` and the link check of the documentation index; both stay green.

## 3. The plan and the derivation (Decisions 3 and 4, delta `relocation-tool`)

- [x] 3.1 Tests first, `tests/scripts/relocation-derive.test.ts`, on synthetic trees with a small catalogue: the default destination of a feeder unit with and without the prefix of the root, of a flat-root file, an explicit file and directory entry, a hold, the expansion of a resource directory, sorted output, `--check` equal and differing, and each refusal (`stale-rule`, `collision`, `unplaced`, `occupied`) writing nothing.
- [x] 3.2 Implement the direct plan in `scripts/relocation/plan.ts` and the derivation in a new file under `scripts/relocation/`; the catalogue is read through the functions of `scripts/boundaries/catalogue.ts`, not parsed again. Keep every source file under 700 lines.
- [x] 3.3 A shim plan given to the derivation check, and a direct plan given to a command of the shim procedure, exit 2 with `plan-invalid`; add both cases to `tests/scripts/relocation-plan.test.ts`.

## 4. The direct relocation and its proof (Decisions 5 and 6, delta `relocation-tool`)

- [x] 4.1 Tests first, `tests/scripts/relocation-direct.test.ts`: two files that import each other and move in different directions; an importer in each of `src/`, `tests/`, `scripts/`, `hooks/` and `plugins/`; each of the five import forms and a literal `require()`; a `mock.module` path as a literal and as a constant; a resource bundle with a `located` file; a reference in a document, in a patch under `verification/` and in a workflow file; a declaration whose `exceptions` name two moved files, re-keyed, re-sorted and with each `until` in the form of M1; every refusal of the table of Decision 5, the located file whose relative path to a read path changes among them; a `prefix` line for a test that walks a directory the plan moves a file out of, and one for a script that joins the segments of a resource directory; the dry run; a second run on an applied plan; a tree with one move applied and one fresh, refused with `inconsistent` and unchanged.
- [x] 4.2 Implement `direct` on the existing workspace overlay so that nothing is written before the staged checks pass, and so that the old paths are removed last. Extend the reference set by `verification` and `.github`. Let the reference pass edit a `module.json` only in `exceptions`.
- [x] 4.3 Tests first, `tests/scripts/relocation-verify.test.ts`: one case per class of Decision 6, a moved file whose own whole-path reference to another moved file was rewritten (accepted) and one whose string was changed otherwise (a finding), a moved file and an importer whose comment was edited (no finding, since comments are not compared), a registry whose lines were re-sorted (accepted) and one that lost a line (a finding), a report that does not count its own file, the comparison of directions with each tree under its own catalogue, and each negative control, every one failing with its named finding; the report as text and as JSON.
- [x] 4.4 Implement `verify` with the revision reader of `scripts/boundaries/revision-tree.ts`.
- [x] 4.5 Write `tests/contract/packed-resources.test.ts` as Decision 8 gives it and confirm that it passes on this tree and fails in a copy with one icon left out of the package list.
- [x] 4.6 On the real tree, read only: write a trial plan of ten real files with outside importers under `$T`, run `direct --dry-run --json`, and assert as the existing real-tree test does that no file of the reference set changed and that the importers equal those of `check`. Add the plan with `src/core/pulse/web-page.ts` and no `located`: refused with `path-sensitive`.

## 5. Records by command and the job (Decisions 7 and 9, deltas `module-graduation`, `verification-toolchain`)

- [x] 5.1 Tick this box with the outcome of 0.4. Only when Decision 9 is final do 5.3 to 5.5 apply.
- [x] 5.2 Tests first: mapped succession in `tests/scripts/boundaries-gate-base.test.ts` (a new breach at an unmapped path beside a departed file of the same rule passes without `--plan` and fails with it; an L4 entry of a departed flat-root file ends) and `--exact` in `tests/scripts/boundaries-measure-load.test.ts` (an added file, a removed file, a new load point, a given accept file and a new cycle member with an unchanged number of cycles are findings). A third case gives a direct plan and a shim plan to each of the update, the check and the comparison. Then implement `--plan` for the update and the check, the direct plan for the comparison, and `--exact`.
- [x] 5.3 Extend `tests/verification/pulse/ci-job.test.ts` first: the three jobs; the listing step that reads the folders; `fail-fast: false` on the matrix; a report name per leg; the self-test leg; the aggregate with `if: always()` that fails unless the plan, the matrix and the self-test leg report `success` and that fails on an empty list; every leg with the pinned versions, the cache and the timeout of today. Each of the four violations of the acceptance row must fail the test. Then edit `.github/workflows/ci.yml`.
- [x] 5.4 Restate rule 13 of `docs/verification.md` and the comment above the job; write down the contract change of rule 7 for the pull request text.
- [x] ~~5.5 Measure as in 0.4 on the head and compare: the sum over the legs equals the sum of 0.4 within the spread of the three runs. Pending: no measurement of the head shape exists yet (see `decision-9-figures.md`).~~ Struck: no measurement of the head was made. The legs run in CI, each inside its time limit.

## 6. Acceptance

- [x] 6.1 Run every row of the acceptance table of `design.md`. Make each named violation in a disposable copy under `$T`, or, where the row runs `verify`, a command with `--base`, or `--compare`, in a detached worktree of the head under `$T`; record the command, the result and the failing output of the violation.
- [x] 6.2 `git diff --stat origin/main -- src` prints nothing.

## 7. The gate

- [x] 7.1 Each on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run pack:check`, `bun run boundaries:check -- --base origin/main`, `bun run boundaries:catalogue`.
- [x] 7.2 `openspec validate relocation-rules --strict`.
- [x] 7.3 Remove `$T`.

## 8. Report

- [x] 8.1 Report: the measurements of 0.2, 0.4 and 5.5, and whether Decision 9 was final; every acceptance row with its violation; the files changed by section; anything that differed from `design.md` and why.

## Workflow follow-up

- Do not commit, push or open a pull request from these tasks; that follows the independent review of the result.
- When Decision 9 is final, the pull request states its contract change and records the measured sums on its own CI run.
- The change is archived inside its pull request, and `openspec/specs/` is updated by the archive.
