# Tasks for the pulse board door

Read `docs/module-conventions.md`, `docs/module-graduation.md`, `docs/verification.md`, then `proposal.md`, `design.md` and `specs/`.

## Rules

1. The base is the merged `search-door` with the correction `pulse-renumber-store`. `$T` is a temporary folder of your own; remove it at the end.
2. Tests use temporary stores from `tests/helpers/`, never the machine's configuration, vault or store.
3. Test first: see it fail for the reason it names, then write the code.
4. No file moves, no shim, no edit of a file under `boundaries/` or `tests/contract/snapshots/` by hand. `src/core/pulse/fold.ts` and `verification/pulse` except `mapping.md` stay byte-identical.
5. Record each disabled-behaviour run in `evidence.md` of this folder: test, behaviour disabled, command, failed assertion, restored result.
6. A difference from the design is written into the design with its reason before the code follows it.

## Order of the slices

No slice waits for an unfinished neighbour. The tables name the files a slice shares with one, so that the work can run side by side. File names without a folder lie in `src/core/pulse/`.

**Can start now, side by side:**

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| K correction | separate change | `handler.ts`, `src/core/pages/pulse/watch.ts`, their tests | no neighbour; H, I and J follow it |
| A safety tests | 1.1 to 1.4 | new files under `tests/core/pulse/` and `tests/contract/` | no one |
| B kernel names | 2.1 | `reply.ts`, `session-block.ts`, `checkpoint-plan.ts`, `identity.ts`, `records.ts` | no neighbour; H follows in `session-block.ts` |
| C policy group | 4.1 | `src/core/brain/policy/open.ts`, `src/core/brain/policy/index.ts`, `src/core/brain/policy/settings-write.ts`, `docs/modules/core/brain/policy.md`, the policy door test | `dream-door` adds a group to the same files |
| D server facts | 3.3 | `src/core/runtime/process-identity.ts`, `outdated-facts.ts`, `outdated-marks.ts`, its callers `src/mcp/stale-server.ts` and `src/core/pages/pulse/watch-state.ts`, `tests/core/pulse/outdated-server-list.test.ts` | no one |
| E runner | 3.4 | new `src/core/runtime/pulse-command.ts`, `trigger-run.ts`, the trigger part of `src/cli/brain/verbs/pulse.ts` | no neighbour; M follows in the command |
| F model port | 4.3 | `ask-verdict.ts`, `hooks/lib/pulse-ask-check.ts`, `scripts/pulse-ask-closings.ts` | no one; the hook also passes the reader of the configuration, so nothing waits for H |
| G protocol staging | 7.5 | `tests/verification/pulse/faults.ts`, `tests/verification/pulse/fault-loader.test.ts` | no one |

**Wait for another slice of this change:**

| Slice | Tasks | Waits for | Files | Shared with |
| --- | --- | --- | --- | --- |
| H host facts | 3.1, 3.2, 3.5 | K, B, D | `view-operations.ts`, `handler.ts`, `snapshot.ts`, `trigger.ts`, `rename.ts`, `move.ts`, `session-block.ts`, `project-names.ts`, `project-order.ts`, `identity.ts`, `seen.ts`, `adopt.ts`, `src/core/maintenance/pulse-operations.ts`; their callers `src/core/pages/pulse/watch.ts`, `src/cli/brain/verbs/pulse.ts`, `pulse-owner.ts`, `pulse-watch.ts`, `src/mcp/brain/pulse-tools.ts`, `context-active-tools.ts`, the hooks | `human-view-door`: `src/core/view/pulse-page.ts`, `src/core/view/render.ts`, `src/core/view/auto-render.ts`, `src/cli/view.ts` |
| I settings writers | 4.2 | C, H | `project-names.ts`, `project-order.ts`, `handler.ts`; their callers `seen.ts`, `src/core/pages/pulse/watch.ts`, `src/cli/brain/verbs/pulse-owner.ts`, `src/mcp/brain/pulse-tools.ts` | `dream-door`: the cut of `src/core/dream/trigger/forget.ts` |
| J refusals | 5.1 to 5.3 | E, F, I | the files of design Decision 5 | no one |
| L door, declaration | 6.1 to 6.5 | J | new `index.ts`, `open.ts`, `module.json`; `docs/module-catalogue.json`, `docs/module-store-remainder.md`, `boundaries/` | every module being declared; generated files are rebuilt after a rebase |
| M importers | 7.1 to 7.4, 7.6 | L, G | the importers of design Decision 7, `tests/verification/pulse/` | `task-board-door`: `src/cli/brain/verbs/pulse-watch.ts`; `dream-door`: `src/core/upkeep/maintenance/dream-pass-steps.ts` |

