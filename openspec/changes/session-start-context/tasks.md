# Tasks

For every behaviour the check comes first, is run and seen failing, and the code follows. Tests run on temporary folders for every home, vault, store and configuration.

## 1. The search for the last dream digest (design D8)

- [x] 1.1 `tests/core/delivery/latest-digest-listing.test.ts`: the law over generated sets of day files of one and two devices, with the seeded fault, and the pair on the number of listings.
- [x] 1.2 `logDayReader` (`src/core/audit/log-days.ts`) keeps its one listing and hands it to `readLogDay`; a reader asked for one day lists nothing more than today.

## 2. The reads of a large store (design D9)

- [x] 2.1 `tests/core/store/unasked-log-lines.test.ts`: the law over generated logs (ordinary lines, blob bodies, compactions, repeated keys, escapes, foreign devices, unverified tails) with the two seeded faults.
- [x] 2.2 `src/core/store/read/log-events.ts` offers the peek of a typed read; `stream-read.ts`, `reader.ts` and the scan of `core/store-engine` carry it.
- [x] 2.3 A pass test in `tests/core/brain/log-days.test.ts` and one in `tests/hooks/active-inject-log-reads.test.ts`, then the event types of the start's log pass in `log-days.ts` and `hooks/active-inject.ts`.
- [x] 2.4 A test that two stores of one process keep receive floors of their own, then the remembered floor key in `resources.ts` of `core/store-engine`.

## 3. The view pass beside the start (design D10)

- [x] 3.1 `tests/hooks/view-render-worker.test.ts`: a pass due starts one process and renders nothing in place, two starts at once start one, none within the hour, equal bytes; the existing hook test follows the new division.
- [x] 3.2 The decision in `core/view`, the worker path in `hooks/view-render.ts`, the off variable in `tests/setup.ts`, the census lines of the detached start.
- [x] 3.3 The pass drops ledger rows as it reads (`src/core/view/pages.ts`), with a test that the pages are equal.

## 4. One switch for the prompt side (design D6)

- [x] 4.1 `tests/hooks/prompt-memory-switch.test.ts` and `tests/mcp/prompt-memory-switch.test.ts`: every lane with `deferred`, with `on` and without the variable; the tool list; the next ordinary start still shows the digest.
- [x] 4.2 `promptMemoryDeferred` in `src/core/config.ts`; the hooks named in D6; `initialize` in the server.
- [x] 4.3 The documents of the variable and of the hosts that filter their environment.

## 5. The state of the checkout in digests and handoffs (design D4)

- [x] 5.1 `tests/core/brain/session-workspace.test.ts`: written inside and outside a repository, hashes unchanged, no branch name and no remote in the stored bytes, nothing below local reach, no tool answer changed.
- [x] 5.2 The fingerprints and the probe behind the door of `core/project-history`; `appendUnderConfig`, `writeHandoffNote` and their entries (session end, tools, commands).
- [x] 5.3 Tests, then the repairs: the session id and the project of `o2b brain handoff`, the project of a digest written without one.

## 6. The stamp of the writing session (design D5)

- [x] 6.1 Tests: a note, a decision and a lifecycle event with and without a named session, and from a child session.
- [x] 6.2 `writer_session` on the three events; the store golden and the tool schemas stay or are rebuilt.

## 7. Bounded tails (design D5)

- [x] 7.1 `tests/core/store/stream-tail.test.ts`: the law with its fault, a line longer than the bound, a shard shorter than it, no entry in the list of seen shards.
- [x] 7.2 `tailBytes` in `readStreamRecords`.

## 8. Where the project stands (design D1 to D5)

- [x] 8.1 `tests/core/project-history/resume-drift.test.ts`, `resume-snapshot.test.ts` and a test of the block's cap and order; then the group `resume`.
- [x] 8.2 Tests, then `readNewestCommitSubjects` and the local branch lookup in `git/reader.ts`.
- [x] 8.3 `tests/hooks/session-resume.test.ts` over a store and over a vault: each scenario of `session-resume`; then `hooks/session-resume.ts`, its registration, `project_resume_enabled` with its environment variable, and its load pin.

## 9. A report when a staged write settles (design D7)

- [x] 9.1 The model `verification/settlement-report/` and its checks.
- [x] 9.2 `tests/verification/settlement-report/interleavings.test.ts` with the seeded fault of every sentence; example tests of the setting, private entries, reused ids, bulk staging, the 90 days and the limit of three.
- [x] 9.3 The group `settlement`, `onStaged` in `stageForReview`, `correlation_id` in the resolution row, `write_approval.report_settled`, the report in the hook.

## 10. Documents, generated files, figures

- [ ] 10.1 `docs/`, `CHANGELOG.md` under Unreleased, the feature catalogue, the Codex mirrors, the surface snapshots, the package list, the boundary records, the OpenClaw bundle, and the vendored schemas where a tool text changed.
- [ ] 10.2 Size and time of a start before and after, on the same store and machine.
