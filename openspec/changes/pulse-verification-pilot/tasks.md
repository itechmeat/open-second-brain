# Tasks for the pulse verification pilot

One pull request on `test/pulse-verification-pilot`. The property table in
the spec delta is the acceptance matrix. Decision numbers refer to `design.md`.

## Phases and what each may change

| Phase | Sections | Deliverables allowed | Bookkeeping allowed |
| --- | --- | --- | --- |
| Implementation | 0 to 6 | New protocol material in `verification/pulse/`, new tests and supporting commands in `tests/verification/pulse/`, the discovery case in `tests/scripts/verify-models-run.test.ts` and only the `verification` job in `.github/workflows/ci.yml` | Ticks in `openspec/changes/pulse-verification-pilot/tasks.md` and findings in its `review.md` |
| Archive | 7 | None | Move this change to `openspec/changes/archive/<date>-pulse-verification-pilot/` and create `openspec/specs/pulse-verification-pilot/spec.md` |
| After CI | Final section | Only the conditional timing files listed there | None |

Everything else stays outside this change. In particular leave the sample,
runner, manifests, lockfile, scripts, product tree and existing board and
store fixtures alone. Group files by the evidence they carry. The planning
target of 70 to 90 changed files includes the archive and is no acceptance
threshold. Share a trace when the complete execution is the same.

## Rules

- Run commands from the repository root. Use the existing pinned development tools. For real checks use Linux with Java and an isolated `QUINT_HOME` as in `verification/README.md`.
- Write a failing case first for each behavior. Use synthetic records and disposable directories from `tests/helpers/temp-dir.ts` or equivalent cleanup outside the checkout. Include failure paths in cleanup tests. Never edit a tracked input for a probe or touch real user state.
- Apply rules 6 to 11 of `docs/verification.md`. Classify an unexpected counterexample before changing anything. A product discrepancy leaves the affected claim open with its smallest reproduction. Do not fix it here, mask it with a precondition or bless it in a trace. State any weakening and its reason as a contract change.
- Keep tracked prose in English and use the full name Open Second Brain. Use the release decision in `proposal.md`.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, the module, verification and shard sections of `CLAUDE.md`, `docs/verification.md`, the sample and the sources of decision 1. Confirm the public fold and envelope types on the implementation base. Use existing doors for any dependency already declared. Record any path drift without moving product code.
- [ ] 0.2 Record `git status --short --untracked-files=all` and run `bun test tests/scripts/verify-models*.test.ts tests/verification/sample tests/core/pulse/fold.test.ts` as the baseline. Preserve unrelated changes.

## 1. Property evidence

- [ ] 1.1 Assemble the packet and the evidence records of decision 1. Work both sides of each decision 3 pair by hand. Tie each result to the exact input fact that changes it.
- [ ] 1.2 Test completeness against the delta's required ids and relationships with a temporary inventory. Remove a whole row and separately its source, second example, witness, patch and trace. Cross-wire a control, change a bound and duplicate an id. Each case must identify the missing or inconsistent evidence. Exercise the same check on the actual inventory. Keep the expected ids available after archive.

## 2. Bounded checks

- [ ] 2.1 Implement decisions 2 to 4. For each triple exercise the defective module and reachable witness as well as the ordinary model. Confirm controls reuse the same environment and predicate. Compare the hand expectations with the ordinary executions.
- [ ] 2.2 Adapt the shared discovery test as in decision 7. Prove it rejects an omitted protocol, an unexpected word and a non-sample result under `--only sample`. If another change extends that test, preserve its expectations and check the combined set in discovery order. Run `bun test tests/scripts/verify-models*.test.ts`.
- [ ] 2.3 Run `bun run verify:models --only pulse --json`. Require exit 0, exactly the matrix triples and the specified evidence for every result. Retain the report with the bounds, assumptions and versions. Record elapsed time with the command.

## 3. Export and conformance

- [ ] 3.1 Provide the decision 5 export through `bun tests/verification/pulse/traces.ts --out <empty-temp-dir>`. Require a fresh destination and a complete deterministic collection. Compare two independent exports for identical parsed values. Change one choice in a temporary result and prove the comparison fails. An occupied destination must be refused without overwriting its contents.
- [ ] 3.2 Keep the ordinary model runs under `verification/pulse/traces/`. Run `bun tests/verification/pulse/traces.ts --check` for read-only rederivation and replay. It must exit 0. Support `--check --dir <copy>` for a temporary collection. Alter only an intermediate expected value there and require nonzero exit naming its trace and step. Separately test each refusal in decision 5, a disabled action in a temporary model copy and a failed export. No fallback to saved results.
- [ ] 3.3 Exercise the real adapter with the kept traces. On synthetic inputs substitute a fold that returns one wrong mapped value at a time, an extra item, reversed answers, repeated rejections, an absent null or a wrong initial state. Assert the diagnostic in the delta even when the next step agrees. Record the calls and detect a missing prefix, a reordered input, a lost duplicate and a changed time.
- [ ] 3.4 Test the path rules of decision 7 with synthetic Windows and Linux paths, spaces, both line endings, wrong case and a similar sibling name. Valid inputs agree and incorrect inventory names fail on either platform.

