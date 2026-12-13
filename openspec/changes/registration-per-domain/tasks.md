# Tasks: registration per domain

Work in order, one section at a time. Read each named design decision and requirement before the section. Tick each box (`- [x]`) when done. Resume at the first unfinished step, checking actual state even when boxes are ticked.

For each new behaviour write the failing test first, run it and see it fail, then write the code. Existing compatibility checks stay green.

## Phases and what each may change

One pull request on `refactor/registration-per-domain` includes the already implemented `affected-tests` change. Merge the `affected-tests` branch into `refactor/registration-per-domain` before implementing this change. The following boundaries apply to the incremental work after that merge.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 6 | Only the implementation list below | `openspec/changes/registration-per-domain/tasks.md` (ticks) and `review.md` |
| Archive | 7 | None | Move `openspec/changes/registration-per-domain/` to `openspec/changes/archive/<date>-registration-per-domain/` and add `openspec/specs/registration-per-domain/spec.md` through the archive command |
| After CI | Last section, without boxes | Only new run files under the conditions there | None |

Implementation list, including shared files

- `src/cli/command-manifest.ts`, `src/mcp/brain-tools.ts`, `src/mcp/tools.ts`, `src/mcp/profiles.ts`, Decision 1 files and any necessary composition helpers directly under the two `registrations/` directories.
- `package-files.txt` (new packed paths), `tests/core/architecture/brain-literal-census.test.ts` (paths), `tests/contract/registration-per-domain.test.ts` (new).
- `.github/scripts/windows-timings.sh`, `.github/scripts/linux-timings.sh`, `.github/scripts/test-timings.sh`, `scripts/test-timings.ts` (new), `.github/workflows/ci.yml`, `CLAUDE.md`, `tests/scripts/ci-validate-shards.test.ts`, `tests/scripts/test-timings.test.ts` (new).
- Selector timing readers and their tests introduced or changed by `affected-tests`, limited to staging and its integration with shard planning. Record exact paths in 0.2. Use the merged equivalents of any replaced CI tests listed above.

Nothing else changes in any phase. Keep `package.json`, both timing bases, snapshots, smoke files, feature catalog and vendored schemas unchanged.

## Rules

1. Follow `openspec/project.md`, `CLAUDE.md`, the proposal's release decision and `docs/module-conventions.md`. Use English only, write Open Second Brain in full and omit exclamation marks and commit hashes.
2. Commit each completed phase with changes on the branch. Archive before the first push. Keep unrelated changes out of every commit.
3. Apply B1, L1, L4, L5, D2 and Y2. Use relative `.ts` imports, whole-statement type imports and explicit exports. No new cross-entry edges, cycles, shims or baseline allowances. Keep changed source files under 700 lines.
4. Preserve correct partial work. Stop for an unrelated collision at a new path, missing prerequisite contract or unresolved behaviour difference. Reconcile shared edits by Decision 5. Remeasure and record numerical drift, then continue.
5. Use synthetic inputs and `tempDirs()` from `tests/helpers/temp-dir.ts` for probes and negative cases. Isolate user state. No live downloads in tests, edits to tracked files to provoke failures, commands that discard work or regeneration of reference records.
6. Use native path operations and file URLs for absolute imports. Quote paths with spaces. Accept LF and CRLF input. Compare repository keys by exact case after slash normalization, including on Windows. Use project timeouts for subprocesses.
7. Run focused tests during each section and the full gate in section 5.

## 0. Preconditions

