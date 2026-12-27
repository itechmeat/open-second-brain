# Tasks for the human view door

Read `docs/module-conventions.md`, `docs/module-graduation.md`, then `proposal.md`, `design.md` and `specs/`.

## Rules

1. The base is `topics-door`, which holds `dream-door`, `search-door` and `view-edit-guards`. The slices were written on `search-door`; section 8 puts them on the present base. `$T` is a temporary folder of your own; remove it at the end.
2. Tests use temporary vaults and stores from `tests/helpers/`, never the machine's configuration, vault or store.
3. Test first: see it fail for the reason it names, then write the code.
4. No file moves, no shim, no edit of a file under `boundaries/` or `tests/contract/snapshots/` by hand.
5. Record each disabled-behaviour run in `evidence.md` of this folder: test, behaviour disabled, command, failed assertion, restored result.
6. A difference from the design is written into the design with its reason before the code follows it.

## Order of the slices

No slice needs the result of an unfinished neighbour. The tables name the files a slice shares with one, so that the work can run side by side. File names without a folder lie in `src/core/view/`.

**Can start now, free of every neighbour:**

| Slice | Tasks | Files |
| --- | --- | --- |
| A safety tests | 1.1 to 1.4 | new files under `tests/core/view/` and `tests/contract/` |
| B page names | 2.1, 2.2 | `src/core/paths/view-target.ts`, `src/core/paths/index.ts`, `docs/modules/core/paths.md`, `src/core/rules/gates/view-board.ts`, `src/core/rules/gates/view-guard.ts` (imports only), `src/core/rules/open.ts`, `src/core/rules/index.ts`, `docs/modules/core/rules.md`, the door and load tests of both, `constants.ts` |
| C forwarders | 2.3 | the five files of design Decision 3; their importers in the unit `auto-render.ts`, `pulse-page.ts`, `render.ts`, `topic-show.ts`, `lane-view-pages.ts`, `retire.ts` and `board-family.ts` (imports only); `src/cli/view.ts`, `src/mcp/brain/device-path.ts`, `src/core/delivery/store-location.ts`, `src/core/brain/doctor/board-check.ts`, `src/core/brain/doctor/view-writer-check.ts` |

C follows B in the files that import `page-path.ts`, and comes before D, E and F, which edit `auto-render.ts`, `render.ts` and `pulse-page.ts`. `task-board-door` also edits `src/core/rules/gates/view-guard.ts`.

**Can start now, but share a file with a neighbour.** The edits are additions; whichever merges second rebases.

| Slice | Tasks | Files | Shared with |
| --- | --- | --- | --- |
| D audit folder | 3.1 | new `device-audit-dir.ts` in `hooks/lib/`, `hooks/pulse-reply.ts`, `hooks/pulse-session-end.ts`, `hooks/stop-log-guardrail.ts`, `hooks/view-render.ts`, `auto-render.ts` | `store-migration-door`: the same file with the same content; `pulse-board-door`: the first three hooks |
| E rule ports | 3.2 | `render.ts`, `rule-pages.ts`, `i18n.ts` | `pulse-board-door`: `render.ts`, one call |

**Wait for another slice of this change:**

| Slice | Tasks | Waits for | Files | Shared with |
| --- | --- | --- | --- | --- |
| F host and steps | 3.3, 3.4 | C, D, E | `auto-render.ts`, `pulse-page.ts`, `src/core/maintenance/pulse-operations.ts`, `src/cli/view.ts`, `hooks/view-render.ts`, `src/cli/brain/verbs/repair.ts`, `src/cli/brain/verbs/migrate-store.ts` | `pulse-board-door`: the first four; `store-migration-door`: `auto-render.ts` and the callers of the pass |
| G dream step | 3.5 | F | `dream-view-step.ts`, `src/core/upkeep/maintenance/dream-pass-steps.ts`, `src/cli/brain/verbs/dream.ts`, `src/cli/dream/run.ts`, `src/mcp/brain/dream-tools.ts` | `topics-door` and `dream-door`: all but the first |
| H refusals | 4.1 to 4.3 | F, G | the files of design Decision 5 | `pulse-board-door`: `render.ts`, `auto-render.ts` |
| I door, declaration | 5.1 to 5.4 | H | new `index.ts`, `open.ts`, `module.json`; `docs/module-catalogue.json`, `docs/module-store-remainder.md`, `boundaries/` | every module being declared; generated files are rebuilt after a rebase |
| J importers | 6.1, 6.2, 6.4 | I | `src/cli/view.ts`, `hooks/view-render.ts`, the two workers, `dream-pass-steps.ts` | as F and G |
| L topic page | 6.3 | I | `src/cli/topic.ts`, `src/mcp/brain/topic-tools.ts` | `topics-door`: both |

**Better after a neighbour, if it is close to its merge.** Slice F after the host facts of `pulse-board-door`, which rewrite the same record in `pulse-operations.ts`. Slices G and L after `topics-door`, which gives `dreamPassHost` a parameter of its own and makes the handler of `brain_topic` asynchronous. Without them the edits are the same and only the rebase falls to the other side.

