# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md`, `docs/verification.md` and this folder.

## Rules

1. The tests of section 1 that concern a file are green before that file changes. A property test that fails on the present code is a finding: state it in the design and repair it before the slices that touch its file.
2. Never read or write real user state, start an agent or ask a model. Each test uses temporary folders for the vault, the store, the state and the home. Synthetic data only.
3. Keep evidence of a run under one temporary folder outside the checkout and remove it at the end. Disabled-behaviour runs, catch lines and load sets go into `evidence.md` of this folder.
4. Write the failing test first. Keep every new file below 700 lines. Move no file and leave no shim.
5. Compare loads as sets. A file that Decision 6 does not name for a point, or a total above the base at a hook or a foreign route, stops the slice. No pin is raised and no census is loosened.
6. No new `require`, `createRequire` or other alternate loading form under `src`. No dynamic import inside an operation that writes.
7. When a figure or a list differs from the design, the measurement holds and the design is corrected in the same pull request.

## Order of the slices

**Can start now.** These slices share no file with the open work on search, except where the table says so. Compare the file lists with the open branches again before a slice starts:

| Slice | Files it touches |
| --- | --- |
| 1.1 to 1.5 | new tests and cases |
| 2.1 | the direction test |
| 2.3, the half of the cross-topic ledger | `dream-plan-cross-topic.ts`, `replay/ledgers.ts`, the new `replay/window-ledgers.ts` |
| 3.1 | `trigger/record.ts` |
| 7.1 to 7.4 | `verification/dream-owner/`, `tests/verification/dream-owner/`; the adapter imports inner files until 7.5 |

**Wait for part 1 of search:** 2.2, the other half of 2.3, 3.2, 3.5, 3.6, and the groups of rules and policy in 3.3. The refusals need `MissingOperationError`, and the files overlap.

**Wait for part 2 of search:** section 4, then sections 5, 6, 8 and 9. Nothing waits for store migration (design Decision 10). Section 4 needs the ports of 3.4 to 3.6, and section 5 needs the opener of 6.1, so 6.1 comes before it. Pins and baseline files are regenerated on the merged base, not in the early slices.

## 0. Base

- [x] 0.1 Measure files, names, edges, carried entries, catches, hooks and routes. The results stand in the design.
- [ ] 0.2 Repeat all of it on the merged base with the commands of the design's context and `--save`. Add the staged forms that succeed, `settings set dream.auto`, `store init`, `brain_brief` with its dry pass and a day that is due. Find the owner of the two link candidate names. Correct the design. Done: the saved base, the staged forms and the setting. Open: `store init` with an owner and `brain_brief` as traces against the base.
- [ ] 0.3 Record the reports of Decision 9, item 6, and the set and order of the work operations at every surface. Run the dream suites, `tests/verification/dream-owner` and `bun run verify:models --only dream-owner --json`. Record counts and the checksums of the evidence folder. Done: the reports, the suites and the checks. Open: the order of the work operations at every surface as one record, and the checksums, because the folder is not kept.

## 1. Safety properties (design Decision 2)

- [x] 1.1 Run the tests of both corrections on the merged base before any code moves. They stay unchanged through every slice.
- [x] 1.2 Run each test named in the table of held properties alone, and once with its guard removed. Correct a row that names the wrong test.
- [x] 1.3 G1: the interrupted pass on a brain without a store.
- [x] 1.4 G2 and G3: the failed snapshot and the restore.
- [x] 1.5 G4: the bundle applied and not archived, in `dream-stage-lifecycle.test.ts`.
- [x] 1.6 G5 for `dream run`, the lane, the tools, the scan and the staged forms, with the scope of the correction in place. The second run, without the scope, lists the calls that lack a parameter; at the end of section 3 only the calls of other units that Decision 4 lists are left.
- [x] 1.7 G7: two brains in one process, with a failed claim release in each.

## 2. Names and ledgers (design Decisions 3 and 6)

- [x] 2.1 Write `tests/contract/dream-direction.test.ts` with the measured edges as its list.
- [x] 2.2 Move the names of Decision 3 to their homes, with a test of equal results for the time forms. Update the inventory of `tests/contract/kernel-doors.test.ts`, `docs/modules/core/paths.md` and `docs/modules/core/text.md`, delete the exception of `core/brain/sessions`, and compare the load set of every point that loads one of the names.
- [x] 2.3 Cut the two ledger readers into `replay/window-ledgers.ts`. Compare the load sets of `set-primary`, `brain note`, `store status` and `active-inject`.

## 3. Ports (design Decision 4)

Each of 3.4 to 3.6 begins with the failing rows of G6 for its port and brings the catches around it.

