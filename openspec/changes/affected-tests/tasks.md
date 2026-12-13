# Tasks and acceptance

## Environment and rules

These are acceptance commands for the implementation. Use the design and the `test-selection` requirements together. For each behavior run its failing control first, then require the group to pass. Use isolated temporary repositories and state outside the checkout, synthetic events and read-only API doubles. Never modify tracked inputs to demonstrate failure or contact a live API in tests. Follow `openspec/project.md` and `CLAUDE.md`. Run the relevant group during each task and the full gate once at the end.

Each acceptance command must exit zero with its stated assertions exercised. Each listed violation is a separate negative control. It must cause a nonzero inner verdict, a failed assertion on a mutated result or the explicit conservative fallback shown. A skipped case provides no evidence. Run native runner, selection and audit cases on Linux and Windows. Exercise workflow shell verdicts on Linux and actual Windows runner commands on Windows.

## 0. Preconditions

- [ ] 0.1 Run `bun test tests/scripts --timeout 60000` on the unchanged base and retain case identities and outcomes for the identical final command. A baseline restricted to the two workflow test files is invalid.
- [ ] 0.2 Run `bun --version` in the CI test environment and require `1.4.4`. A different runner cannot establish the shard or preload behavior.

## 1. Selection and planning

- [ ] 1.1 Implement the classification in design sections 1 and 2. Run `bun test tests/scripts/test-selection-rules.test.ts`. Require none for every eligible document class and A, M and D, including a pure document move. Require full with a reason for every fallback row, separately including mixed documents, Markdown T, other Markdown, removed or renamed tests, root and nested TypeScript fixtures, snapshots, generated TypeScript, configuration, implicit setup, declarations, ordinary data, lockfiles, version, environment, workflows and an unreached helper. Reject any subset for these cases or none under a force flag.
- [ ] 1.2 Run `bun test tests/scripts/test-selection-graph.test.ts`. In a closed synthetic graph require exact changed tests and transitive consumers through tests, helpers, source, cycles, value and mixed imports, inline types, re-exports, stars, side effects and literal dynamic imports. Exclude independent consumers of erased types only. A second consumer that inspects source, declarations or output must force full. Independently inject every unsupported loader in section 2, a local alias, workspace package, missing relative edge, unsupported extension, nonparticipant bridge, parser fault and incomplete scan. Reject partial answers. Confirm proven builtins and external packages remain valid.
- [ ] 1.3 Run `bun test tests/scripts/test-selection-reach.test.ts`. Require full for a changed test or imported helper exposed to arbitrary loading, nonliteral paths, directory or environment discovery, registration, shared state, generated outputs, or a child launched through an alias or source helper. Include lone directory names and both separators in templates. Reject stopping at `src/`, ignoring a possible consumer under `tests/`, conflating C2 with C3 or treating module specifiers as ordinary path literals.
- [ ] 1.4 Separate shared setup and run `bun test tests/scripts/test-selection-preload.test.ts`. Exercise both rows of `scripts/test-mcp-modes.ts` with pinned Bun. Require common isolation, attribution and cleanup in both, shared installation exactly once only in shared mode and no eager shared server import from common setup. Verify absent configuration, multiple preloads, transitive preload changes and a preload importing a process helper. Reject labeling an unrelated test an explicit process user. Reject narrowing for invalid or missing configured targets or unbounded preload reach.
- [ ] 1.5 Run `bun test tests/scripts/test-selection-cli.test.ts` against real synthetic Git ranges. Require NUL records, clean exact head, full push ranges, merge first parents and rename D plus A. Test spaces and Unicode without quoting loss. Reject subsets on zero or unavailable bases, shallow history without the base, dirty or wrong head, malformed status or records, empty input, tabs, newlines, symlinks, case collisions, stray runner names and tracked versus discovered mismatches.
- [ ] 1.6 Run `bun test tests/scripts/test-selection-real.test.ts`. Probe the actual tree with isolated change inputs. Require none for `README.md` alone and full separately for `package.json`, `src/core/version.ts`, `docs/module-catalogue.json`, `tests/setup.ts`, `tests/contract/startup-smoke-child.ts` and `tests/core/maintenance/fixtures/ensure-start-child.ts`. For `tests/helpers/cli-timeout.ts` require the startup smoke test and for `tests/core/version.test.ts` require itself. Any subset must prove independence of every omission. Reject none or an omitted required consumer. Require affected on a closed control tree with one isolated edit below the cutoff.

