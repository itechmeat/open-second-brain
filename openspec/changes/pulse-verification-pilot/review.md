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