- [x] 3.1 The two lazy loads of the local lock in `trigger/record.ts` become static imports. The load sets of every traced point stay equal.
- [x] 3.2 The refusal helpers and the two error classes that become subclasses.
- [x] 3.3 Add the read groups `dreamPass` and `dreamScan` of rules, `dreamSettings` of policy, with door tests, group types and lines of the contract pages. The group `laneRepair` belongs to the change that declares `core/store-migration` (design Decision 10); until then `dream.ts` imports the repair itself.
- [x] 3.4 D1 and D2 with `pass-operations.ts`; then every caller of a pass and of the scan, tests through one fixture. Write `tests/contract/dream-operations.test.ts`.
- [x] 3.5 D3, D4, D5 and D7. Remove every ambient read the command of the context lists. Pass the configuration as a value through every call the second run of G5 names, among them those of `replay/window.ts`, `dream-report.ts` and `queue/decision-executor.ts`; add no use of `withConfigFile`. Exercise a live, a stopped and a reused process number.
- [x] 3.6 D6 and the groups of the decision model in the two executors and the status. Compare prompts, limits, thresholds and records with the base through a fake provider and a fake launcher.
- [x] 3.7 `requireDreamPass` in the group `pass`, called by the four entries of a live run before the closed questions are prepared, with a case for each in `tests/contract/dream-callers.test.ts`.

## 4. Refusals (design Decision 5)

- [x] 4.1 One line of evidence for each catch of the unit and of its callers. A line without a case of G6 gets one.
- [x] 4.2 The callers of rule 3 check their members before their block of best effort: `brain reject` before the retirement, the doctor before its loop, `ensure-current.ts`, the summary, the brief and the lane.
- [x] 4.3 The hook, the server and the worker of Decision 5: a missing member leaves the injection, the handshake and the claim intact and is on standard error by name.

## 5. The day check (design Decision 6)

- [x] 5.1 After 6.1. Split `trigger/check.ts` into the look and the due step, without `require`, together with its two callers: the session hook awaits the due step only when the look asks for it, and the server marks the day before it waits, reads the stamp again after it, and takes the mark back on a failure. `handleInitialize` is awaited.
- [x] 5.2 Tests: a closed day loads and writes nothing new, a due day starts one worker, two parallel calls start one worker, a stale server starts none and looks again, a note that did not reach the session is shown later.

## 6. Door and consumers (design Decision 7)

- [x] 6.1 Write `index.ts`, `open.ts` and `tests/contract/dream-door.test.ts`.
- [x] 6.2 Move the commands, then the tools and the server, then the lane and `review-candidates.ts`. Compare load sets after each step.
- [x] 6.3 `brain settings` and the settings tool load the group `forget` before the write, only when `resolveSettingName` gives `dream.auto`; test the prefixed and the padded name. The writers that never write that key pass the operation that raises.
- [x] 6.4 Turn the type imports of recorded importers to the door. Pin the recorded edges.
- [x] 6.5 Write `tests/cli/dream-routes.test.ts`. Lower pins with slack. State the times.
- [x] 6.6 The members of the group `queue` the board's part of a pass takes, and the context of a work operation with `work` and `boardReads`, built in one place; the hook `beforePass` ends. Tests: `tests/core/brain/dream-queue/queue-additions.test.ts` and `tests/core/brain/dream-pass-steps.test.ts`.
- [x] 6.7 The members of the group `queue` and the group `executors` the topics take, pinned with what `queue` leaves unloaded.

## 7. Protocol evidence (design "Contract and tier 2 evidence")

- [x] 7.1 The convergence row with its control and witness; correct `invariants.md`, `decisions.md` and `checks.json`.
- [x] 7.2 The second variant of the quiescence row, the two added schedules, the delivery of coverage alone, and their controls and witnesses. Correct `mapping.md`.
- [x] 7.3 The adapter and the replay of the 24 traces and the added ones.
- [x] 7.4 The seeded faults of the design, their runner and the counters.
- [x] 7.5 The adapter imports the door only.
- [x] 7.6 Compare checks, bounds, controls and traces of the base with the head: none is missing or weaker.

## 8. Declaration (design Decision 8)

- [x] 8.1 Correct the four rows of `docs/module-store-remainder.md` from the importers of each file; the two setting keys join the present row of their file, owner and layer.
- [x] 8.2 Write `module.json` from the measurement, without `forbidExternal` and with its condition on the contract page, write `accepted-loads.json` from the growth Decision 6 names, settle `hypothesis` of the catalogue row, regenerate the baseline, and write `docs/modules/core/dream.md` with its seven promises, each with its test. Update the contract pages of the four neighbours and the catalogue files the checks name.

## 9. Acceptance

- [x] 9.1 Run the violations of Decision 1 in a disposable copy.
- [x] 9.2 Run `bun run boundaries:check`, `bun run boundaries:measure -- --module core/dream --compare` against the saved base, `bun run fmt:check`, `bun run check:paths:strict`, `bun run catalog:check`, `openspec validate dream-door --strict`, the full suite, the Python plugin tests if a tool description changed, and `bun run verify:models --only dream-owner --json`.
- [x] 9.3 Compare the recorded reports. Remove the evidence folder and every temporary worktree.
