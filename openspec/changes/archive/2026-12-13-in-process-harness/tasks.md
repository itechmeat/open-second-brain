# Tasks for the in-process harness

The deliverables are listed in design Decision 1. Decisions 2 to 6 define the contracts and Decision 7 gives the acceptance cases. Keep changes within those files and the conditional timing refresh in Decision 8. Preserve existing exports, product sources, workflows, published files and version metadata.

Use the normal test preload and temporary fixtures. Prove each new behaviour with a failing case before making it pass. Use synthetic inputs or disposable copies for known violations. Keep tracked files and real user state out of failure experiments. Record counts, times and discrepancies under Records. Historical counts in Context can drift.

## 0. Existing behaviour

- [x] 0.1 Run `bun test <file>` three times for each of the five paths in Decision 6 before changing them. Record titles, passing tests, `expect()` counts and the fastest wall-clock time per file. A failed run cannot serve as the baseline.
- [x] 0.2 Run `bun test tests/cli/run-cli-helper.test.ts tests/helpers` and `bun test tests/cli/cli.test.ts tests/cli/brain.test.ts tests/cli/no-vault.test.ts`. Record the counts for both commands. A pre-existing failure must be identified separately.
- [x] 0.3 Run `bun test tests/cli/store-only-feedback.test.ts` and check `git diff HEAD -- tests/cli/store-only-feedback.test.ts`. Require a pass and an empty diff throughout. Removing `subprocess: true` from feedback invalidates the persistence proof even if the test passes.

## 1. Command and tool isolation

- [x] 1.1 Run `bun test tests/helpers/in-process-cli.test.ts` for Decisions 2 and 7. Require restoration, exit precedence, listener cleanup and all overlap cases. An uncaught exit ending the suite with code 7, a leaked interception stack, a stale tool count after rejection or a message naming only one operation must fail.
- [x] 1.2 In a fresh invocation of the same command verify when `proper-lockfile` and `signal-exit` register their handlers relative to the first snapshot and first lock. Record the result. Preserve the handlers without warnings, priming or exempting permanent registrations if lazy. Removing an `exit` listener or leaving a command's signal listener must fail.
- [x] 1.3 Repeat both commands of 0.2 after `runCli` delegates. All old cases and counts must be preserved, allowing only the new tests in the helpers directory. A concurrent in-process run accepted by the existing helper or a sequential run rejected after cleanup must fail the checks.
- [x] 1.4 Run `bun test tests/helpers/in-process-mcp.test.ts` for Decisions 3 and 7. Require the vault, configuration, reach, scope, response and isolation cases. A tool error reported as success in the absence of a JSON-RPC error, an ignored configuration line or a hard-coded reach must fail.

## 2. Measurement

- [x] 2.1 Run `bun test tests/scripts/outer-test-measure.test.ts` on the synthetic cases of Decisions 4, 5 and 7. Require exact counts, timing shares, samples and bounds. Missing a direct or indirect `spawnWithLimit(` call, looping on cyclic imports, including a multi-rule file in `stdin_only`, retaining a changed pair's verdict or producing null bounds for zero candidates must fail.
- [x] 2.2 The same command must exercise the measurement CLI on isolated trees. Require exit 0 on valid input and exit 1 with a named diagnostic, empty stdout and no baseline change for each invalid input in Decision 7. Printing a diagnostic and exiting 0 must fail.
- [x] 2.3 Run `bun run outer-tests:measure`. Require one JSON report and no baseline write. Record the figures corresponding to Context 9 to 11. A missing platform or a share calculated from stale paths fails acceptance.

## 3. Five conversions

- [x] 3.1 Run `git diff HEAD -- tests/cli/` and check every row of Decision 6. All empty `stdin` options in the four named files and all `subprocess: true` options in `discipline-report.test.ts` must be gone. Keep the scope request, both writer requests and both CLI forwarding cases as children. Only the no-option launch case moves to `mcpHarness`. Repeat 0.3. Stop and report the case if any listed removal fails or any required child is lost, including on Windows.
- [x] 3.2 Repeat 0.1 on the converted files. Require the same titles, order, timeouts, passing tests and expectation counts. Record the times alongside the original values. Dropping the reply assertion without a corresponding outcome assertion must fail.
- [x] 3.3 Run the `bun -e` command in Decision 7, The conversions, once per file. Require exit 0, the same counts and a time no greater than twice the fastest time from 3.2 plus two seconds, always under 20 seconds. A fixture waiting for EOF must fail the command.

