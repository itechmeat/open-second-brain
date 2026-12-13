# Tasks and acceptance

## Environment and rules

These are acceptance commands for the implementation. Use the design and the `test-selection` requirements together. For each behavior run its failing control first, then require the group to pass.

Use isolated temporary repositories and state outside the checkout, synthetic events and read-only API doubles. Never modify tracked inputs to demonstrate failure or contact a live API in tests. Follow `openspec/project.md` and `CLAUDE.md`. Run the relevant group during each task and the full gate once at the end.

Each acceptance command must exit zero with its stated assertions exercised. Each listed violation is a separate negative control. It must cause a nonzero inner verdict, a failed assertion on a mutated result or the explicit conservative fallback shown. A skipped case provides no evidence.

Run native runner, selection and audit cases on Linux and Windows. Exercise workflow shell verdicts on Linux and actual Windows runner commands on Windows.

## 0. Preconditions

- [ ] 0.1 Run `bun test tests/scripts --timeout 60000` on the unchanged base and retain case identities and outcomes for the identical final command. A baseline restricted to the two workflow test files is invalid.
- [ ] 0.2 Run `bun --version` in the CI test environment and require `1.4.4`. A different runner cannot establish the shard or preload behavior.

## 1. Selection and planning

- [ ] 1.1 Implement the classification in design sections 1 and 2. Run `bun test tests/scripts/test-selection-rules.test.ts`. Require none for every eligible document class and A, M and D, including a pure document move and OpenSpec Markdown. Require affected for mixed documents and selectable test or source edits with a proper union. Verify document readers are added and code consumers retained. Require full with a reason for every applicable fallback row, separately including Markdown T, unsupported nested Markdown, removed or renamed tests, root and nested TypeScript fixtures, snapshots, generated TypeScript, configuration, implicit setup, declarations, ordinary data, lockfiles, version, environment, workflows and an ambiguous helper role. Reject none under a force flag.
- [ ] 1.2 Run `bun test tests/scripts/test-selection-graph.test.ts`. Require exact changed tests and transitive consumers for added and modified source and test files through tests, helpers, source, scripts, hooks, plugins, cycles, value and mixed imports, inline types, re-exports, stars, side effects and literal dynamic imports. Exclude independent consumers of erased types only. Verify exact local aliases, workspace resolution, proven builtins, external packages and fixed declarative data reads. Inject missing relative edges, unsupported intermediaries and unresolved aliases into individual closures. Require their consumers and retain independent omissions. Require full for parser faults and incomplete graph enumeration.
- [ ] 1.3 Run `bun test tests/scripts/test-selection-reach.test.ts`. Exercise every loading form, aliases, computed loads, C3 launch form, filesystem read and repository anchor in section 2. Include lone directory names and both separators in literal and template segments. Require the visible importer and an independent hidden consumer for a changed source file, test and helper. Require an unrelated test to remain omitted. Verify source, test, document and unknown filesystem roots separately. Reject stopping at source, conflating C2 with C3, treating import specifiers as data references or exempting an unbounded shell command. Check a proven product CLI invocation against a test-only edit. Verify exact literal loads, initialization effects, function reach, escaping callbacks and disjoint target proofs. Mutating a fixed load into a computed load or making an unreachable process operation reachable must restore the applicable broad consumers.
- [ ] 1.4 Separate shared setup and run `bun test tests/scripts/test-selection-preload.test.ts`. Exercise both rows of `scripts/test-mcp-modes.ts` with pinned Bun. Require common isolation, attribution and cleanup in both, shared installation exactly once only in shared mode and no eager shared server import from common setup. Pin all three locally defined constants against their defining modules outside setup. Verify absent configuration, multiple preloads, fixed literal loader resolution, transitive common changes and a common preload importing audited cleanup helpers. Require full for invalid configured targets and unresolved common loads. Require affected with all shared MCP files for shared-only dependency changes and retain the ordinary primary selection. Reject propagating implicit process cleanup or the shared server to unrelated primary tests.
- [ ] 1.5 Run `bun test tests/scripts/test-selection-cli.test.ts` against real synthetic Git ranges. Require NUL records, clean exact head, full push ranges, merge first parents and rename D plus A. Test spaces and Unicode without quoting loss. Reject subsets on zero or unavailable bases, shallow history without the base, dirty or wrong head, malformed status or records, empty input, tabs, newlines, symlinks, case collisions, stray runner names and tracked versus discovered mismatches.