## 4. Generated checks and defects

- [ ] 4.1 Implement decision 6. For every counter run the same assertion with a generator unable to reach that situation and see it fail. Prove shrink reproduction with the reported seed and path.
- [ ] 4.2 Apply each patch in isolation. Report property, trace, failure position and named wrong result for each. Exercise a clean copy as a surviving fault, the wrong property, a wrong loaded path, a broken import, timeout, repeated or missing patch context and attempts to leave the copy by relative path, drive path and link. The proof must reject each independently and leave the originals unchanged.
- [ ] 4.3 Run `bun test tests/verification/pulse --timeout 60000` without Java or checker execution. Require all ordinary properties, counters, hand examples, replay and fault assertions to pass. The test of a fault passes only on the expected inner failure. Run the same command from a disposable copy of the project with dependencies available with one patch missing and require nonzero exit naming its property.

## 5. CI and a known violation

- [ ] 5.1 Add the read-only command of 3.2 to the existing verification job on every successful model run. Preserve the all-protocol command, failure propagation, report upload even on failure, sample self-test, cache, time limits and triggers. Test the effective job with a synthetic missing or nonblocking trace step. Both must fail the same assertion. If the job changes in parallel, keep all independent verification steps and recheck the combined job and report.
- [ ] 5.2 Copy `verification/pulse/` to `<temp>/verification/pulse/`. In the copied list retain just the `latestSeen` triple and set only the invariant's `file` and `main` to its control's. Run `bun run verify:models --root <temp> --only pulse --json` from the real root. Require exit 1, exactly one mismatch for `pulse/latestSeen`, all three actual words `FAIL` and no input error. Exit 2, a different violation or an inconclusive result fails this proof.
- [ ] 5.3 Run `bun run verify:models --json` and `bun run verify:models --self-test`. Both exit 0 with every protocol represented in the first report and only the deliberately broken sample in the second. Check `bun test tests/scripts/ci-scope.test.ts tests/scripts/ci-validate-shards.test.ts tests/scripts/verify-models*.test.ts tests/verification`.

## 6. Acceptance

- [ ] 6.1 Run the local gate in `openspec/project.md`, then `bun run boundaries:check -- --base origin/main`, `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`. Require success without updating any baseline.
- [ ] 6.2 Compare `git diff --name-only origin/main...HEAD`, `git diff --name-only HEAD` and `git status --short --untracked-files=all` with the starting state and phase table. An unrelated new path attributable to the change or a left-over checker output fails scope acceptance.
- [ ] 6.3 Record commands and results, property statuses, coverage counts, fault evidence, time and tool versions, limits of the claim and any deviations. Run `openspec validate pulse-verification-pilot --strict`.

## 7. Archive in the same pull request

- [ ] 7.1 Once implementation acceptance is complete, close the archive checklist for the move and run `openspec archive pulse-verification-pilot --yes`.
- [ ] 7.2 Require `openspec validate pulse-verification-pilot --type spec --strict` and verify that the archive diff matches only the bookkeeping column. A missing capability or a change to the board specification fails this check.

## After CI in the same pull request

Require the Linux verification job, including trace freshness, to succeed
and compare the uploaded report with the log. Missing pulse ids, unexpected
words or a missing report fail acceptance. Check the ordinary test shards
on both platforms. A platform failure stays visible.

- If any added Windows test file takes more than 5000 ms, run `.github/scripts/windows-timings.sh <run-id>` once for that run to refresh `.github/windows-test-timings.json`. Otherwise leave it unchanged.
- If the Linux `validate-tests` shard summaries drift apart, refresh `.github/linux-test-timings.json` with `.github/scripts/linux-timings.sh <run-id>`. Otherwise leave it unchanged.
- Use each platform's own complete run. If either file changed in parallel, start from its latest base version and rerun the corresponding script, preserving unrelated entries. Never hand-merge durations. Verify that each qualifying new path appears with exact spelling and that no other file changed.
