# Tasks for the in-process harness

The deliverables are listed in design Decision 1. Decisions 2 to 6 define the contracts and Decision 7 gives the acceptance cases. Keep changes within those files and the conditional timing refresh in Decision 8. Preserve existing exports, product sources, workflows, published files and version metadata.

Use the normal test preload and temporary fixtures. Prove each new behaviour with a failing case before making it pass. Use synthetic inputs or disposable copies for known violations. Keep tracked files and real user state out of failure experiments. Record counts, times and discrepancies under Records. Historical counts in Context can drift.

## 0. Existing behaviour

- [ ] 0.1 Run `bun test <file>` three times for each of the five paths in Decision 6 before changing them. Record titles, passing tests, `expect()` counts and the fastest wall-clock time per file. A failed run cannot serve as the baseline.
- [ ] 0.2 Run `bun test tests/cli/run-cli-helper.test.ts tests/helpers` and `bun test tests/cli/cli.test.ts tests/cli/brain.test.ts tests/cli/no-vault.test.ts`. Record the counts for both commands. A pre-existing failure must be identified separately.
- [ ] 0.3 Run `bun test tests/cli/store-only-feedback.test.ts` and check `git diff HEAD -- tests/cli/store-only-feedback.test.ts`. Require a pass and an empty diff throughout. Removing `subprocess: true` from feedback invalidates the persistence proof even if the test passes.

## 1. Command and tool isolation

- [ ] 1.1 Run `bun test tests/helpers/in-process-cli.test.ts` for Decisions 2 and 7. Require restoration, exit precedence, listener cleanup and all overlap cases. An uncaught exit ending the suite with code 7, a leaked interception stack, a stale tool count after rejection or a message naming only one operation must fail.
- [ ] 1.2 In a fresh invocation of the same command verify when `proper-lockfile` and `signal-exit` register their handlers relative to the first snapshot and first lock. Record the result. Preserve the handlers without warnings, priming or exempting permanent registrations if lazy. Removing an `exit` listener or leaving a command's signal listener must fail.
- [ ] 1.3 Repeat both commands of 0.2 after `runCli` delegates. All old cases and counts must be preserved, allowing only the new tests in the helpers directory. A concurrent in-process run accepted by the existing helper or a sequential run rejected after cleanup must fail the checks.
- [ ] 1.4 Run `bun test tests/helpers/in-process-mcp.test.ts` for Decisions 3 and 7. Require the vault, configuration, reach, scope, response and isolation cases. A tool error reported as success in the absence of a JSON-RPC error, an ignored configuration line or a hard-coded reach must fail.

## 2. Measurement

- [ ] 2.1 Run `bun test tests/scripts/outer-test-measure.test.ts` on the synthetic cases of Decisions 4, 5 and 7. Require exact counts, timing shares, samples and bounds. Missing a direct or indirect `spawnWithLimit(` call, looping on cyclic imports, including a multi-rule file in `stdin_only`, retaining a changed pair's verdict or producing null bounds for zero candidates must fail.
- [ ] 2.2 The same command must exercise the measurement CLI on isolated trees. Require exit 0 on valid input and exit 1 with a named diagnostic, empty stdout and no baseline change for each invalid input in Decision 7. Printing a diagnostic and exiting 0 must fail.
- [ ] 2.3 Run `bun run outer-tests:measure`. Require one JSON report and no baseline write. Record the figures corresponding to Context 9 to 11. A missing platform or a share calculated from stale paths fails acceptance.

## 3. Five conversions

- [ ] 3.1 Run `git diff HEAD -- tests/cli/` and check every row of Decision 6. All empty `stdin` options in the four named files and all `subprocess: true` options in `discipline-report.test.ts` must be gone. Keep the scope request, both writer requests and both CLI forwarding cases as children. Only the no-option launch case moves to `mcpHarness`. Repeat 0.3. Stop and report the case if any listed removal fails or any required child is lost, including on Windows.
- [ ] 3.2 Repeat 0.1 on the converted files. Require the same titles, order, timeouts, passing tests and expectation counts. Record the times alongside the original values. Dropping the reply assertion without a corresponding outcome assertion must fail.
- [ ] 3.3 Run the `bun -e` command in Decision 7, The conversions, once per file. Require exit 0, the same counts and a time no greater than twice the fastest time from 3.2 plus two seconds, always under 20 seconds. A fixture waiting for EOF must fail the command.

## 4. Recorded baseline

- [ ] 4.1 Run `bun run outer-tests:measure --write` on the final test tree. Read each sampled pair and record a verdict and a reason of at least 20 characters. Repeat the command. Require identical verdicts and reasons, no `unjudged` entry and the bounds of Decision 5. A lost verdict or mismatched estimate fails acceptance.
- [ ] 4.2 Run `bun run fmt:check` on the final tree and require exit 0. The saved `.github/outer-test-baseline.json` must conform to the repository formatter. An expanded short pair that the formatter collapses must fail.
- [ ] 4.3 Run `bun test tests/scripts/outer-test-measure.test.ts` including the baseline consistency check of Decision 7. Accept the recorded report and reject a copy with an inconsistent area count. Adding a test to a later tree must never require a baseline refresh.

## 5. Compatibility and report

- [ ] 5.1 Run each command in the local gate of `openspec/project.md`, plus `bun run catalog:check`, `bun run pack:check` and `bun run link-ratchet:check`. Require exit 0 throughout. A new test failure or a shipped test helper fails acceptance.
- [ ] 5.2 Check `git status --short --untracked-files=all` against Decisions 1 and 8. Require only the specified changes and OpenSpec artifacts. A product source change fails acceptance.
- [ ] 5.3 Record the measure, the conversion counts and times before and after, the retained children and reasons, and all check results. Apply Decision 8 to the Linux and Windows shard timings and repeat section 4 if a timing file changes.

## Records

Add results by task number during implementation.
