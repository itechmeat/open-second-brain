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

**Can start now.** These slices share no file with the open work on search and store migration, except where the table says so. Compare the file lists with the open branches again before a slice starts:

| Slice | Files it touches |
| --- | --- |
| The correction: F1, F2, F3 | `dream.ts`, `dream-apply.ts`, `dream-refresh.ts`, `dream-stage.ts`, `dream-step.ts` and new tests. F2 also needs one parameter in `dream-scan.ts`, where search changes an import; the later of the two is rebased |
| 1.1 to 1.4 | new tests and cases |
| 2.1 | the direction test |
| 2.3, the half of the cross-topic ledger | `dream-plan-cross-topic.ts`, `replay/ledgers.ts`, the new `replay/window-ledgers.ts` |
| 3.1 | `trigger/record.ts` |
| 7.1 to 7.3 | `verification/dream-owner/`, `tests/verification/dream-owner/`; the adapter imports inner files until 7.4 |

**Wait for part 1 of search:** 2.2, the other half of 2.3, 3.2, 3.5, 3.6, the groups of rules and policy in 3.3, and sections 4 and 5. The refusals need `MissingOperationError`, and the files overlap.

**Wait for both neighbours:** the groups of search and store migration in 3.3, 3.4, and sections 6, 8 and 9. Pins and baseline files are regenerated on the merged base, not in the early slices.

## 0. Base

- [x] 0.1 Measure files, names, edges, carried entries, catches, hooks and routes. The results stand in the design.
- [ ] 0.2 Repeat all of it on the merged base with the commands of the design's context and `--save`. Add the staged forms that succeed, `settings set dream.auto`, `store init`, `brain_brief` with its dry pass and a day that is due. Find the owner of the two link candidate names. Correct the design.
- [ ] 0.3 Record the reports of Decision 9, item 6, and the set and order of the work operations at every surface. Run the dream suites, `tests/verification/dream-owner` and `bun run verify:models --only dream-owner --json`. Record counts and the checksums of the evidence folder.

## 1. Safety properties (design Decision 2)

- [ ] 1.1 Run each test named in the table of held properties alone, and once with its guard removed. Correct a row that names the wrong test.
- [ ] 1.2 G1: the interrupted pass on a brain without a store.
- [ ] 1.3 G2 and G3: the failed snapshot and the restore.
- [ ] 1.4 G4: the bundle applied and not archived.
- [ ] 1.5 After the correction: G5 for `dream run`, the lane, the tools, the scan and the staged forms.
- [ ] 1.6 G7: two brains in one process, with a failed claim release in each.

## 2. Names and ledgers (design Decisions 3 and 6)

- [ ] 2.1 Write `tests/contract/dream-direction.test.ts` with the measured edges as its list.
- [ ] 2.2 Move the names of Decision 3 to their homes, with a test of equal results for the time forms. Remove `freshness-trend.ts` of the unit.
- [ ] 2.3 Cut the two ledger readers into `replay/window-ledgers.ts`. Compare the load sets of `set-primary`, `brain note`, `store status` and `active-inject`.

## 3. Ports (design Decision 4)

Each of 3.4 to 3.6 begins with the failing rows of G6 for its port and brings the catches around it.

- [ ] 3.1 The two lazy loads of the local lock in `trigger/record.ts` become static imports. The load sets of every traced point stay equal.
- [ ] 3.2 The refusal helpers and the two error classes that become subclasses.
- [ ] 3.3 Add the read groups `dreamPass` and `dreamScan` of rules, `dreamSettings` of policy and `correctionReads` of search, and the group `laneRepair` of store migration, with door tests, group types and lines of the contract pages.
- [ ] 3.4 D1 and D2 with `pass-operations.ts`; then every caller of a pass and of the scan, tests through one fixture. Write `tests/contract/dream-operations.test.ts`.
- [ ] 3.5 D3, D4, D5 and D7. Remove every ambient read the command of the context lists. Exercise a live, a stopped and a reused process number.
- [ ] 3.6 D6 and the groups of the decision model in the two executors and the status. Compare prompts, limits, thresholds and records with the base through a fake provider and a fake launcher.

## 4. Refusals (design Decision 5)

- [ ] 4.1 One line of evidence for each catch of the unit and of its callers. A line without a case of G6 gets one.
- [ ] 4.2 The callers of rule 3 check their members before their block of best effort.

## 5. The day check (design Decision 6)

- [ ] 5.1 Split `trigger/check.ts` into the look and the due step, without `require`, together with its two callers: the session hook awaits the due step only when the look asks for it, and the server marks the day before it waits.
- [ ] 5.2 Tests: a closed day loads and writes nothing new, a due day starts one worker, two parallel calls start one worker, a stale server starts none and looks again, a note that did not reach the session is shown later.

## 6. Door and consumers (design Decision 7)

- [ ] 6.1 Write `index.ts`, `open.ts` and `tests/contract/dream-door.test.ts`.
- [ ] 6.2 Move the commands, then the tools and the server, then the lane, `review-candidates.ts` and `init-store.ts`. Compare load sets after each step.
- [ ] 6.3 `brain settings` loads the group `forget` only for `dream.auto`.
- [ ] 6.4 Turn the type imports of recorded importers to the door. Pin the recorded edges.
- [ ] 6.5 Write `tests/cli/dream-routes.test.ts`. Lower pins with slack. State the times.

## 7. Protocol evidence (design "Contract and tier 2 evidence")

- [ ] 7.1 The convergence row with its control and witness; correct `invariants.md`, `decisions.md` and `checks.json`.
- [ ] 7.2 The adapter and the replay of the 24 traces.
- [ ] 7.3 The five seeded faults, their runner and the counters.
- [ ] 7.4 The adapter imports the door only.
- [ ] 7.5 Compare checks, bounds, controls and traces of the base with the head: none is missing or weaker.

## 8. Declaration (design Decision 8)

- [ ] 8.1 Correct the four rows of `docs/module-store-remainder.md` from the importers of each file.
- [ ] 8.2 Write `module.json` from the measurement, regenerate the baseline, and write `docs/modules/core/dream.md` with its seven promises, each with its test. Update the contract pages of the four neighbours and the catalogue files the checks name.

## 9. Acceptance

- [ ] 9.1 Run the violations of Decision 1 in a disposable copy.
- [ ] 9.2 Run `bun run boundaries:check`, `bun run boundaries:measure -- --module core/dream --compare` against the saved base, `bun run fmt:check`, `bun run check:paths:strict`, `bun run catalog:check`, `openspec validate dream-door --strict`, the full suite, the Python plugin tests if a tool description changed, and `bun run verify:models --only dream-owner --json`.
- [ ] 9.3 Compare the recorded reports. Remove the evidence folder and every temporary worktree.