### 1.6 Mandatory real-tree selection

- [ ] 1.6 Run `bun test tests/scripts/test-selection-real.test.ts --timeout 120000` against the actual repository tree with the implementation and preload separation present. The command must print one result per case and exit nonzero on any violated assertion below.

Use the same inventory, parser, resolver, preload reader, operation analysis, classification and plan builder as production. Supply synthetic change records at the input boundary. For cases requiring new paths, use an isolated copy of the actual tracked tree with the specified overlay. Preserve the real runner inventory. Never substitute a reduced graph, fixture inventory, force flag or test-specific selector.

Print the input case, mode, selected count, inventory count, selected percentage, shared MCP count, Python decision and reasons. Print these before asserting the expected result. Use exact unrounded counts for assertions. Fail on impossible counts, an inventory differing from independent discovery or any unexercised case.

| Synthetic change | Required result |
| --- | --- |
| M `tests/core/math.test.ts` | `affected`, includes itself, `selected * 10 < inventory`, Python disabled |
| M `src/core/identity-reminder.ts` | `affected`, includes `tests/core/identity-reminder.test.ts` and `tests/core/board/capture-health.test.ts`, `selected * 100 < inventory * 60` |
| M `src/cli/store-shard.ts` | `affected`, includes `tests/cli/store-shard.test.ts`, proper subset |
| M `src/core/identity-reminder.ts` and M `README.md` | `affected`, includes the source-only selection and applicable document consumers, proper subset |
| M `tests/helpers/cli-timeout.ts` | `affected`, includes `tests/contract/startup-smoke.test.ts` |
| M `tests/core/version.test.ts` | `affected`, includes itself |
| M `tests/helpers/shared-mode-preload.ts` | `affected`, all shared MCP tests, primary proper subset |
| M `docs/module-catalogue.json` | `affected`, includes boundary and catalogue consumers |
| R3 step one with a new implementation, modified shim, module declaration, catalogue, declared baseline and eligible documents | `affected`, includes existing shim importers and metadata readers, proper subset |
| R3 step one with 70 to 90 real source files moved behind forwarding shims outside common setup, metadata and eligible documents | `affected`, proper subset with all required consumers |
| R3 step two rewriting source importers outside common setup | `affected`, proper subset |
| R3 step three deleting a shim | `full`, removal reason |
| M `README.md` alone | `none`, zero tests |
| M Markdown under `openspec/` alone | `none`, zero tests |
| M `package.json` | `full`, manifest reason |
| M `src/core/version.ts` | `full`, version reason |
| M `tests/setup.ts` | `full`, common preload reason |
| M `tests/contract/startup-smoke-child.ts` | `full`, child entry reason |
| M `tests/core/maintenance/fixtures/ensure-start-child.ts` | `full`, fixture reason |

For the relocation cases, use real source modules eligible for R2 under `docs/module-conventions.md`. Preserve behavior with adjusted relative specifiers, exact forwarding exports and valid module declarations. Include real existing importers, a new module root, `docs/module-catalogue.json`, an eligible R5 document edit and baseline data at the path declared by the fixture's boundary gate. Keep unsupported manifest, launcher and entry changes out of this representative step. Record the selected source paths and actual relocation count.

Require exact applicable broad consumers and independent omissions using separately constructed expectations for representative readers, launchers and loaders. Include the startup source census and test tree census where applicable. Check that the common closure excludes the eager shared server and the removed constant imports.

Run negative controls against the same assertions. A selector returning full for every non-document case must fail. A selector returning affected with the whole inventory, an empty selection, a missing required consumer or a count at either stated limit must fail. A reduced synthetic control tree alone cannot pass.

- [ ] 1.7 Run `bun test tests/scripts/test-selection-metadata.test.ts`. Require affected for regular A and M module declarations, catalogue and exact declared baseline paths independently and in union with source and documentation. Include transitive boundary tooling consumers, literal metadata readers, repository readers and open loaders. Reject broad filename matching, arbitrary baseline JSON, executable boundary scripts, metadata deletions, type changes and symlinks as selectable metadata. Verify an empty production baseline path set when the gate is absent.

