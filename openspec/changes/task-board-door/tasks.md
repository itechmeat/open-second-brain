# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md` and this folder.

## Rules

1. The tests of section 1 that concern a file are green before that file changes. A property test that fails on the present code is a finding: state it in the design and repair it first.
2. Never read or write real user state, start an agent or ask a model. Each test uses temporary folders for the vault, the store, the state and the home.
3. Keep evidence of a run under one temporary folder outside the checkout and remove it at the end. Disabled-behaviour runs, catch lines and load sets go into `evidence.md` of this folder.
4. Write the failing test first. Keep every new file below 700 lines. Move no file and leave no shim.
5. Compare loads as sets. A file that Decision 6 does not name for a point, or a total above the base, stops the slice. No pin is raised and no census is loosened.
6. No `require`, no dynamic import outside `open.ts` in the module, and none inside an operation that writes.
7. When a figure or a list differs from the design, the measurement holds and the design is corrected in the same pull request.

## Order of the slices

File names without a folder are files of `src/core/board/`.

**Can start now.**

| Slice | Files it touches | Shared with |
| --- | --- | --- |
| 1.1 to 1.7 | new test files; one case in `tests/core/board/dream-operations.test.ts` | nobody |
| 2.1 regular files, transcript head, time | `regular-file.ts`, `state-destination.ts` (both deleted), `board-candidates-operation.ts`, `board-item-spec.ts`, `obsidian.ts`, `provenance.ts`, `session-logs.ts`, `session-paths.ts`; `hooks/lib/transcript.ts`; `src/cli/launcher.ts`, `launcher-entries.ts`, `launcher-layout.ts`, `launcher-lock.ts`; `src/core/install/launcher-entry-state.ts`, `launcher-layout.ts`; `src/core/pages/html-state.ts`, `pulse/web-page.ts`; `src/core/pulse/outdated-marks.ts`, `snapshot.ts`; `src/core/brain/sessions/head.ts`, `module.json`; `src/core/paths/session-adapter.ts`, `index.ts` | the last three with slice 2.2 of `dream-door`; `web-page.ts` and the two pulse files with `pulse-board-door` |
| 2.2 fence and scoped key | `actions.ts`, `dream-step.ts`, `render-text.ts`, `session-block.ts`, `project.ts`, `project-resolver.ts` | nobody |
| 2.3 path helpers | `src/core/fs/path-inside.ts`, `index.ts`; `src/core/rules/gates/view-guard.ts`; `src/core/runtime/host-facts.ts`; `provenance.ts`, `session-logs.ts`, `board-candidates-operation.ts` | no neighbour's list names them |
| 2.4 settings table and vocabulary, with the tests that import a moved name | `src/core/paths/policy-vocabulary.ts`, `index.ts`; `src/core/brain/policy/settings-names.ts`, `board-settings.ts` (deleted); `src/mcp/brain/settings-tools.ts`, `board-tools.ts`; `src/cli/brain/verbs/board.ts`; `src/core/pages/html-state.ts`; `hooks/lib/board-receipt.ts`, `agent-context-blocks.ts`; `constants.ts`, `actions.ts`, `slices.ts`, `session-block.ts`, `render-text.ts`, `permissions.ts`, `read.ts`, `triggers.ts`, `projection-sources.ts`, `show-answer.ts` | the two files of paths and `settings-tools.ts` with `dream-door` |
| 3.1 memory by store | `board-candidates-operation.ts` | nobody |
| 3.2 host values | `src/core/paths/board-host.ts`, `src/core/install/board-host.ts`, `src/core/brain/sessions/discover.ts`; `show.ts`, `machine-settings.ts`, `project-resolver.ts`, `session-logs.ts`, `write.ts`, `route-completion.ts`, `dream-reads.ts` | nobody; the callers of a changed function change in the same slice, those that run a pass included |

Two lines run side by side: 2.1, 2.3, 3.1 and 2.2, 2.4. They meet in `src/core/paths/index.ts`, where each adds its own statement, and in `src/core/pages/html-state.ts`, where each changes its own import. 3.2 follows both. The tests of section 1 run beside all of them, and each precedes the slice that changes its file.

**Wait for the correction `dream-one-brain`:** 3.3 and the second run of 1.4. The correction changes `src/mcp/server.ts`, the commands under `src/cli/dream/`, `lane-tasks.ts` and the doctor's checks of the dream.

**Wait for `dream-door`:** section 4 and the last step of 5.2. Shared with it: `src/cli/brain/verbs/dream.ts`, `src/cli/dream/run.ts`, `src/mcp/brain/dream-tools.ts`, `src/mcp/dream-executor.ts`, `lane-tasks.ts`, `dream-pass-steps.ts`, `hooks/active-inject.ts`, `session-lifecycle.ts` and the queue files under `src/core/dream/`. Slice 3.3 touches `lane-tasks.ts`, `hooks/active-inject.ts` and `session-lifecycle.ts` too: its part in these three files follows `dream-door`.

**After sections 2 and 3:** 5.1 and the first steps of 5.2. Sections 6 and 7 come last.

**Neighbours.** Store migration shares no source file with this change; both change `docs/module-store-remainder.md` and the records under `boundaries/`. Topics shares no source file until one of the two is declared. The human view and the pulse board keep their edges into the board, so only the files of the table are shared. Generated lists are regenerated by the change that merges second: `boundaries/`, `docs/catalog/INDEX.md`, the pack manifest, and the inventory in `tests/contract/kernel-doors.test.ts` with its two contract pages.

## 0. Base