## 2. Execution and evidence

- [ ] 2.1 Run `bun test tests/scripts/test-selection-slices.test.ts`. Require the exact platform counts and stable longest-first assignments in section 3 on single, equal and skewed weights, reversed separators, missing entries, empty, missing and invalid timing files. Require affected at 79 percent on both and full at 80 percent on either and for all files. Reject duplicate, missing or empty slices and dependence on enumeration order.
- [ ] 2.2 Run `bun test tests/scripts/test-selection-runner.test.ts`. Execute the pinned runner on real temporary tests with similar names, spaces, Unicode and paths exceeding one encoded invocation. Require bounded batches, exact observed files, fresh merged timings and JUnit failures. A failed first batch must fail the shard even when subsequent batches pass. Demonstrate that Bun can exit zero on an empty shard and that coverage rejects it.
- [ ] 2.3 Run `bun test tests/scripts/test-selection-coverage.test.ts tests/scripts/ci-validate-shards.test.ts`. Require `.github/scripts/shard-coverage.sh` and both aggregate verdicts to accept exact full and subset covers. Reject missing, duplicate, extra and misassigned files, empty or stale uploads, incorrect shard count or ID, missing Windows artifacts and untouched timing inputs individually.

## 3. CI and release

Use an executable harness in temporary repositories. Feed synthetic event, result, plan and artifact inputs through the actual workflow conditions, matrix expansion, scripts, artifact handoff, runner commands and verdict steps. Substitute only external services and runner infrastructure. Check invoked paths and resulting job conclusions. Parsing YAML and matching strings alone cannot pass. Preserve existing unrelated assertions in the scope and shard tests.

- [ ] 3.1 Run `bun test tests/scripts/test-selection-workflow.test.ts`. Execute all three modes. Require the exact needs, status guards, active matrices, commands and verdict table of design section 4. Run the aggregate scripts against the result combinations using the existing `expectVerdicts` pattern, including `full-suite`. On none verify static work, zero test invocations across all jobs including the forwarder smoke probe, zero shard downloads and two successful named checks. On affected select one of several MCP files, then a registry test, then neither. Require exact intersections, both Python suites and live assertions. Fail on a hidden test step in static work, an extra MCP file, a skipped live assertion, unexpected skip, partial matrix, cancellation, or a removed status guard.
- [ ] 3.2 Run `bun test tests/scripts/test-selection-recovery.test.ts`. Inject failed needs, absent, empty or unknown outputs, malformed JSON, a stale none, wrong head, wrong attempt, digest or schema, truncated slices, inconsistent platforms or auxiliary flags, and failed publication individually. Require all four Linux and ten Windows shards and all side jobs. Lose a plan after dispatch and require independent complete recovery. Reject success on an empty matrix, mixed evidence, incomplete recovery, lost coverage or an obscured test failure.
- [ ] 3.3 Run `bun test tests/scripts/test-selection-events.test.ts`. Require the label GET with pull request read permission, force on a present label, denied access, malformed or empty body, ordinary selection on a valid empty array, rerun behavior, schedule, dispatch, version after a partial run and full fallback on API errors. Inject light deltas with affected, full, label, API failure and selection failure. Reject any suppression. Require distinct groups for three rapid pushes, schedule and dispatch, cancellation only for successive heads of one pull request, and default timing refresh from the latest green scheduled complete run. Reject selection of a newer partial push.
- [ ] 3.4 Run `bun test tests/scripts/test-selection-release.test.ts`. Execute `full-suite` verdicts and the release verification step against paginated run and job fixtures for all eligible events. Require success only for complete trusted proof, including proof on a later page. Reject wrong repository, fork, workflow, event, manual ref, revision or attempt, duplicate names, missing, skipped or failed matrix or side jobs, partial mode, cancellation, unreadable or incomplete pages and API failure. A build sentinel must remain untouched on denial. Never publish a release.
- [ ] 3.5 Run `bun test tests/scripts/test-selection-platform.test.ts` independently on Linux and Windows on identical fixtures with fixed Git metadata. Retain canonical plan artifacts outside the checkout. Run `cmp "$LINUX_PLAN" "$WINDOWS_PLAN"` on the two downloaded artifacts for each mode. Require byte equality. A changed path or slice in one artifact must fail comparison. Two local separator variants are insufficient.