## 2. Execution and evidence

- [ ] 2.1 Run `bun test tests/scripts/test-selection-slices.test.ts`. Require exact platform counts and stable longest-first assignments from design section 3 on single, equal and skewed weights, reversed separators, missing entries, empty, missing and invalid timing files. Require affected for proper subsets weighing 79, 80 and 99 percent on either or both platforms. Require full for the entire inventory. Reject duplicate, missing or empty slices and dependence on enumeration order.
- [ ] 2.2 Run `bun test tests/scripts/test-selection-runner.test.ts`. Execute the pinned runner on real temporary tests with similar names, spaces, Unicode and paths exceeding one encoded invocation. Require bounded batches, exact observed files, fresh merged timings and JUnit failures. A failed first batch must fail the shard even when subsequent batches pass. Demonstrate that Bun can exit zero on an empty shard and that coverage rejects it.
- [ ] 2.3 Run `bun test tests/scripts/test-selection-coverage.test.ts tests/scripts/ci-validate-shards.test.ts`. Require `.github/scripts/shard-coverage.sh` and both aggregate verdicts to accept exact full and subset covers. Reject missing, duplicate, extra and misassigned files, empty or stale uploads, incorrect shard count or ID, missing Windows artifacts and untouched timing inputs individually.

## 3. CI and release

Use an executable harness in temporary repositories. Feed synthetic event, result, plan and artifact inputs through the actual workflow conditions, matrix expansion, scripts, artifact handoff, runner commands and verdict steps. Substitute only external services and runner infrastructure. Check invoked paths and resulting job conclusions. Parsing YAML and matching strings alone cannot pass. Preserve existing unrelated assertions in the scope and shard tests.

- [ ] 3.1 Run `bun test tests/scripts/test-selection-workflow.test.ts`. Execute all three modes. Require the exact needs, status guards, active matrices, commands and verdict table of design section 4. Run the aggregate scripts against result combinations using the existing `expectVerdicts` pattern, including `full-suite`. On none verify static work, zero test invocations across all jobs including the forwarder smoke probe, zero shard downloads and two successful named checks. On affected select one of several MCP files, then a shared-only preload change, then a registry test, then neither. Require exact auxiliary assignments. For a TypeScript-only test edit require no Linux Python job and no Windows Python discovery or anti-drift command. For CLI or MCP server reach, plugin changes, Python changes and every full path require both Python suites and live assertions. Verify Windows typecheck and launcher obligations remain intact. Fail on a hidden test step in static work, an extra MCP file, a skipped required live assertion, unexpected skip, partial matrix, cancellation or a removed status guard.
- [ ] 3.2 Run `bun test tests/scripts/test-selection-recovery.test.ts`. Inject failed needs, absent, empty or unknown outputs, malformed JSON, a stale none, wrong head, wrong attempt, digest or schema, truncated slices, inconsistent platforms or auxiliary flags, and failed publication individually. Require all four Linux and ten Windows shards and all side jobs. Lose a plan after dispatch and require independent complete recovery. Reject success on an empty matrix, mixed evidence, incomplete recovery, lost coverage or an obscured test failure.
- [ ] 3.3 Run `bun test tests/scripts/test-selection-events.test.ts`. Require the label GET with pull request read permission, force on a present label, denied access, malformed or empty body, ordinary selection on a valid empty array, rerun behavior, schedule, dispatch, version after a partial run and full fallback on API errors. Inject light deltas with affected, full, label, API failure and selection failure. Reject any suppression. Require distinct groups for three rapid pushes, schedule and dispatch, cancellation only for successive heads of one pull request, and default timing refresh from the latest green scheduled complete run. Reject selection of a newer partial push.
- [ ] 3.4 Run `bun test tests/scripts/test-selection-release.test.ts`. Execute `full-suite` verdicts and the release verification step against paginated run and job fixtures for all eligible events. Require success only for complete trusted proof, including proof on a later page. Reject wrong repository, fork, workflow, event, manual ref, revision or attempt, duplicate names, missing, skipped or failed matrix or side jobs, partial mode, cancellation, unreadable or incomplete pages and API failure. A build sentinel must remain untouched on denial. Never publish a release.
- [ ] 3.5 Run `bun test tests/scripts/test-selection-platform.test.ts` independently on Linux and Windows on identical fixtures with fixed Git metadata. Retain canonical plan artifacts outside the checkout. Run `cmp "$LINUX_PLAN" "$WINDOWS_PLAN"` on the two downloaded artifacts for each mode. Require byte equality. A changed path or slice in one artifact must fail comparison. Two local separator variants are insufficient.
- [ ] 3.6 Exercise the forwarder dependency graph through `bun test tests/scripts/test-selection-workflow.test.ts`. Hold the primary matrices open after planning. Require all four forwarder builds to become runnable with only `changes` and `plan` complete. Require the probe on affected, full and invalid planning and its absence only on verified none. Reject a dependency on `execution`, primary tests or recovery. Both aggregate verdicts still require forwarder success.

