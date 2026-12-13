# Tasks: registration per domain

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every new behaviour write the failing test first, run it and see it fail,
then write the code. Keep the existing compatibility tests green.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `refactor/registration-per-domain`.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 6 | Only the implementation list below | `openspec/changes/registration-per-domain/tasks.md` (ticks) and `review.md` |
| Archive | 7 | None | Move `openspec/changes/registration-per-domain/` to `openspec/changes/archive/<date>-registration-per-domain/` and add `openspec/specs/registration-per-domain/spec.md` through the archive command |
| After CI | the last section, without boxes | Only the run files of “Each timing fold is independent” under the conditions in the last section | None |

Implementation list, including the shared files:

- `src/cli/command-manifest.ts`, `src/mcp/brain-tools.ts`, `src/mcp/tools.ts`, `src/mcp/profiles.ts`, the files of Decision 1 and, as needed, shared composition helpers directly under `src/cli/registrations/` and `src/mcp/registrations/`.
- `tests/core/architecture/brain-literal-census.test.ts` (paths only), `tests/contract/registration-per-domain.test.ts` (new).
- `.github/scripts/windows-timings.sh`, `.github/scripts/linux-timings.sh`, `.github/scripts/test-timings.sh`, `scripts/test-timings.ts` (new), `.github/workflows/ci.yml`, `CLAUDE.md`, `tests/scripts/ci-validate-shards.test.ts`, `tests/scripts/test-timings.test.ts` (new).

Nothing else changes in any phase. In particular `package.json`, both starting maps, the snapshots, smoke test and vendored schemas stay untouched.

## Rules

1. Read this change's artifacts, `openspec/project.md`, `CLAUDE.md`, `docs/module-conventions.md` and both forms of the module catalogue. Implementation begins only after a positive verdict in `review.md`.
2. Commit each phase with changes on the branch. Archive before the first push. Follow the release decision in the proposal.
3. English only, no exclamation marks in documents or comments, no commit hashes, write Open Second Brain in full. Keep source files under 700 lines.
4. Apply B1, L1, L4, L5, D2 and Y2. Use relative `.ts` imports, whole-statement type imports, explicit exports and no new cross-entry edge. No source file moves, shims, new cycles or baseline allowances.
5. Keep correct partial work. Stop and report an unrelated collision at a new path or a missing contract that makes the split impossible. Reconcile concurrent edits by Decision 5. Re-measure and record changed figures, never stop for a count or timing.
6. Use synthetic inputs and `tests/helpers/temp-dir.ts` for probes and failure cases. No tracked edits to induce failures, commands that discard changes, real user state or live downloads in tests. Never regenerate reference data to clear a failure.
7. Use native path operations for files and file URLs for dynamic imports of absolute paths. Normalize separators in repository keys, compare case exactly even on Windows, accept LF and CRLF input and quote paths with spaces. Use the project timeout helpers for child processes.
8. Run the focused tests as each section changes. Run the complete gate in section 5.

## 0. Preconditions

- [ ] 0.1 Confirm the branch, review verdict and `git status --short --untracked-files=all`. Record unrelated work separately and leave it untouched. Identify existing shared files and partial deliverables. If already archived, verify the archive and resume at the outstanding archive or CI step.
- [ ] 0.2 Run `bun install --frozen-lockfile` if dependencies are missing. Run `openspec validate registration-per-domain --strict`. Confirm the catalogue owners and reconcile the table against the base command paths and full tool names. Record the Context command's result.
- [ ] 0.3 Run `bun test tests/contract --timeout 60000` and the checks of 4.2 and 4.3. Record failures separately. Save the pre-split `JSON.stringify` values of `CLI_COMMAND_MANIFEST`, `manifestForJson()` and `TOOL_SURFACE_PROFILES` in a temporary directory. On resume recover missing references from the branch base with `git show` on the original manifest and profiles files. Both can run with Bun on their own as their runtime imports are empty.

## 1. Command registration (design Decisions 1 and 2, spec “One registration per owner and surface” and “The command tree retains its public contract”)

- [ ] 1.1 In the new contract test exercise the real composition logic on interleaved owners in both input orders, repeated local names, a split nested namespace and explicit JSON. Assert the exact tree. Separately reject each invalid CLI case in the ownership requirement. See these cases fail before introducing the composer.
- [ ] 1.2 Split the manifest and update only the affected census entries. Run `bun test tests/contract/registration-per-domain.test.ts tests/core/architecture/brain-literal-census.test.ts tests/contract/cli-surface.test.ts`. Compare both CLI values from 0.3 byte for byte.

## 2. Tool registration (design Decisions 1 to 3, spec “One registration per owner and surface” and “Tool scope and profile behaviour stays intact”)