- [ ] 0.1 Check branch and `git status --short --untracked-files=all`. Record unrelated changes and partial work. If already archived, verify both archive outputs and resume at the outstanding verification or CI step. Never archive twice. Otherwise complete the prerequisite merge if outstanding, verify branch inclusion and record the merged tree as the implementation baseline.
- [ ] 0.2 Read this change, the files in rule 1 and both module catalogue files. Require a positive verdict in `review.md` before implementation. Run `bun install --frozen-lockfile` if dependencies are missing and `openspec validate registration-per-domain --strict`. Trace both timing inputs through the merged selector, workflow, coverage checks and tests. Record the affected paths, test commands and artifact contracts. Adapt to those jobs and check the implementation list for collisions.
- [ ] 0.3 Record the design Context measurements and baseline results of `bun test tests/contract --timeout 60000`, the existing checks in 4.2 and the live comparison in 4.3. Save the pre-split `JSON.stringify` bytes of `CLI_COMMAND_MANIFEST`, `manifestForJson()` and `TOOL_SURFACE_PROFILES` in temporary storage. On resume use saved evidence or recover the original manifest and profiles with `git show <base>:<path>` into temporary files. They have no runtime imports on the original base. Never take a partial split as the reference.

## 1. Command registration (Decisions 1 and 2, "One registration per owner and surface" and "The command tree retains its public contract")

- [ ] 1.1 In the new contract test exercise the real composer with interleaved contributions in both orders, a split nested namespace, repeated local names and an explicit JSON flag. Assert the exact expected tree and freezing. Separately reject a duplicate full path, missing parent and tied sibling positions. Reject `-1`, `1.5` and `NaN` as sibling positions. Run before implementing.
- [ ] 1.2 Split the CLI registrations and adjust the literal census. Run `bun test tests/contract/registration-per-domain.test.ts tests/core/architecture/brain-literal-census.test.ts tests/contract/cli-surface.test.ts`. Compare both CLI values with 0.3 byte for byte.

## 2. Tool registration (Decisions 1 to 3, "One registration per owner and surface" and "Tool scopes and profiles retain their public contract")

- [ ] 2.1 Extend the contract test with interleaved tools from a mixed array in both contribution orders. Use distinct handlers and different table and window orders. Assert handler identity, hidden lookup and ordered results. Separately reject duplicate names, missing and ambiguous definitions, repeated membership and ties in table and window positions. Reject `-1`, `1.5` and `NaN` in both sequences. Run before implementing.
- [ ] 2.2 Compose MCP and compare raw profiles with 0.3. Check the frozen ordered `BRAIN_TOOLS` names against the original `mcp-registry-meta.txt` interval from `brain_feedback` through `brain_rules` inclusive. Test full, catalog and full again, including hidden and self hydration. Require distinct hydrate instances, no hydrate in writer scope and unchanged census membership. Run `bun test tests/contract/registration-per-domain.test.ts tests/contract/mcp-surface.test.ts tests/core/architecture/visibility-surface-census.test.ts tests/mcp/brain-tools-parity.test.ts tests/mcp/profiles.test.ts tests/mcp/catalog-scope.test.ts tests/mcp/runtime-capabilities.test.ts tests/cli/mcp-scope-arg.test.ts --timeout 60000`.

## 3. Timing folds and staging (Decisions 4 and 5, "Independent timing folds", "Portable timing data" and "Deterministic shard input")

- [ ] 3.1 In the new timing test cover every timing scenario through the real fold and stage operations. Use temporary Git indexes, paths with spaces, CRLF, shuffled shards and reversed run creation order. Compare exact bytes against independent expectations. Include a first sample, untouched value, identical retry across different tracked inventories, conflicting retry, subset-only artifacts, IDs beyond safe numeric precision and means near the safe integer limit.
- [ ] 3.2 Guard only the Bash wrapper cases with `skipIf(process.platform === "win32")`. Stub `gh` locally for both wrappers, default selection, explicit run, platform pattern, download failure and absent artifacts. Run TypeScript fold and stage tests on Linux and Windows. Reject invalid platform, ID, version, map, path, duration and normalized duplicate separately. Test missing and malformed bases, malformed runs, `0123.json`, a stray non-JSON file, a subdirectory and a link in the run directory separately. Use a directory junction for the Windows link case. Verify diagnostics, no publication and unchanged prior files.
- [ ] 3.3 For "Timing integration with affected tests", update the merged selector and shard tests. Replace any literal copy and base-only path assertions with checks of staging, effective tracked weights and actual consumption. Use synthetic data where replay changes the cut differently per platform. Compare selector and pre-run shard bytes. Check documentation skips, import graph subsets, daily and pre-release full runs, unknown weights and exact Linux coverage. Detect bypassing staging, cross-platform reads, duplicate cuts, comparisons against the base and wrong uploads. Run new cases before implementing.
- [ ] 3.4 Implement scripts, selector integration, CI and guidance. Run the merged selector tests recorded in 0.2. Run `bun test tests/scripts/test-timings.test.ts tests/scripts/ci-validate-shards.test.ts tests/scripts/ci-scope.test.ts`, using the merged equivalents recorded in 0.2 for any replaced suites. Stage each real platform to temporary storage and compare against its independently calculated tracked weights.

