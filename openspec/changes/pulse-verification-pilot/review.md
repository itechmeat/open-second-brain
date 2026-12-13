# Review

The initial verdict required changes. The dispositions below describe the revised contract.

## Findings

1. BLOCKER applied. `design.md` Decision 5, `specs/pulse-verification-pilot/spec.md` and `tasks.md` 3.1, 3.2, 4.3 and 5.1 specify deterministic guided execution through `init` and `step` via `guided` and schedule parameters with `quint run --mbt --max-samples=1`, add a structural check that `guided` narrows only choice selection and schedule indexing, and separate stand-in unit tests in `tests/verification/pulse/` from real-Quint checks on Linux.
2. BLOCKER applied. `design.md` Decisions 4 and 7, `specs/pulse-verification-pilot/spec.md` and `tasks.md` (phase table, 2.1, 2.3, 5.1, 5.3) require upfront per-row Quint module factoring, set a 300-second combined warm budget under the 10-minute `verification` job timeout, and define the recorded contract-change escalation if measured warm time exceeds headroom.
3. MAJOR applied. `design.md` Decision 6 and `tasks.md` 4.2 and 4.3 stage only `src/core/pulse/fold.ts` in a disposable directory, validate and apply the patch to that unmodified copy before rewriting direct relative specifiers to checkout `file://` URLs, prove copy identity without production seams, and test missing-patch refusal against a small temporary copy of `verification/pulse/`.
4. MAJOR applied. `specs/pulse-verification-pilot/spec.md`, `design.md` Decisions 1 to 4 and `tasks.md` 1.1, 2.1, 2.2, 2.3, 4.1, 4.2 and 4.3 add companion row `archiveSuperseded` for the `E < Z < D` ordering and require the shared Quint fold to mirror both admission rejection and `finishItem` effective-archive filtering.
5. MAJOR applied. `design.md` Decisions 2, 5 and 6, `specs/pulse-verification-pilot/spec.md` and `tasks.md` 1.1, 3.3 and 4.1 map devices A, B, C to lowercase `dev-a`, `dev-b`, `dev-c`, build every concrete record via `buildRecord`, assert `verifyEnvelope(record).ok` before `foldPulse`, and add negative envelope refusal cases.
6. MINOR applied. `design.md` Non-Goals and Decisions 1 and 4 and `tasks.md` 1.1 exclude the two non-notice `shownWaiting` fallback branches in `decisions.md` and document that `reopenOnce`'s single control and patch target the losing-close guard while `D F L K` exercises the non-closed-round guard in model, traces, replay and properties.
7. MINOR applied. `design.md` Decisions 1 and 4 and `tasks.md` (phase table, 1.2, 2.3, 6.3) decouple completeness tests from the pre-archive `pulse-repair` path, anchor per-id rule 6 bounds and assumptions in `verification/pulse/decisions.md` validated against `checks.json`, and record verification command outputs and elapsed times in `review.md`.
8. MINOR applied. `design.md` Decision 5 and `tasks.md` 3.2 and 6.1 require formatting committed trace JSON with `bun run fmt` (or emitting `oxfmt`-clean JSON) and running `bun run check:hermes-scan` in the acceptance gate.

## Verdict after rework

Ready for implementation: yes

## Second review round

The second round required changes. It confirmed the first-round dispositions and found five points inside them. The dispositions below describe the revised contract.

