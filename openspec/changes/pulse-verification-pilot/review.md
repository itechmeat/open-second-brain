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
