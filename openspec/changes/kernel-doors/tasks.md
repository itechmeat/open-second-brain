# Tasks for the kernel doors

## Phases and what each may change

One pull request on `refactor/kernel-doors`. The two allowlists below are exhaustive.
Paths are relative to the integrated base. Check off completed work and resume at the first unfinished item after verifying the work already present.

### Deliverables

| Phase | Allowed changes |
| --- | --- |
| Implementation, sections 0 to 6 | The plan endpoints in design Decision 2, the indexes and declarations in Decision 1, new private context code under `src/core/paths/` as in Decision 3 |
| Implementation, sections 0 to 6 | The two catalogue files and `boundaries/recorded.txt` of Decision 4, the baseline partitions, four reference edits and two generated outputs of Decision 5 |
| Implementation, sections 0 to 6 | The contract page and new test files of Decision 6 |
| Archive, section 7 | None |
| After CI | Only the timing files under the conditions in the last section |

### Bookkeeping under `openspec/`

| Phase | Allowed changes |
| --- | --- |
| Implementation | Ticks in `openspec/changes/kernel-doors/tasks.md` and the record in `openspec/changes/kernel-doors/review.md` |
| Archive | Final ticks, the move of this directory to `openspec/changes/archive/<date>-kernel-doors/` and creation of `openspec/specs/kernel-doors/spec.md` |
| After CI | None |

## Rules

1. Follow `openspec/project.md` and `docs/module-conventions.md`. Apply the release decision in the proposal. Keep each new source or test file below 700 lines.
2. Test each new promise before implementing it. Verify the expected failure, then success. Never induce a failure by editing tracked inputs, creating a probe under `src/` or discarding changes. Use temporary directories and synthetic inputs as in Decisions 6 and 7.
3. Use the same integrated base for original files, graph, generated records and final comparisons. The commands assume that base is available locally as `origin/main`. If it advances, reconcile under Decision 5 and repeat the affected proofs. Preserve unrelated work.
4. A missing prerequisite, incompatible endpoint or real regression needs resolution. Record the exact difference. Do not widen the allowlist, create an exception to a Static rule or update compatibility evidence to obtain a pass.

## 0. Preconditions

Implementation starts only after the pull request for `chore/relocation-and-verification-tools` has merged into `main` with both `scripts/plugin-surface.ts` and `docs/verification.md`.

- [x] 0.1 Verify both prerequisite files on the integrated base. Read this change, `openspec/project.md`, `docs/module-conventions.md` including T1 to T4, the module catalogue and the module and timing sections of `CLAUDE.md`. Confirm the relocation, boundary, cycle, snapshot, smoke, store and plugin commands in the integrated tree. Check `tests/helpers/temp-dir.ts` and the verification scope in `docs/verification.md`.
- [x] 0.2 Inspect `git status --short --untracked-files=all` and the base diff. Distinguish original files, absent new paths, consistent partial results and unrelated collisions. Preserve correct partial work. If already archived, verify section 7 from the archive and continue with the outstanding checks. Never archive twice.
- [x] 0.3 On the unchanged base run Decision 7, the catalogue checks, the base-aware boundary check, report and cycle commands from Decision 4. Save the original import inventory, reports, test results and path list outside the checkout. On resume recover missing evidence from the base, never from a partially moved tree.
- [x] 0.4 Materialise the plan in a temporary directory and set `PLAN` to its path. Run Decision 5's partition command on the base. Inspect both previews of Decision 2 on the current tree. Expect fresh moves or a consistent mix of fresh and already moved files. A destination written before interruption must match its expected bytes. A removed shim is outside this step. Verify existing destinations even if the tool reports a completed move.

## 1. Contract tests

- [ ] 1.1 For “Named kernel doors”, “Explicit context”, “Explicit vault root” and “Explicit observation time”, establish the surface and interleaving tests of Decision 6. Run `bun test tests/contract/kernel-*.test.ts` and `bunx tsc --noEmit -p .`. On a fresh start the doors are absent. As they appear, demonstrate each behavioural assertion independently of import failures.
- [ ] 1.2 For “File observations and discovery”, prepare the page and its numbered cases including the seeded generator in `tests/contract/kernel-fs.test.ts`, both population checks and the defective comparator from Decision 6. Add no dependencies. Include the text and integrity cases. Use the existing evidence for the compatibility requirement.

## 2. Mechanical relocation