- [ ] 2.1 Extend the contract test with interleaved tools from a mixed array and different writer and profile orders. Assert handler identity by name, including a hidden callable tool. Test a duplicate name, tied positions and missing and ambiguous definitions separately. Run before implementing.
- [ ] 2.2 Compose the registrations, scopes and profile lists. Assert the ordered `BRAIN_TOOLS` names against the slice from `brain_feedback` through `brain_rules` inclusive in the base `mcp-registry-meta.txt`. Compare the raw profiles with 0.3. Build full, catalog and full again and check isolation and hydration including self lookup. Run the new test and `bun test tests/contract/mcp-surface.test.ts tests/mcp/brain-tools-parity.test.ts tests/mcp/profiles.test.ts tests/mcp/catalog-scope.test.ts tests/mcp/runtime-capabilities.test.ts`.

## 3. Timing folds and staging (design Decisions 4 and 5, spec “Each timing fold is independent”, “Timing files are portable” and “Shards receive one deterministic timing map per platform”)

- [ ] 3.1 In the new timing test run the spec scenarios on temporary trees for both platforms. Use a stub `gh` on Linux to drive both real wrappers with explicit and default runs. Check download selection, raw output, disjoint writes from the same base, identical retry, changed retry, failed download, empty artifacts and duplicate paths. No network. Run the Bun fold and stage cases on Windows too.
- [ ] 3.2 Compare staged bytes with a hand-computed map for both orders of the union. Include a first measurement, a retained value, zero, a case mismatch, a deleted path and an unknown test. Reject malformed JSON, wrong version, negative duration and invalid run id without publishing partial data. Change the CI test to require each platform's stage before its suite, the same output path passed to Bun, an independent Linux comparison copy and unchanged upload wiring. See the new tests fail.
- [ ] 3.3 Implement the folds, staging and CI changes. Update the instructions. Run `bun test tests/scripts/test-timings.test.ts tests/scripts/ci-validate-shards.test.ts tests/scripts/ci-scope.test.ts`. Stage the real starting maps into temporary files and compare their entries against the tracked subset of each original map.

## 4. Self-check against the spec

- [ ] 4.1 Check the ownership table against the files and emitted rows in both directions. Reject missing or empty owners, a path or tool in the wrong file, repeated membership lists and any handler edit. Check the source line limit and run `bun test tests/core/architecture/import-cycles.test.ts tests/core/pulse/notice-rule.test.ts`.
- [ ] 4.2 For “The compatibility records are independent” run `bun run scripts/cli-surface.ts --check` and `bun run scripts/mcp-surface.ts --check`. Expect zero differences. In the new contract test use the existing renderers on synthetic pairs and their reversals and require both byte comparisons to detect the swap. Run `bun test tests/cli/manifest-completeness.test.ts tests/cli/manifest-runnable.test.ts tests/cli/search-query-flag-manifest.test.ts tests/cli/completions.test.ts tests/cli/entry-lazy.test.ts --timeout 60000` and `bun run catalog:check`.
- [ ] 4.3 From the root run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` on Linux. Verify `shutil.which("o2b")` resolves to this tree's launcher under that PATH and `test_static_schemas_match_live_tools_list` reports `ok`. A skip or another installation fails the check.

## 5. The gate

- [ ] 5.1 Run `bun test tests/contract --timeout 60000`. Require all compatibility tests green including the unchanged smoke test's independent inventory, digest and registry assertions. Added modules change the digest itself.
- [ ] 5.2 Run the local gate one command at a time. Require success for `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 5.3 Compare `git status --short --untracked-files=all` against 0.1 and inspect the complete branch diff against its base. Every changed path of this work belongs to the implementation or initial specification files. Reject any change to reference files, including untracked additions.

## 6. Summary and commit

- [ ] 6.1 Record ownership totals by surface, measured drift with old and new values, the raw and snapshot comparisons, the live Hermes result, timing merge evidence, gate results and any deviations with reasons in the pull request summary.
- [ ] 6.2 Commit the implementation on the branch.

## 7. Archive (same pull request)

- [ ] 7.1 Tick this box and 7.2 first. Run `openspec archive registration-per-domain --yes` once. Confirm the move and the new spec listed in the archive row.
- [ ] 7.2 Run `openspec validate registration-per-domain --type spec --strict`. Check `git status --short --untracked-files=all` for only the archive bookkeeping beyond unrelated work in 0.1. Commit the archive on the branch, then push and open the pull request with the summary.

## After CI (same pull request, a procedure without boxes because the archived list holds none that is open)

1. Require green Linux and Windows shards and Linux coverage. Inspect both new test files and shard summaries. Apply Decision 5 separately per platform.
2. If either new file crosses the Windows threshold, run `.github/scripts/windows-timings.sh <run-id>` once for that run. For Linux shard drift run `.github/scripts/linux-timings.sh <run-id>` once. Otherwise leave that platform untouched.
3. Commit only the resulting new run files on this branch, if any. Preserve concurrent runs by Decision 5. Verify the combined staging tests, formatting and CI again. A verification run alone calls for no second fold.
