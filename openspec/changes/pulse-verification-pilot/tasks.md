# Tasks for the pulse verification pilot

One pull request on `test/pulse-verification-pilot`. The property table in
the spec delta is the acceptance matrix. Decision numbers refer to `design.md`.

## Phases and what each may change

| Phase | Sections | Deliverables allowed | Bookkeeping allowed |
| --- | --- | --- | --- |
| Implementation | 0 to 6 | New protocol material in `verification/pulse/`, new tests and supporting commands in `tests/verification/pulse/`, the discovery case in `tests/scripts/verify-models-run.test.ts` and only the `verification` job in `.github/workflows/ci.yml` (plus, only if the recorded Decision 7 CI budget escalation is triggered after upfront factoring, either raising that job's `timeout-minutes` or updating `scripts/verification/runner.ts` and its unit tests for bounded concurrency or Apalache server reuse) | Ticks in `openspec/changes/pulse-verification-pilot/tasks.md` and findings plus verification run records in its `review.md` |
| Archive | 7 | None | Move this change to `openspec/changes/archive/<date>-pulse-verification-pilot/` and create `openspec/specs/pulse-verification-pilot/spec.md` |
| After CI | Final section | Only the conditional timing files listed there | None |

Everything else stays outside this change. In particular leave the sample,
runner (unless the recorded Decision 7 CI budget escalation is triggered),
manifests, lockfile, scripts, product tree and existing board and store
fixtures alone. Group files by the evidence they carry. The planning target
of 70 to 90 changed files includes the archive and is no acceptance threshold.
Share a trace when the complete execution is the same.

## Rules

- Run commands from the repository root. Use the existing pinned development tools. For real checks use Linux with Java and an isolated `QUINT_HOME` as in `verification/README.md`.
- Write a failing case first for each behavior. Use synthetic records and disposable directories from `tests/helpers/temp-dir.ts` or equivalent cleanup outside the checkout. Include failure paths in cleanup tests. Never edit a tracked input for a probe or touch real user state.
- Apply rules 6 to 11 of `docs/verification.md`. Classify an unexpected counterexample before changing anything. A product discrepancy leaves the affected claim open with its smallest reproduction. Do not fix it here, mask it with a precondition or bless it in a trace. State any weakening and its reason as a contract change.
- Keep tracked prose in English and use the full name Open Second Brain. Use the release decision in `proposal.md`.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, the module, verification and shard sections of `CLAUDE.md`, `docs/verification.md`, the sample and the sources of decision 1. Confirm the public fold and envelope types on the implementation base. Use existing doors for any dependency already declared. Record any path drift without moving product code.
- [ ] 0.2 Record `git status --short --untracked-files=all` and run `bun test tests/scripts/verify-models*.test.ts tests/verification/sample tests/core/pulse/fold.test.ts` as the baseline. Preserve unrelated changes.

## 1. Property evidence

- [ ] 1.1 Assemble the packet and the evidence records of decision 1 (`source-packet.md`, `invariants.md`, `decisions.md` and `mapping.md`). In `decisions.md` include the machine-checked per-id table of full bounds (devices, readers, alphabet, time choices and steps) and assumptions keyed to `checks.json`, the excluded non-notice `shownWaiting` fallback branches and the `reopenOnce` fault scope. In `mapping.md` publish the lowercase device id dictionary (`dev-a`, `dev-b`, `dev-c`) and `buildRecord`/`verifyEnvelope` translation contract. Work both sides of all 15 decision 3 pairs by hand (including `archiveSuperseded`). Tie each result to the exact input fact that changes it.
- [ ] 1.2 Test completeness against the delta's 15 required ids and relationships with a temporary inventory. Check quoted headings and clauses inside `verification/pulse/source-packet.md` without asserting that the unarchived path `openspec/changes/pulse-repair/specs/pulse-board/spec.md` exists (so the test stays green after `pulse-repair` archives into `openspec/specs/pulse-board/spec.md`). Validate `verification/pulse/decisions.md`'s structured per-id bounds and assumptions table against every invariant id and `maxSteps` in `checks.json`. Remove a whole row and separately its source, second example, witness, patch, trace and per-id `decisions.md` entry. Cross-wire a control, change a bound and duplicate an id. Each case must identify the missing or inconsistent evidence. Exercise the same check on the actual inventory. Keep the expected ids available after archive.

## 2. Bounded checks

- [ ] 2.1 Implement decisions 2 to 4 using upfront factored per-row (or tightly scoped per-topic) bounded Quint modules importing shared pure merge definitions (mirroring both archive guards of `src/core/pulse/fold.ts`: admission rejection and `finishItem` effective-archive filtering), parameterized on `guided` and schedule constants per decision 5. For each of the 15 triples (45 pulse checks, including `archiveWinner` and `archiveSuperseded`) exercise the defective module and reachable witness as well as the ordinary model. Confirm controls reuse the same environment and predicate. Compare the hand expectations with the ordinary executions.
- [ ] 2.2 Adapt the shared discovery test as in decision 7 for all 15 pulse triples (45 checks) plus the 3 sample checks. Prove it rejects an omitted protocol, an unexpected word and a non-sample result under `--only sample`. If another change extends that test, preserve its expectations and check the combined set in discovery order. Run `bun test tests/scripts/verify-models*.test.ts`.
- [ ] 2.3 Run `bun run verify:models --only pulse --json`. Require exit 0, all 15 matrix triples (45 checks) and the specified evidence for every result. Record the command output, tool versions, per-check and total elapsed wall-clock times, and reference to the validated per-id bounds and assumptions table in `verification/pulse/decisions.md` inside `openspec/changes/pulse-verification-pilot/review.md`. Verify warm pulse timing early against the decision 7 300-second combined warm budget (leaving headroom for sample, self-test and pure-JavaScript trace rederivation); if measured pulse warm time threatens the ceiling, tighten module factoring or apply the recorded decision 7 contract-change escalation before continuing.

## 3. Export and conformance

- [ ] 3.1 Provide the decision 5 guided export through `bun tests/verification/pulse/traces.ts --out <empty-temp-dir>`, running each per-row module's guided instantiation (`guided = true`) via pinned `quint run --mbt --max-samples=1 --max-steps=<N> --out-itf=<path>`. Add a structural test in `tests/verification/pulse/` verifying that `guided` narrows only choice selection and schedule indexing and alters no guard, fold rule or observation definition. Keep unit tests of `traces.ts` under `tests/verification/pulse/*.test.ts` strictly Quint-free by injecting a stand-in exporter: require a fresh destination, refuse an occupied destination without overwriting its contents, compare two independent exports for identical parsed values, prove a single modified choice fails comparison and test every decision 5 refusal.
- [ ] 3.2 Generate and keep the ordinary model runs under `verification/pulse/traces/`, then run `bun run fmt` (or emit `oxfmt`-clean JSON) so `bun run fmt:check` stays green. In the Linux verification environment with pinned Quint, run `bun tests/verification/pulse/traces.ts --check` for read-only real-Quint rederivation and replay (must exit 0), run `--check --dir <copy>` with a modified intermediate expected value (requiring nonzero exit naming trace and step), and run the real-Quint disabled-action probe on a temporary model copy (confirming guided export deadlocks or truncates and fails with no fallback to saved results). Separately cover `--check --dir <copy>`, intermediate-state mismatch, disabled-action truncation, failed export and every decision 5 refusal in `tests/verification/pulse/*.test.ts` using the injected stand-in exporter so ordinary test shards never spawn Quint.
- [ ] 3.3 Exercise the real adapter with the kept traces, building every concrete `StoreRecord` with `buildRecord` using legal lowercase device ids (`dev-a`, `dev-b`, `dev-c`) and asserting `verifyEnvelope(record).ok` is `true` before calling `foldPulse`. Add negative cases proving an invalid envelope (such as an uppercase device id or a mismatched body checksum) is refused before reaching `foldPulse`. On synthetic inputs substitute a fold that returns one wrong mapped value at a time, an extra item, reversed answers, repeated rejections, an absent null or a wrong initial state. Assert the diagnostic in the delta even when the next step agrees. Record the calls and detect a missing prefix, a reordered input, a lost duplicate and a changed time.
- [ ] 3.4 Test the path rules of decision 7 with synthetic Windows and Linux paths, spaces, both line endings, wrong case and a similar sibling name. Valid inputs agree and incorrect inventory names fail on either platform.

## 4. Generated checks and defects

- [ ] 4.1 Implement decision 6 for all 15 rows, constructing every generated `StoreRecord` via `buildRecord` with legal lowercase device ids and verified envelopes. For every counter run the same assertion with a generator unable to reach that situation and see it fail. Prove shrink reproduction with the reported seed and path.
- [ ] 4.2 Apply each of the 15 patches in isolation by staging only `src/core/pulse/fold.ts` in a disposable directory outside the checkout, validating and applying the unified diff to that unmodified single file first, verifying text change, then rewriting `fold.ts`'s direct relative specifiers to absolute `file://` URLs pointing into the checkout's `src/` (or declared doors) before dynamic import. Prove which copy loaded without adding a production seam by establishing clean staged copy parity first, asserting strict function-identity inequality between staged `foldPulse` and checkout `foldPulse`, and confirming the loader rejects any path resolving outside the disposable temp root. Report property, trace, failure position and named wrong result for each patch. Exercise a clean copy as a surviving fault, the wrong property, a wrong loaded path, a broken import, timeout, repeated or missing patch context and attempts to leave the copy by relative path, drive path and link. The proof must reject each independently and leave the originals unchanged.
- [ ] 4.3 Run `bun test tests/verification/pulse --timeout 60000` without Java or Quint execution (all `traces.ts` unit tests run through the injected stand-in exporter). Require all ordinary properties, counters, hand examples, structural `guided` check, replay and all 15 fault assertions to pass. The test of a fault passes only on the expected inner failure. Verify the missing-patch failure via a configurable faults or protocol directory pointing at a small temporary copy of `verification/pulse/` with one patch removed (without copying the whole repository), requiring nonzero exit naming its property.

## 5. CI and a known violation

- [ ] 5.1 Add the read-only command `bun tests/verification/pulse/traces.ts --check` of 3.2 to the existing Linux `verification` job in `.github/workflows/ci.yml` on every successful model run. Preserve the all-protocol command, failure propagation, report upload even on failure, sample self-test, cache, triggers and the 10-minute job timeout (unless the recorded decision 7 contract-change escalation raises `timeout-minutes` to preserve twofold headroom). Test the effective job with a synthetic missing or nonblocking trace step. Both must fail the same assertion. If the job changes in parallel, keep all independent verification steps and recheck the combined job and report.
- [ ] 5.2 Copy `verification/pulse/` to `<temp>/verification/pulse/`. In the copied list retain just the `latestSeen` triple and set only the invariant's `file` and `main` to its control's. Run `bun run verify:models --root <temp> --only pulse --json` from the real root. Require exit 1, exactly one mismatch for `pulse/latestSeen`, all three actual words `FAIL` and no input error. Exit 2, a different violation or an inconclusive result fails this proof.
- [ ] 5.3 Run `bun run verify:models --json`, `bun run verify:models --self-test` and `bun tests/verification/pulse/traces.ts --check` on warm Linux cache. All three must exit 0, with every protocol represented in the first report, only the deliberately broken sample in the second, and combined warm elapsed time at or below 300 seconds (twofold headroom under the 10-minute `verification` job timeout). Record the timing breakdown in `openspec/changes/pulse-verification-pilot/review.md`; if measured warm time after factoring still exceeds 300 seconds, apply the recorded decision 7 contract-change escalation before acceptance. Check `bun test tests/scripts/ci-scope.test.ts tests/scripts/ci-validate-shards.test.ts tests/scripts/verify-models*.test.ts tests/verification`.

## 6. Acceptance

- [ ] 6.1 Run the local gate in `openspec/project.md` (including `bun run fmt:check`), then `bun run boundaries:check -- --base origin/main`, `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check` and `bun run check:hermes-scan`. Require success without updating any baseline.
- [ ] 6.2 Compare `git diff --name-only origin/main...HEAD`, `git diff --name-only HEAD` and `git status --short --untracked-files=all` with the starting state and phase table. An unrelated new path attributable to the change or a left-over checker output fails scope acceptance.
- [ ] 6.3 Record commands and results, property statuses, coverage counts, fault evidence, warm elapsed times and tool versions (paired with `verification/pulse/decisions.md`'s bounds and assumptions), limits of the claim and any deviations in `openspec/changes/pulse-verification-pilot/review.md`. Run `openspec validate pulse-verification-pilot --strict`.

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