## 0. Base

- [x] 0.1 Confirm by name that `search-door` and `view-edit-guards` are in the base. Run `bun run boundaries:check -- --base origin/main`.
- [x] 0.2 Repeat every figure of the design's Context and Decision 6 with its commands and `bun run boundaries:measure -- --save "$T/base"`. Trace also the routes Decision 6 lists as not traced. Correct the design where a figure differs.
- [x] 0.3 Read every `catch` of the unit and of its callers, and list which can hide a missing member. Compare with the table of Decision 5.
- [x] 0.4 Run `bun test tests/core/view tests/cli/view-door.test.ts tests/contract/view-characterization.test.ts tests/hooks/view-render.test.ts`; all pass before the first edit.

## 1. Tests first (design Decision 2)

- [x] 1.1 G1: the role is moved between the first look and the lock of the render; no page is written.
- [x] 1.2 G2 to G6 in `private-pages.test.ts`: one marked word per source, searched in every file of the view folder and in every shared shard. Remove each guard and the one behind it, and record which test fails.
- [x] 1.3 G7, G8 and G11, and G9 and G10 on present imports until the door exists. Each case first proves that the write happens on a free vault.
- [x] 1.4 G12 as a table of every entry and member. It fails now, turns green with sections 3 and 4, and is merged only green.
- [x] 1.5 Report a row that is red for another reason and repair it in a commit of its own.

## 2. Names (Decision 3)

- [x] 2.1 Move the contents of the two name files into `view-target.ts`, export them from the `core/paths` door, and point `view-guard.ts`, `view-board.ts` and the view at it. A test compares the value of each name with the one used before, the copies in `src/core/board/constants.ts` and `src/core/topics/constants.ts` included. Say in the header of the file and on the contract page that the page path checks read the file system.
- [x] 2.2 Remove the two files and their 19 members from the group `facts`. Add the read group `personRules` with its type. Update the pins of both door tests and both contract pages.
- [x] 2.3 Remove the five forwarders. Point each importer at the owner of the name; the tests change their import and nothing else. Trace `topic list`, `brain pulse --json` and `brain doctor`: each total falls.

## 3. Ports (Decision 4)

- [x] 3.1 Create the hook file `device-audit-dir.ts` and use it in the four hooks, unless `store-migration-door` has merged it. Trace the three audit hooks and lower their pins.
- [x] 3.2 Give `runViewPass` the rule operations and pass them down to `rule-pages.ts`. The type `PersonFacet` comes from the rules door.
- [x] 3.3 Add `ViewPassHost` and its record in `pulse-operations.ts`, and convert `auto-render.ts` and `pulse-page.ts`. Keep the moment at which each value is read. A test shows that a throttled session start with a refused folder returns `throttled` and calls no resolver after it.
- [x] 3.4 Add `ViewPassSteps` and pass both steps from the callers of the pass.
- [x] 3.5 Give `dreamPassHost` the rule operations, opened by its callers. The two uses that need only `healEnrichment` take it directly.

## 4. Refusals (Decision 5)

- [x] 4.1 Check members first at each entry point, before its early returns; the dream step when it is built.
- [x] 4.2 Rethrow `MissingOperationError`, `PulseViewOperationsError` and `PulseLaunchOperationsError` in every catch listed in 0.3. In the hook and in the two workers name the member on standard error and go on.
- [x] 4.3 `missing-operation.test.ts` covers each entry with each of its members, and asserts that nothing was read from, or written to, the store or the view folder. The module listing shows no `inner` and no `host` line.

## 5. Door and declaration (Decisions 7 and 8)

- [x] 5.1 Write the door test and see it fail.
- [x] 5.2 Write `open.ts` and `index.ts`. Measure the closure of each group.
- [x] 5.3 Write `module.json` from the measured lines, update the catalogue row, and check the row of `docs/module-store-remainder.md`.
- [x] 5.4 Run `bun run boundaries:update -- --base origin/main`, `boundaries:check` and `boundaries:catalogue`.

## 6. Importers (Decisions 6 and 7)

- [x] 6.1 Move `src/cli/view.ts`, one group for each subcommand, and trace each.
- [x] 6.2 Move `hooks/view-render.ts` and the two workers. The hook opens the door inside its guard. Trace after each; an importer that raises a total goes back to its recorded edge.
- [x] 6.3 Move `src/cli/topic.ts` and `src/mcp/brain/topic-tools.ts`.
- [x] 6.4 Pass the group `dreamStep` to `dreamPassHost`. Pin the remaining edges in the door test with their dispositions.

## 7. Contract and acceptance