1. MAJOR applied. Quint 0.35.0 defaults `quint run` to its Rust backend, which downloads an evaluator binary into `QUINT_HOME` that the `verification` job's fixed cache key would never save. `design.md` Decisions 5 and 7, the new requirement "Trace rederivation needs no solver and no download" in `specs/pulse-verification-pilot/spec.md` and `tasks.md` 3.1 and 5.1 now pin `quint run --backend typescript --mbt --max-samples=1 --max-steps=<N> --out-itf=<path> --main <instance> <file>`, keep the pure JavaScript claim true and add a stand-in unit test asserting `--backend typescript` in the exporter's argument array. A probe with the installed Quint 0.35.0 confirmed that the TypeScript simulator records `mbt::actionTaken` and `mbt::nondetPicks` and leaves `QUINT_HOME` empty.
2. MAJOR applied. `specs/pulse-verification-pilot/spec.md`, `design.md` Decision 7 and `tasks.md` 2.3 and 5.3 state the budget as half of the `verification` job's `timeout-minutes` in force (300 seconds at the current 10 minutes), so the requirement stays true on every escalation path, and the overrun scenario lists all three permitted escalations: raising the timeout, bounded runner concurrency and Apalache server reuse.
3. MINOR applied. The final `tasks.md` section reads the durations of `Model checks`, `Self-test of the model checks` and the new `Trace rederivation` step from the pull request's verification run, requires their sum to stay within half of the job timeout, records it in the archived `review.md` and treats an overrun like a local one; the phase table admits that record and the escalation. `tasks.md` 3.2 measures `traces.ts --check` and names bounded concurrency inside `traces.ts` as the in-scope remedy, which `design.md` Decision 7 repeats.
4. MINOR applied. `design.md` Decision 5, a new scenario for a guided choice outside the ordinary domain in `specs/pulse-verification-pilot/spec.md` and `tasks.md` 3.1 and 3.2 require every guided domain to be `<domain>.filter(c => not(guided) or c == <scheduled choice>)`, branch selection to be the added conjunct `not(guided) or <scheduled action at idx> == "<name>"` and the index update to be `idx' = if (guided) idx + 1 else idx`, with the structural test checking exactly these forms, a stand-in case and a one-time real-Quint probe for a scheduled choice outside its domain. The probe with the installed Quint showed that such a run stops early while Quint exits 0, so the exact length check fails export, and that reading past the schedule is a Quint runtime error rather than an empty domain; `design.md` Decision 5 records both.
5. MINOR applied. `design.md` Decision 6 and `tasks.md` 4.2 rewrite each relative specifier of the staged `fold.ts` to the `file://` URL of exactly the checkout file it resolves to from `src/core/pulse/`, never to a module door, and assert that each rewritten target's real path equals the checkout resolution.

## Verdict after the second round

Ready for implementation: yes

## Implementation record

### Findings of the implementation