Only K, H, I and J touch `handler.ts`, one after the other. Whichever of two changes sharing a file merges second rebases; neither needs the other's result.

`store-migration-door` shares no source file with this change. Both may edit rows of `tests/mcp/shared/context-census.test.ts` and of `tests/core/architecture/migration-gate-census/table.ts`.

## 0. Base

- [x] 0.1 Confirm by name that `search-door` and `pulse-renumber-store` are merged. Run `bun run boundaries:check -- --base origin/main`.
- [x] 0.2 Repeat every figure of the design's Context and Decision 6 with its commands and `bun run boundaries:measure -- --save "$T/base"`. Trace also the stop hook with the model on, the watch service, the owner's subcommands and `o2b view`. Correct the design where a figure differs.
- [x] 0.3 Read every `catch` of the unit and of its callers, and list which can hide a missing member. Compare with the table of Decision 5.
- [x] 0.4 Save the digests of `fold.ts` and `verification/pulse`. Run the pulse suites, `bun run verify:models --only pulse` and `bun test tests/verification/pulse`; all pass before the first edit.
- [x] 0.5 Capture, for each subcommand and both operations of the tool, the answer, exit code and records on a fixed temporary store, with identifiers and times masked. Task 8.2 compares with it.

## 1. Tests first (design Decision 2)

- [x] 1.1 G1 and G2: a table of every writer, adopt and seen included, on a frozen store and under a held migration gate. Each case first proves that the writer reaches its append on a free store.
- [x] 1.2 G3: a pulse record in the private partition, checked in the answer, snapshot, index, page, block and change document.
- [x] 1.3 G5: `tests/contract/pulse-two-vaults.test.ts`, on present imports until the door exists.
- [x] 1.4 G7 and the expected failures of G4 and G6: `host-values.test.ts` and `missing-operation.test.ts`. They fail now and turn green with sections 3 to 5; they are merged only green.
- [x] 1.5 Report a row that is red for another reason and add it to the correction.

## 2. Names (Decision 3)

- [x] 2.1 Import the names of Decision 3 from their doors. A test compares each binding with the one used before.

## 3. Host values (Decision 4)

- [x] 3.1 Make both `require` functions of `view-operations.ts` check members, and let their error classes extend `MissingOperationError`.
- [x] 3.2 Add `PulseHostFacts` and fill it in `src/core/maintenance/pulse-operations.ts`. Keep the moment at which each value is read today.
- [x] 3.3 Move the raw readers of `/proc` to `process-identity.ts` and pass `user` as `{ home, account }`. Keep every privacy assertion of `outdated-server-list.test.ts`.
- [x] 3.4 Create `src/core/runtime/pulse-command.ts` with the runner and `pulseDispatcherHost()`, and pass it from the two trigger commands by a literal dynamic import.
- [x] 3.5 Convert the files of slice H, then every caller the type check names. `env` gives the environment of the connection being served.

## 4. Settings and model (Decision 4)

- [x] 4.1 Add the group `boardSettings` to the policy handle, with the two entry functions of Decision 4, its type, its line in `docs/modules/core/brain/policy.md`, the raised counts of its door test and the scenarios of the `policy-module` delta.
- [x] 4.2 Convert `project-names.ts` and `project-order.ts` to `PulseSettingsOperations`. Cut the import of `src/core/dream/trigger/forget.ts` unless that is already merged; a test proves that no board writer calls the raising member.
- [x] 4.3 Convert `ask-verdict.ts` to `PulseModelOperations`; the hook passes the members from the groups of the decision model.