- [x] 7.1 Write `docs/modules/core/view.md` and `tests/contract/view-promises.test.ts`; turn the two-vault test to the door. Record a disabled-behaviour run for each promise and guard.
- [x] 7.2 Compare loads with `$T/base` for every route of Decision 6. No total is above its base; lower the pins that gained slack.
- [x] 7.3 Run each violation of Decision 1's table and see it fail with its own message.
- [x] 7.4 Regenerate with `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build` and `bun run sync-plugin-mirrors`. The surface snapshots and the golden store do not change.
- [x] 7.5 Run type check, lint, `fmt:check`, `check:paths:strict`, the contract and architecture tests, then the whole suite once in four shards.
- [x] 7.6 State the measured level and unmet conditions. Correct this folder and run `openspec validate human-view-door --strict`.

## 8. On top of the dream and the topics

- [x] 8.1 Merge the branch that declares `core/dream` and `core/topics` and holds the corrections of the pages and the edits made since. Keep both sides of every conflict; where the two contradict, the accepted capability `view-edit-authority` decides (design Decision 10).
- [x] 8.2 The view imports neither module past its door. Add the groups `fold`, `pages`, `show` and `viewWriter` to the topics handle, and the ports `ViewTopicOperations`, `ViewTopicPageOperations` and `ViewWriterRole` to the view; each caller opens the groups itself.
- [x] 8.3 Refuse each new member by name, with a row in `missing-operation.test.ts`. Give the doctor the reads of the writer role from its callers.
- [x] 8.4 `VIEW_STATE_DIR` joins the names of the `core/paths` door; a test holds the copy of the topics to it.
- [x] 8.5 Trace the routes again, compare with `origin/main` and lower the pins.

## 9. On top of the task board and the pulse board

- [x] 9.1 Merge the branch that declares `core/board` and `core/pulse`. Keep both sides of every conflict; one form of the writer role, the one of the topics handle.
- [x] 9.2 The view imports neither board past its door. Add the groups `names` and `view` to the board handle, the members a pass needs to the pulse handle, and the ports `ViewBoardOperations` and `ViewPulseOperations` to the view (design Decision 11).
- [x] 9.3 Refuse each new member by name at every entry of a pass, with a row in `missing-operation.test.ts`. The doctor takes the names of the board family from its callers and checks them first.
- [x] 9.4 A pass into a view folder inside a vault that a migration holds is refused before it writes; a pass into a folder elsewhere renders and changes no file of the vault (`frozen-vault.test.ts`).
- [x] 9.5 Trace the routes again, compare with `origin/main` and lower the pins. Correct the lists of accepted loads.
- [x] 9.6 Archive the change after `rules-light-door`, `notes-module`, `portability-module`, `search-door`, `dream-door`, `topics-door`, `task-board-door` and `pulse-board-door`, which add and modify the capabilities this change modifies. Done: archived with the other merged changes.

## 10. After the review of the joined modules (Decision 12)

- [x] 10.1 Keep a private edit that can neither be stored nor go back in the device-local state and name it once, for the pages and for the board files (`private-pages.test.ts`, `board-restore.test.ts`, `view-frozen.test.ts`).
- [x] 10.2 Ask the migration gate before each group of writes, and for the pulse page under its lock (`frozen-vault.test.ts`).
- [x] 10.3 Protect a page whose id line stands behind an open or broken fence (`view-page-writers.test.ts`).
- [x] 10.4 Load the operations of the pulse board in the forms the census of tool writes follows, and let the census follow the pulse door (`lane-private-partition-reach-census.test.ts`).

## 11. On top of the upkeep module (Decision 13)

- [x] 11.1 Merge the branch of the dream and the topics that holds the upkeep module. Keep both sides of every conflict.
- [x] 11.2 The steps of a pass reach the task board and the view through their doors; the registration of the board's work moves to the host layer and is refused by name while it is missing (`board-work-registration.test.ts`).
- [x] 11.3 Trace the routes again, compare with `origin/main` and lower the pins. Correct the lists of accepted loads.
- [x] 11.4 `policy-read-counts.test.ts` waits for the background index build a search starts before it removes the machine of the test.

## 12. On top of the installers and the serving unit (Decision 14)

- [x] 12.1 Merge the branch that declares `core/install` and `core/serving`. Keep both sides of every conflict.
- [x] 12.2 The creation of a store takes the claim of the view writer, the operations of its role and the claim of the dream owner from the caller, and refuses a missing one by name before anything is written (`host-missing-operation.test.ts`).
- [x] 12.3 Refuse a digest and a dream executor without the registered work of the task board (`digest-board-registration.test.ts`, `dream-executor-registration.test.ts`).
- [x] 12.4 Turn the edges between the installers, the serving unit, the view and the boards to the doors where that loads nothing more.
- [x] 12.5 Trace the routes again, compare with `origin/main` and with both sides, and lower the pins. Correct the lists of accepted loads.

## What waits for another module

- The edges to store migration, store creation and the doctor end with the declarations of those modules (design Decision 7).
- The pages of a browser and the live page of the pulse board (`src/core/pages/`) read inner files of both boards in synchronous code. Their edges are recorded and end when the pages are declared.