1. The design premise that one `model.qnt` and one `controls.qnt` can hold
   every row within the budget is refuted by measurement. Apalache cannot
   instantiate a module with an operator (Quint 0.35.0 accepts the
   instance, Apalache's type checker rejects it), so a machine shared by
   all rows must choose the fold by the row's name, and Quint flattens
   every module of each file a check loads. On Linux with Quint 0.35.0:
   one check of a file of all fifteen ordinary models compiled in 19 s
   before Apalache started; one check of the shared machine choosing its
   fold by name took 24 s; one check of a single row file takes about 7.7
   s. The protocol therefore keeps each row in `verification/pulse/rows/<row>.qnt`
   with the modules `<row>Row`, `<row>Machine`, `<row>Model` and
   `<row>Control`, and `checks.json` names that file for all three checks
   of the row. This departs from the file names of rule 12 of
   `docs/verification.md`; `verification/pulse/decisions.md` records why,
   and `tests/verification/pulse/machines.test.ts` holds the fifteen
   machine, model and control copies identical apart from the row's names
   and the control's rule.
2. Contract change under rule 7 of `docs/verification.md`: the timeout of
   the `verification` job in `.github/workflows/ci.yml` is raised from 10
   to 30 minutes. Prompted by the measured warm time below (392 s for the
   model checks and the self-test, against a ceiling of half the timeout,
   300 s at 10 minutes) after the upfront factoring. 30 minutes is more
   than twice the measured time and leaves room for a slower runner and
   for the trace step still to come. `CHECK_TIMEOUT_MS` is unchanged.
3. A first full run reported `answerRound` and its control as
   `INCONCLUSIVE`: a reading helper of `records.qnt` and the row's
   invariant shared the name `answerRound`, which Apalache's type checker
   refused. A defect of the model, not of the product; the helper is now
   `roundOfAnswer`. No counterexample of any check was unexpected.
4. The hand-worked pairs of `verification/pulse/invariants.md` were
   compared with the ordinary folds of the model through a temporary Quint
   test outside the checkout (`quint test --backend typescript`, one run
   per row asserting both sides of its pair and the additional cases of
   `latestSeen`, `reopenOnce`, `retentionDue` and `repairClaim`): 15 of 15
   passed, and the same test with one expectation changed failed on that
   row.

### Baseline and path drift (tasks 0.1 and 0.2)

1. `foldPulse(input, { now })`, `StoreRecord`, `buildRecord`,
   `verifyEnvelope` and the declarations `PulseFold`, `FoldedItem`,
   `ItemFields`, `PulseClose`, `PulseAnswer` and `DueArchive` are where
   decision 1 names them. No product code moves.
2. `tests/scripts/verify-models*.test.ts` matches
   `tests/scripts/verify-models-run.test.ts` and
   `tests/scripts/verify-models-verdict.test.ts`;
   `tests/scripts/ci-scope.test.ts`, which task 5.3 names, does not exist.
3. The baseline run of those two files, `tests/verification/sample` and
   `tests/core/pulse/fold.test.ts` in the isolated environment gave 99 of
   100 passing; the one failure was the real-tree discovery case, which
   then assumed the sample alone and met the partial `verification/pulse/`
   of an interrupted earlier attempt. Task 2.2 replaces that case.
   `git status` held only that folder and an untracked runtime entry of
   the run engine under `.apb/`, which stays uncommitted.

### Verification run of the pulse protocol

Linux, Quint 0.35.0, Apalache 0.62.4, OpenJDK 25.0.5.1, Bun 1.4.4, warm
`QUINT_HOME`, in the isolated environment of the QA wrapper. The bounds
and assumptions of each id are the table of
`verification/pulse/decisions.md`, "Bounds and assumptions", which
`tests/verification/pulse/completeness.test.ts` holds to `checks.json`.

1. `bun run verify:models --json`: exit 0, 48 checks with their expected
   words (45 of pulse, 3 of the sample), no mismatch, no input error. Wall
   time 381 s; the pulse checks sum to 371.0 s, the sample to 10.7 s.
2. `bun run verify:models --self-test`: exit 0, "the bad model is caught",
   11 s.
3. Combined warm time of the two: 392 s. `bun tests/verification/pulse/traces.ts --check`
   does not exist yet (task 3), so the combined budget of task 5.3 is not
   measured in full.
4. Known violation (task 5.2): a copy of `verification/pulse/` with only
   the `latestSeen` triple and the invariant's `file` and `main` set to its
   control's, run as `bun run verify:models --root <temp> --only pulse --json`
   from the real root: exit 1, exactly one mismatch,
   `pulse/latestSeen: expected PASS, got FAIL`, all three actual words
   `FAIL`, no input error.

Per check, from the run of item 1:

| Check | Kind | Steps | Expected | Actual | Seconds |
| --- | --- | --- | --- | --- | --- |
| pulse/sameBoard | invariant | 5 | PASS | PASS | 10.9 |
| pulse/sameBoard-control | control | 5 | FAIL | FAIL | 8.3 |
| pulse/sameBoard-witness | witness | 5 | FAIL | FAIL | 8.3 |
| pulse/oncePerId | invariant | 4 | PASS | PASS | 7.5 |
| pulse/oncePerId-control | control | 4 | FAIL | FAIL | 8.7 |
| pulse/oncePerId-witness | witness | 4 | FAIL | FAIL | 8.0 |
| pulse/fieldMerge | invariant | 4 | PASS | PASS | 7.7 |
| pulse/fieldMerge-control | control | 4 | FAIL | FAIL | 7.3 |
| pulse/fieldMerge-witness | witness | 4 | FAIL | FAIL | 7.6 |
| pulse/shownShape | invariant | 4 | PASS | PASS | 7.9 |
| pulse/shownShape-control | control | 4 | FAIL | FAIL | 7.7 |
| pulse/shownShape-witness | witness | 4 | FAIL | FAIL | 7.7 |
| pulse/closeRank | invariant | 4 | PASS | PASS | 8.1 |
| pulse/closeRank-control | control | 4 | FAIL | FAIL | 7.6 |
| pulse/closeRank-witness | witness | 4 | FAIL | FAIL | 7.4 |
| pulse/latestSeen | invariant | 4 | PASS | PASS | 9.0 |
| pulse/latestSeen-control | control | 4 | FAIL | FAIL | 8.6 |
| pulse/latestSeen-witness | witness | 4 | FAIL | FAIL | 8.1 |
| pulse/afterAnswer | invariant | 4 | PASS | PASS | 8.4 |
| pulse/afterAnswer-control | control | 4 | FAIL | FAIL | 7.8 |
| pulse/afterAnswer-witness | witness | 4 | FAIL | FAIL | 8.3 |
| pulse/reopenOnce | invariant | 4 | PASS | PASS | 10.8 |
| pulse/reopenOnce-control | control | 4 | FAIL | FAIL | 10.4 |
| pulse/reopenOnce-witness | witness | 4 | FAIL | FAIL | 10.6 |
| pulse/roundFence | invariant | 4 | PASS | PASS | 9.6 |
| pulse/roundFence-control | control | 4 | FAIL | FAIL | 9.2 |
| pulse/roundFence-witness | witness | 4 | FAIL | FAIL | 9.0 |
| pulse/answerRound | invariant | 4 | PASS | PASS | 10.0 |
| pulse/answerRound-control | control | 4 | FAIL | FAIL | 9.5 |
| pulse/answerRound-witness | witness | 4 | FAIL | FAIL | 9.3 |
| pulse/retentionDue | invariant | 4 | PASS | PASS | 8.3 |
| pulse/retentionDue-control | control | 4 | FAIL | FAIL | 7.6 |
| pulse/retentionDue-witness | witness | 4 | FAIL | FAIL | 7.7 |
| pulse/archiveWinner | invariant | 4 | PASS | PASS | 8.1 |
| pulse/archiveWinner-control | control | 4 | FAIL | FAIL | 7.4 |
| pulse/archiveWinner-witness | witness | 4 | FAIL | FAIL | 7.8 |
| pulse/archiveSuperseded | invariant | 4 | PASS | PASS | 7.8 |
| pulse/archiveSuperseded-control | control | 4 | FAIL | FAIL | 7.9 |
| pulse/archiveSuperseded-witness | witness | 4 | FAIL | FAIL | 7.7 |
| pulse/firstClaim | invariant | 4 | PASS | PASS | 6.7 |
| pulse/firstClaim-control | control | 4 | FAIL | FAIL | 6.7 |
| pulse/firstClaim-witness | witness | 4 | FAIL | FAIL | 6.3 |
| pulse/repairClaim | invariant | 4 | PASS | PASS | 7.4 |
| pulse/repairClaim-control | control | 4 | FAIL | FAIL | 7.2 |
| pulse/repairClaim-witness | witness | 4 | FAIL | FAIL | 6.9 |
| sample/one-holder | invariant | 6 | PASS | PASS | 3.6 |
| sample/one-holder-control | control | 6 | FAIL | FAIL | 3.6 |
| sample/one-holder-witness | witness | 6 | FAIL | FAIL | 3.5 |

### Open work

Tasks 3 (trace export and replay), 4 (generated properties and seeded
faults), 5.1 (the trace step of the CI job), the trace part of 5.3, 6
(acceptance) and 7 (archive) are not done. Every row of
`verification/pulse/invariants.md` therefore stays **modelled**: none is
conformant or gated, and the completeness test refuses a row that claims
either without its seeded fault and kept traces.