## 5. Refusals (Decision 5)

- [x] 5.1 Check members first at each entry point, before its early returns.
- [x] 5.2 Rethrow `MissingOperationError` in every catch listed in 0.3 that runs before an append. At the hooks and at `context-active-tools.ts` name the member on standard error around the call into the board and go on; a test shows that a session start still gives its rules.
- [x] 5.3 `missing-operation.test.ts` covers each entry with each of its members, and asserts that nothing was read from, or written to, the store. The module listing shows no `inner` and no `host` line.

## 6. Door and declaration (Decisions 7 and 8)

- [x] 6.1 Write the door test and see it fail.
- [x] 6.2 Write `open.ts` and `index.ts`. Measure the closure of each group and join groups whose closures are equal.
- [x] 6.3 Write `module.json` from the measured lines and update the catalogue row.
- [x] 6.4 Correct the three rows of `docs/module-store-remainder.md` and the exceptions of other declared modules that name a file of the unit.
- [x] 6.5 Run `bun run boundaries:update -- --base origin/main`, `boundaries:check` and `boundaries:catalogue`.

## 7. Importers and protocol (Decisions 6, 7 and 9)

- [x] 7.1 Move the command files, `src/cli/update.ts` and `watch-module.ts`. Trace `list` after the first.
- [x] 7.2 Move the hooks one by one. Trace every pinned hook after each; an importer that raises a total goes back to its recorded edge.
- [x] 7.3 Measure the room of the server's two routes, then move the tool files that fit.
- [x] 7.4 Pin the remaining edges in the door test with their dispositions. Turn type imports to the door.
- [x] 7.5 Stage each fault patch in a disposable copy of `src/` and `package.json` with a directory link to the packages; keep the refusal of a patch that does not apply. The child still loads the staged `fold.ts`.
- [x] 7.6 Point the adapter files and the child at the group `fold`, the child at the one of the staged copy, and update `mapping.md`.

## 7a. The task board, the topics and the dream on the same base

- [x] 7a.1 Take the view writer as the member `viewWriterOf` and the owner's words as `PulseQuoteOperations`; end the imports of the task board and the topics and their exceptions.
- [x] 7a.2 Extend `missing-operation.test.ts` by both, and pass the vault a renumber is held back by.
- [x] 7a.3 Measure the loads and the pins again with all four doors in place.

## 8. Contract and acceptance

- [x] 8.1 Write `docs/modules/core/pulse.md` and `tests/contract/pulse-promises.test.ts`. Record a disabled-behaviour run for each promise and guard.
- [x] 8.2 Compare with the capture of 0.5 and the digests of 0.4: equal.
- [x] 8.3 Compare loads with `$T/base` for every route of Decision 6. No total is above its base; lower the pins that gained slack. Write `accepted-loads.json` only for what the comparison lists.
- [x] 8.4 Run each violation of Decision 1's table and see it fail with its own message.
- [x] 8.5 Run `bun run verify:models --only pulse` and `bun test tests/verification/pulse`: fifteen rows, each with control and witness, within half of the leg's timeout.
- [x] 8.6 Regenerate with `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build` and `bun run sync-plugin-mirrors`. The surface snapshots and the golden store do not change.
- [x] 8.7 Run type check, lint, `fmt:check`, `check:paths:strict`, the contract and architecture tests, then the whole suite once in four shards.
- [x] 8.8 State the measured level and unmet conditions. Correct this folder and run `openspec validate pulse-board-door --strict`.
- [x] 8.10 After the review: an order and a mark of the page are judged by the held vault and stamped with the agent of the configuration that names it, and are refused once it names another brain; a missing operation leaves `heldView` as an error (`watch-held-brain.test.ts`).
- [x] 8.9 Archive the change after the change that creates `policy-module` is archived. Done: archived with the other merged changes.