## 4. Daily audit

- [ ] 4.1 Run `bun test tests/scripts/test-selection-audit.test.ts`. Compare actual selected and complete executions on the same synthetic failing revision before enabling selection. They must agree for a covered dependency. Supply an independent historical affected plan and matching execution that omit the failing consumer. The reduced run must pass, the complete run must fail and the audit must say `missed` for the correct multi-commit push. Correct the record to include its failed execution and require `selected`. Test proven nonexecution and document-only records separately. Reject attribution from a recomputed selector, even across rule changes or recovery.
- [ ] 4.2 Run `bun test tests/scripts/test-selection-replay.test.ts`. Require explicit baseline pass, matching head failure, adjacent push attribution and native Windows-only detection. Require `unattributed` for absent or equal good, a baseline failure, a newly added file, missing records, broken history, inconsistent replay, failed install, unsupported context, the eleventh pair, the thirty-first push and each exhausted budget. Reject repeated installations of a revision, the wrong scripts on PATH, surviving children or leftover directories after interruption.
- [ ] 4.3 Run `bun test tests/scripts/test-selection-daily.test.ts`. Require a red scheduled workflow on failed or missing complete results even with audit failure. Verify parallel JUnit collection, exit 124 suspects, failed job names without files, run-local evidence and no audit on green or nonscheduled runs. Fail on a fabricated file failure, write permission, external publication or a green verdict after a missing complete result.

## 5. Gate and scope

- [ ] 5.1 Run `bun test tests/scripts --timeout 60000` against the baseline of 0.1. Require all new cases and no new failures. A missing retained assertion or newly failing case fails the gate.
- [ ] 5.2 Run each command below separately. Require exit zero for each. A failed test, type error, lint or formatting error, stale generated input, broken link, invalid package or invalid specification fails its corresponding check.

  - `bun run test`
  - `bunx tsc --noEmit -p .`
  - `bun run lint`
  - `bun run fmt:check`
  - `bun run check:paths`
  - `bun run sync-plugin-mirrors:check`
  - `bun run scripts/sync-version.ts --check`
  - `bun run catalog:check`
  - `bun run link-ratchet:check`
  - `bun run pack:check`
  - `openspec validate affected-tests --strict`

- [ ] 5.3 Run `git diff --name-status --no-renames origin/main...HEAD`, `git diff --name-status HEAD` and `git status --short --untracked-files=all`. Check the combined change against the scope below. A forbidden deliverable, version bump, release entry or unrelated change fails acceptance even if all tests pass.

Allowed implementation scope is the selection entry and supporting directory, MCP mode script, common and shared test setup including the new shared preload, associated test helpers and acceptance tests, current scope and shard tests, CI and release workflows, related selection, scope, coverage, timing and eligibility scripts under `.github/scripts/`, test guidance in `CLAUDE.md` and this OpenSpec change and its normal archive.

Only refresh Windows timings from a complete measured run for newly slow tests under the existing repository rule. Exclude product source, manifests, dependencies, packaged output, Linux timings and changelog.

## 6. Report

- [ ] 6.1 Record group results, both native runs, real-tree case output with actual counts, artifact comparisons, baseline differences, scope check and any deviations with reasons. Missing platform evidence, a failed real-tree reduction or an unexercised negative control leaves acceptance incomplete.