## 4. Self-check against the spec

- [ ] 4.1 Expand Decision 1 against base paths and names. Compare expected and actual owner, item and position tuples both ways. Check for empty or extra files, shared per-item lists, changed handler bindings or bodies and line limit violations. Update the packed path list. Run `bun test tests/core/architecture/import-cycles.test.ts tests/core/pulse/notice-rule.test.ts tests/core/architecture/visibility-surface-census.test.ts`.
- [ ] 4.2 For "Independent compatibility evidence" run `bun run scripts/cli-surface.ts --check` and `bun run scripts/mcp-surface.ts --check`. Require zero byte differences. Reuse the CLI swap test and test a visible pair and its reversal with `renderMcpTools` in the new contract test. Run `bun test tests/cli/manifest-completeness.test.ts tests/cli/manifest-runnable.test.ts tests/cli/search-query-flag-manifest.test.ts tests/cli/completions.test.ts tests/cli/entry-lazy.test.ts --timeout 60000` and `bun run catalog:check`.
- [ ] 4.3 On Linux from the root run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -p test_static_schemas.py -v`. Under the same PATH verify `shutil.which("o2b")` resolves to this tree's launcher and `test_static_schemas_match_live_tools_list` reports `ok`. A skip or another installation fails.

## 5. The gate

- [ ] 5.1 Run `bun test tests/contract --timeout 60000`. Require all compatibility checks green, including the unchanged start-up smoke test's independent inventory, digest and registry checks.
- [ ] 5.2 Run each command separately and require success. Run `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 5.3 Compare status and incremental changes with 0.1 and inspect the full branch diff. Account separately for `affected-tests` and pre-existing work. Reject incremental paths outside this change's phase boundaries, including untracked additions.

## 6. Summary and commit

- [ ] 6.1 Record ownership totals by surface, old and new measurements, raw and snapshot comparisons, live Hermes result, timing merge evidence, gate results and deviations with reasons in the pull request summary.
- [ ] 6.2 Commit the implementation on the branch.

## 7. Archive (same pull request)

- [ ] 7.1 Tick this box and 7.2 first so no open box is archived. Run `openspec archive registration-per-domain --yes` once. Confirm the move and new spec in the archive row.
- [ ] 7.2 Run `openspec validate registration-per-domain --type spec --strict`. Check `git status --short --untracked-files=all` for only archive bookkeeping beyond unrelated work recorded in 0.1. Commit the archive on the branch, then push and open the pull request with the summary.

## After CI (same pull request, a procedure without boxes)

1. Verify the merged selection policy, success of all required shards and Linux coverage of the expected set. Inspect both new files in the platform measurements. For omitted files use the next successful full run containing them. Never treat absence as zero.
2. Fold once per platform and run only if at least one new file exceeds 5000 ms on that platform. Use `.github/scripts/linux-timings.sh <run-id>` or `.github/scripts/windows-timings.sh <run-id>` as applicable. Otherwise leave that platform untouched.
3. If a fold added files, commit only those run files on the branch. Check combined staging, formatting and CI again. A verification run alone calls for no second fold.