- [x] 0.1 Measure files, names, edges, carried entries, catches, state, hooks and routes, and remove each guard once. The results stand in the design.
- [ ] 0.2 Repeat it on the merged base with the commands of the design's context and `--save`. Trace a `store partition leave` that succeeds, and `brain note` and `brain pulse show` in forms that succeed. Correct the design.
- [ ] 0.3 Record, on one synthetic brain, the answers of every `brain board` subcommand and every action of the tool, the records, the device files, the summary of a pass and the order of the work operations at each surface.

## 1. Safety properties (design Decision 2)

- [ ] 1.1 G1: `tests/core/board/below-reach.test.ts`, one case for each function of the row, each run once with its guard removed. `boardHeldHere` gains its guard.
- [ ] 1.2 G2: reads of a second store in the apply of an answer.
- [ ] 1.3 G3: `tests/core/board/projection-quarantine.test.ts`, for a pledge, an obligation and a lane whose state cannot be read.
- [ ] 1.4 G4: `tests/contract/board-one-configuration.test.ts`. Before the correction is on the base it runs with one configuration in both places, and the decoy cases are added with the correction. The second run, without the scope, lists the calls that lack a parameter; at the end of section 4 it is green but for the calls the contract page lists.
- [ ] 1.5 G5 and G6: `tests/core/board/write-stops.test.ts`, for both forms of a brain and both stops.
- [ ] 1.6 G8: `tests/contract/board-two-vaults.test.ts`. The case of the memory of unreachable items is written with 3.1, failing first.
- [ ] 1.7 Run each test of the table of held properties alone. Correct a row that names the wrong test.

## 2. Names (design Decision 3)

- [ ] 2.1 Point the importers at the doors of files and paths, move the two readers of a transcript head, import the time form from the paths door, and delete the two forwarding files and the exception of `core/brain/sessions` for one of them.
- [ ] 2.2 Import the fence and the scoped key from the text door.
- [ ] 2.3 Move the three path helpers, with a test of equal answers for a missing path and for a link that leaves the vault.
- [ ] 2.4 Move the settings table, delete `board-settings.ts` of policy, and collect the vocabulary in `constants.ts`.
- [ ] 2.5 Each of 2.1, 2.3 and 2.4 updates the inventory of `tests/contract/kernel-doors.test.ts` and the contract page of the door it extends. Compare the load set of every point of Decision 6: no file arrives anywhere.

## 3. Inputs (design Decisions 4 and 5)

Each of 3.2 and 3.3 begins with the failing rows of G7 for its members and brings the catches around them.

- [ ] 3.1 The memory of unreachable work items becomes a map by store id.
- [ ] 3.2 The members of `BoardHost` and `SessionHost`, `claudeSessionRootsSettingOf(read)`, the structural types of a session root and of a repository layout, and every reader of the process inside the board, with every caller of a changed function. The three host errors become subclasses of `MissingOperationError`.
- [ ] 3.3 `BoardStoreSource`, `src/core/runtime/board-store.ts` and `tests/core/board/store-source-order.test.ts`; then every caller: the command and the tool, the briefs and the digest with their commands and tools, the doctor with its three entries, and after `dream-door` the session hook, `session-lifecycle.ts` and the lane. The path reaches every function of another module that takes one.

## 4. The daily pass (design Decision 5)

- [ ] 4.1 The group `queue` gains the members `BoardDreamInputs` names; the context of a work operation gains `work` and `boardReads`, in both places that make one; `beforePass` ends; the catches of the queue around an operation rethrow a missing operation; the group test, the types and the contract page of the dream follow.
- [ ] 4.2 `BoardDreamInputs` through `boardDreamPassStep`, `readBoardDreamLogs` and their callers in the commands, the tool, the executor and the lane. The step checks its inputs when it is made. `applyReads` ends.
- [ ] 4.3 Compare the records, the summary and the order of the operations with those of 0.3.

## 5. Door and consumers (design Decision 7)

- [ ] 5.1 Write `index.ts`, `open.ts`, `tests/helpers/board-groups.ts` and `tests/contract/board-door.test.ts`; teach the opener to `tests/helpers/opener-forms.ts`.
- [ ] 5.2 Move the importers in this order: the command of the board, the leave of the partition and the opener of the pulse page; the board tool and the capture tool; the hooks; last the two commands and the tool that run a pass, and the lane. Compare load sets after each step.
- [ ] 5.3 Turn the type imports of recorded importers to the door. Pin the recorded edges.
- [ ] 5.4 Write `tests/contract/board-loads.test.ts` and `tests/cli/board-routes.test.ts`. Write `accepted-loads.json` and the `route` figures. Lower the pins with slack.

## 6. Declaration (design Decision 8)

- [ ] 6.1 Write `tests/contract/board-seams.test.ts` and `tests/contract/board-promises.test.ts`.
- [ ] 6.2 Write `module.json` from the measurement, settle the catalogue row, regenerate the baseline, and write `docs/modules/core/board.md` with its seven promises, each with its test, and its three exceptions. Update the contract pages of the neighbours and the catalogue files the checks name.

## 7. Acceptance

- [ ] 7.1 Run the violations of Decision 1 and each guard of section 1 in a disposable copy.
- [ ] 7.2 Compare the recorded answers, records and files of 0.3.
- [ ] 7.3 Run `bun run typecheck`, `bun run lint`, `bun run pack:check`, `bun run boundaries:catalogue`, `bun run boundaries:check`, `bun run boundaries:measure -- --module core/board --compare` against the saved base, `bun run fmt:check`, `bun run check:paths:strict`, `bun run catalog:check`, `openspec validate task-board-door --strict`, the full suite, and the Python plugin tests if a tool description changed.
- [ ] 7.4 Remove the evidence folder and every temporary copy.