## 4. Daily audit

- [ ] 4.1 Run `bun test tests/scripts/test-selection-audit.test.ts`. Compare actual selected and complete executions on the same synthetic failing revision before enabling selection. They must agree for a covered dependency. Supply an independent historical affected plan and matching execution that omit the failing consumer. The reduced run must pass, the complete run must fail and the audit must say `missed` for the correct multi-commit push. Correct the record to include its failed execution and require `selected`. Test proven nonexecution and document-only records separately. Reject attribution from a recomputed selector, even across rule changes or recovery.
- [ ] 4.2 Run `bun test tests/scripts/test-selection-replay.test.ts`. Require explicit baseline pass, matching head failure, adjacent push attribution and native Windows-only detection. Require `unattributed` for absent or equal good, a baseline failure, a newly added file, missing records, broken history, inconsistent replay, failed install, unsupported context, the eleventh pair, the thirty-first push and each exhausted budget. Reject repeated installations of a revision, the wrong scripts on PATH, surviving children or leftover directories after interruption.
- [ ] 4.3 Run `bun test tests/scripts/test-selection-daily.test.ts`. Require a red scheduled workflow on failed or missing complete results even with audit failure. Verify parallel JUnit collection, exit 124 suspects, failed job names without files, run-local evidence and no audit on green or nonscheduled runs. Fail on a fabricated file failure, write permission, external publication or a green verdict after a missing complete result.

## 5. Gate and scope

- [ ] 5.1 Run `bun test tests/scripts --timeout 60000` against the baseline of 0.1. Require all new cases and no new failures. A missing retained assertion or newly failing case fails the gate.
- [ ] 5.2 Run each command below separately. Require exit zero for each. A failed test, type error, lint or formatting error, stale generated input, broken link, invalid package or invalid specification fails its corresponding check.

```sh
bun run test
bunx tsc --noEmit -p .
bun run lint
bun run fmt:check
bun run check:paths
bun run sync-plugin-mirrors:check
bun run scripts/sync-version.ts --check
bun run catalog:check
bun run link-ratchet:check
bun run pack:check
openspec validate affected-tests --strict
```

- [ ] 5.3 Run `git diff --name-status --no-renames origin/main...HEAD`, `git diff --name-status HEAD` and `git status --short --untracked-files=all`. Check the combined change against the scope below. A forbidden deliverable, version bump, release entry or unrelated change fails acceptance even if all tests pass.

Allowed implementation scope is the selection entry and supporting directory, MCP mode script, common and shared test setup including the new shared preload, associated test helpers and acceptance tests, current scope and shard tests, CI and release workflows, related selection, scope, coverage, timing and eligibility scripts under `.github/scripts/`, test guidance in `CLAUDE.md` and this OpenSpec change and its normal archive. Only refresh Windows timings from a complete measured run for newly slow tests under the existing repository rule. Exclude product source, manifests, dependencies, packaged output, Linux timings and changelog.

## 6. Report

- [ ] 6.1 Record group results, both native runs, artifact comparisons, baseline differences, scope check and any deviations with reasons. Missing platform evidence or an unexercised negative control leaves acceptance incomplete.