- [x] 2.1 For “Compatibility through relocation”, run the real move and the repeat check in Decision 2. Compare each moved body and its exact forwarding path with the original and the plan. Run the comparison also with a synthetic altered body and a swapped target. Each must fail for its own reason.
- [x] 2.2 Complete the R5 audit and the computed reference updates of Decision 5. Keep the graph checks and first recording pending until section 4, when all new imports resolve.

## 3. Doors and context

- [ ] 3.1 Apply Decisions 1 and 3 with the exact bindings of the delta. Check the new files for hidden inputs, mutable state, accidental public helpers and imports of their own door. Confirm the legacy default clock is unreachable through a call without an instant at the new door.
- [ ] 3.2 Run the section 1 commands again. Require all door cases to pass and no type errors. Run `bun test tests/core/fs-identity.test.ts tests/core/fs-stamp.test.ts tests/core/brain.time.test.ts tests/core/brain/time.test.ts tests/core/brain/content-hash.test.ts tests/core/store/verified-prefixes-mid-read.test.ts`. Require the old static and dynamic calls, child comparison and sole-definition check to pass.
- [ ] 3.3 Check the tier 1 page against the five promises and the T2 line limit. Check the source and test line limits. A missing promise test or an over-limit file fails this step.

## 4. Records and published files

- [ ] 4.1 Align the catalogue and run both checks with their controls in Decision 4. Confirm the pending groups still have real files and every declared row matches its directory.
- [ ] 4.2 Perform the base-aware update and all graph and record comparisons of Decision 4. Exercise the edge comparison with equal synthetic inventories, a missing edge and a same-count substitution. Only the equal pair passes. On resume keep valid recording lines and finish any pending comparison.
- [ ] 4.3 Regenerate and verify the outputs of Decision 5. Check package membership against the planned source additions and retained paths. Confirm a synthetic package list omitting a shim fails.

## 5. Acceptance

- [ ] 5.1 Repeat Decision 7 on the finished tree and compare with section 0. Confirm every named positive and negative case ran, including start-up and all released-store versions. No fixture, snapshot, smoke exclusion or cut list differs from the base.
- [ ] 5.2 After final generation, run each local gate separately. Require success for `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths:strict`, `bun run sync-plugin-mirrors:check`, `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v`, `bun run check:hermes-scan`, `bun run boundaries:check -- --base origin/main`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`. Require the verbose test output to show `test_static_schemas_match_live_tools_list` ran and passed. A missing or skipped test fails acceptance. Keep the existing checks intact.
- [ ] 5.3 Run `openspec validate kernel-doors --strict` while active. Check `git diff --name-only origin/main` together with `git status --short --untracked-files=all` against both implementation allowlists. Account for every extra or missing file.

## 6. Summary

- [ ] 6.1 In `openspec/changes/kernel-doors/review.md` record the R1 exception and its end condition, actual shared paths and reconciliations, observed graph and baseline deltas, drift from the original measurements, all gate results and any remaining discrepancies. Identify the legacy calls that will require explicit inputs during migration. Also state the R1 exception and its end condition in the pull request description.

## 7. Archive in the same pull request

- [ ] 7.1 Mark both archive boxes complete immediately before running `openspec archive kernel-doors --yes`. Verify the resulting directory and spec. If interrupted, inspect both locations and finish the missing step regardless of ticks.
- [ ] 7.2 Run `openspec validate kernel-doors --type spec --strict`. Require the archived list to have no open box, the new capability to contain every requirement and the archive delta to be limited to the bookkeeping allowlist.

## After CI in the same pull request

Confirm the Linux and Windows results include the new tests. A missing shard result is no timing measurement. Resolve platform failures without weakening the evidence.

New paths initially weigh the median. Apply the repository's timing procedure in force on the integrated base. If refreshes are centralised, leave both files unchanged here and report slow paths for the scheduled fold. Otherwise apply the following thresholds.

- When any new file exceeds 5000 milliseconds on Windows, fold that run once with `.github/scripts/windows-timings.sh <run-id>` into `.github/windows-test-timings.json`. At or below the threshold throughout, leave it alone.
- Leave `.github/linux-test-timings.json` alone unless the Linux shard summaries show imbalance. In that case fold that run once with `.github/scripts/linux-timings.sh <run-id>`. A slow Windows file alone causes no Linux edit.

For either file, start from the latest base version and rerun the corresponding fold if a parallel change intervened. Never hand-merge measurements or fold the same run twice into the same input history. Confirm the measured paths have exact case and forward slashes, unrelated entries survive, and repeat the repository checks after a change.