## 4. Recorded baseline

- [x] 4.1 Run `bun run outer-tests:measure --write` on the final test tree. Read each sampled pair and record a verdict and a reason of at least 20 characters. Repeat the command. Require identical verdicts and reasons, no `unjudged` entry and the bounds of Decision 5. A lost verdict or mismatched estimate fails acceptance.
- [x] 4.2 Run `bun run fmt:check` on the final tree and require exit 0. The saved `.github/outer-test-baseline.json` must conform to the repository formatter. An expanded short pair that the formatter collapses must fail.
- [x] 4.3 Run `bun test tests/scripts/outer-test-measure.test.ts` including the baseline consistency check of Decision 7. Accept the recorded report and reject a copy with an inconsistent area count. Adding a test to a later tree must never require a baseline refresh.

## 5. Compatibility and report

- [ ] 5.1 Run each command in the local gate of `openspec/project.md`, plus `bun run catalog:check`, `bun run pack:check` and `bun run link-ratchet:check`. Require exit 0 throughout. A new test failure or a shipped test helper fails acceptance.
- [x] 5.2 Check `git status --short --untracked-files=all` against Decisions 1 and 8. Require only the specified changes and OpenSpec artifacts. A product source change fails acceptance.
- [ ] 5.3 Record the measure, the conversion counts and times before and after, the retained children and reasons, and all check results. Apply Decision 8 to the Linux and Windows shard timings and repeat section 4 if a timing file changes.

## Records

Add results by task number during implementation.

All runs on Linux, Bun 1.4.5, each in an isolated environment (`env -i HOME=<new temp dir> PATH=$PATH bun test <files>`). Times are wall-clock milliseconds of the whole `bun test` command.

- 0.1 Before the conversion, three runs per file, all passing, fastest time: `mcp-scope-arg` 14 tests, 50 expectations, 3820 ms; `discipline-report` 4 tests, 22 expectations, 1608 ms; `store-partition` 9 tests, 87 expectations, 7106 ms; `mcp-writer-probe` 7 tests, 16 expectations, 2033 ms; `mcp-harness-flag` 11 tests, 41 expectations, 2865 ms. Titles recorded per file.
- 0.2 `tests/cli/run-cli-helper.test.ts tests/helpers`: 268 pass, 4 skip, 0 fail, 774 expectations, 21 files. `tests/cli/cli.test.ts tests/cli/brain.test.ts tests/cli/no-vault.test.ts`: 132 pass, 0 fail, 621 expectations. No pre-existing failure.
- 0.3 `tests/cli/store-only-feedback.test.ts`: 2 pass, 7 expectations; its diff against `HEAD` stayed empty before, during and after the change.
- 1.1 `tests/helpers/in-process-cli.test.ts`: 25 pass, 82 expectations. Each guard was removed in a disposable edit of the new helper and the matching case failed: no exit interception ended the test process with code 7; no listener removal, no exit code restore, a written interruption, no writer restore, a leaked tool-call guard, an empty listener snapshot and a refusal without the pending label each failed their cases.
- 1.2 With the normal preload, `signal-exit` already holds its `SIGINT`, `SIGTERM` and `SIGHUP` handlers when the first test starts (the preload loads `proper-lockfile` through the product), and the same handlers by identity stay through the first lock, its release and a second run, with no warning. The helper also loads `proper-lockfile` itself, so the handlers exist before any snapshot whatever the preload imports; nothing is exempted.
- 1.3 After the delegation: `tests/cli/run-cli-helper.test.ts tests/helpers` 293 pass, 4 skip, 0 fail, 856 expectations, 22 files (the 25 tests and 82 expectations of the new run proofs added, nothing else changed); the three CLI files 132 pass, 621 expectations, as before.
- 1.4 `tests/helpers/in-process-mcp.test.ts`: 11 pass, 37 expectations. Disposable edits that dropped the tool-level error flag, ignored the configuration line, hard-coded the local reach or accepted a null response each failed one case.
- 2.1 and 2.2 `tests/scripts/outer-test-measure.test.ts`: 29 pass, 115 expectations, including the command line on isolated trees (exit 0 with one report, `--write` saving the same report with empty stdout; exit 1, the file named on stderr, empty stdout and no baseline created or changed for a timing file of version 2, one without `files`, one with a text for milliseconds and a missing excluded helper). Disposable edits failed the suite for: dropping the `spawnWithLimit(` token, null bounds for an empty sample, `stdin_only` counting multi-rule files, keeping a verdict by outer file alone, ignoring the timing version, ignoring problems, following no imports and matching tokens inside identifiers.
- 2.3 `bun run outer-tests:measure` printed one JSON report, exit 0, and left the baseline untouched. On the final tree: 2926 test files, 352 start a process (share 0.12); by rule 245 direct, 26 subprocess, 30 stdin, 80 helper; 19 stdin only; by area cli 74 of 333, mcp 11 of 396, hooks 64 of 89, core 166 of 2009, other 37 of 99. Linux lists 2798 of them (128 unlisted), 4,145,101 ms, of which 1,960,965 ms starting (share 0.473); Windows lists 2751 (175 unlisted), 4,041,418 ms, of which 1,902,024 ms starting (share 0.471). 729 outer test files, 124 candidates (68 cli, 56 mcp). Before the conversions the same tree gave 353 starting files, 20 stdin only and shares 0.479 and 0.478.
- 3.1 Removed: 10 empty `stdin` options in `mcp-scope-arg`, 15 in `store-partition`, 5 in `mcp-writer-probe`, 4 in `mcp-harness-flag`, and 6 `subprocess: true` options in `discipline-report`. Kept as CLI children: the `--scope writer` frames case of `mcp-scope-arg`, both frame runs of `mcp-writer-probe`, and the `--harness` and `--host-target` forwarding cases of `mcp-harness-flag`. The two invalid flag checks of `mcp-harness-flag` run one after the other; only the no-option case uses `mcpHarness`, asserting a successful `brain_context` outcome in place of the reply line. `store-only-feedback` is unchanged.
- 3.2 After the conversion, three runs per file, same titles in the same order, same timeouts, all passing, fastest time (before in brackets): `mcp-scope-arg` 14 tests, 50 expectations, 946 ms (3820); `discipline-report` 4, 22, 333 ms (1608); `store-partition` 9, 87, 274 ms (7106); `mcp-writer-probe` 7, 16, 1153 ms (2033); `mcp-harness-flag` 11, 41, 1093 ms (2865).
- 3.3 The open-pipe command of Decision 7 exited 0 with unchanged counts for every file: `mcp-scope-arg` 928 ms, `discipline-report` 322 ms, `store-partition` 269 ms, `mcp-writer-probe` 1176 ms, `mcp-harness-flag` 1099 ms, each within twice its fastest time plus two seconds.
- 4.1 The 20 sample pairs were read and judged: 0 repeats, 9 mixed, 11 surface, so the estimate is 0 to 56 of the 124 candidates. A second `--write` produced a byte-identical file; no entry is `unjudged` and every reason has at least 20 characters. Several pairs share only a name: their core file tests another feature, which makes them `surface`.
- 4.2 `bun run fmt:check` exits 0 with the saved baseline, short candidate pairs on one line. The layout was also compared with the formatter on synthetic pairs ending at exactly 100 columns.
- 4.3 The baseline consistency cases pass on the recorded file and refuse an in-memory copy with one area count increased. No case compares the file with a fresh measurement.
- 5.1 Run: `bun run fmt:check`, `bun run lint` (exit 0, no warning in the files of this change), `bun run typecheck`, `bun run catalog:check`, `bun run sync-plugin-mirrors:check` and `openspec validate in-process-harness --strict`, all exit 0, and the eleven test files this change adds or touches together (124 pass, 3 skip, 0 fail, 481 expectations). Not run here: the complete suite of the local gate, `bun run pack:check` and `bun run link-ratchet:check`; they belong to the full gate of the combined branch. The new helpers sit under `tests/`, which the package does not ship.
- 5.2 Changed or added: the files of Decision 1 and this task list. The working tree also holds an unrelated local edit of `.apb/.gitignore`, which is not part of the change.
- 5.3 Decision 8: no CI run exists for this branch yet. Locally the new test files take 245 ms, 264 ms and 391 ms, far below 5000 ms, so no timing file changes now; the CI shard times decide once the branch runs there.
