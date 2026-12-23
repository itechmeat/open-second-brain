# Evidence: pulse-board-door

Every run below used temporary stores and folders of its own. The base is the merged tree before the first code of this change.

## Disabled behaviour

Each row was run in a disposable copy of the tree with one behaviour switched off, with `bun test --isolate <test>`, and restored afterwards. Every run ended with a failing exit code; the same tests pass on the restored tree. Paths of the third column are under `tests/core/pulse/` unless they begin with `tests/`; the promises are those of `docs/modules/core/pulse.md`, held by `tests/contract/pulse-promises.test.ts`.

| Row | Switched off | Test | Failing assertion |
| --- | --- | --- | --- |
| Promise 1 | the ordering of the records before the fold (`fold.ts`) | promise 1 | a reordered read gives an empty board, expected two items |
| Promise 2 | the displacement of a later claim (`fold.ts`) | promise 2 | the renumber gives 0 items, expected 1 |
| Promise 3, private text | the check of a private region (`text-shape.ts`) | promise 3 | the case of the refused private text fails |
| Promise 3, G1 | the refusal of a frozen store (`content-write-gates.ts`) | promise 3, `write-gates.test.ts` | the answer is `ok`, expected `frozen`; 9 tests fail |
| Promise 3, store of the read | the store in the append context (`handler.ts`) | `board-write-store.test.ts`, `renumber-store.test.ts` | the adoption, the end of a session and the renumber miss the store that was read |
| Promise 3, partition | `sharedOnly` in the append context (`handler.ts`) | `private-partition.test.ts`, `renumber-store.test.ts`, `handler-write.test.ts`, `write-gates.test.ts` | the end of a session answers `none`, expected `shared-only`; 2 tests fail |
| Promise 4 | the stop on an unreadable shard (`snapshot.ts`) | promise 4 | no shard is named, expected the unreadable one |
| Promise 5, failed start | the catch around the start (`trigger.ts`) | promise 5 | the answer carries `board_error`, expected none |
| Promise 5, one dispatcher | the check for a running dispatcher (`trigger-run.ts`) | promise 5 | the second dispatcher made a call, expected none |
| Promise 6, G4 | the check of the view members (`view-operations.ts`) | promise 6, `missing-operation.test.ts` | the write does not throw, expected `refreshPage`; 32 tests fail |
| Promise 6, G6 | the environment of the caller (`handler.ts` reads the process) | promise 6, `host-values.test.ts` | the child session writes, expected `child-session`; 3 tests fail |
| Promise 7, index of spellings | the index a refresh writes is empty (`snapshot.ts`) | `tests/contract/pulse-two-vaults.test.ts` | the index names no item, expected the two of its own vault |
| Promise 7, G5 | the store of the read (`fold.ts` keeps the first root) | `tests/contract/pulse-two-vaults.test.ts` | an item of its own vault is an unknown number |
| G3 | the shared partition as the only source (`fold.ts` reads both) | `private-partition.test.ts` | the private text is in one of the nine outputs |
| G3, traces | the private records folded without their text and id (`fold.ts`) | `private-partition.test.ts` | the outputs differ from those of a brain without the record |
| G4, transcript | the check in `rename.ts`, the check in `src/core/board/provenance.ts`, or its rethrow, one at a time | `missing-operation.test.ts` | the missing `detectAdapterFromHead` gives no transcript, expected the refusal; 1 test fails each time |
| G4, check of an ask | the checks of the request, of the limits, or of the question of a wait (`ask-verdict.ts`), one at a time | `missing-operation.test.ts` | no refusal by name; 6, 4 and 2 tests fail |
| G4, name alone | the error passed on when nothing was committed (`handler.ts`) | `name-only-write.test.ts`, `tests/mcp/brain-pulse.test.ts` | the write does not throw; 3 tests fail |
| G4, name alone refused | the refusal when nothing was committed (`handler.ts`) | `name-only-write.test.ts` | the answer is `ok`, expected `refused` |
| G6, temp roots | the caller's temp roots (`identity.ts` leaves them out) | `host-values.test.ts` | the working repository counts as outside projects |
| Settings writes, store required | the check of the store (`src/core/brain/policy/settings-write.ts`) | `tests/contract/policy-board-settings.test.ts` | the call without a store is not refused by name |
| Settings writes, store alone | the store path for a given store (`src/core/brain/policy/settings-write.ts`) | `tests/contract/policy-board-settings.test.ts` | a machine on its vault file does not write to the store |
| Failed start of the service | the settings writes loaded before the claim (`src/core/pages/pulse/watch.ts` loads them after it) | `watch-config-trouble.test.ts` | the service counts as running after the failed start |
| G4 at the hooks | the line that names the member (`src/core/maintenance/pulse-operations.ts`) | `tests/hooks/pulse-missing-operation.test.ts` | the member is not on standard error; 3 tests fail |
| G7 | the name of the home folder among the withheld names (`outdated-facts.ts`) | `outdated-server-list.test.ts` | `alice` is shown, expected nothing; 3 tests fail |
| Direction | an import of the page service in `wake-signal.ts` | `tests/contract/pulse-direction.test.ts` | the edge to `src/core/pages/html-state.ts` is listed |
| Held brain, web page | the question whether the configuration names the held brain (`src/core/pages/pulse/watch.ts`) | `renumber-store.test.ts` | the other brain's token gets 200 and the other view folder holds `pulse.md`; 2 tests fail |
| Held brain, page | the view operations bound to the held brain (`src/core/pages/pulse/watch.ts`) | `renumber-store.test.ts` | the other view folder holds `pulse.md`, expected nothing; 2 tests fail |
| Held brain, change command | the bound command (`src/core/pages/pulse/watch-state.ts`) | `renumber-store.test.ts` | the command of the other brain ran, expected none |
| G2, page in the vault | the question of the gate before the page is written (`src/core/view/pulse-page.ts`) | `write-gates.test.ts` | the bytes of `pulse.md` in the vault change, expected the same tree |
| G2, render pass | the refusal of the pass (`src/core/view/render.ts`) | `write-gates.test.ts` | the pass answers `rendered`, expected the migration's refusal |

Two findings of these runs:

- The case of the second dispatcher passed at first with its guard off: the first dispatcher had already taken the queue. The case now queues a change while the first command runs and starts the second dispatcher there.
- A failed start of the change command is caught twice, at the start and after the append. With the first catch off the write still answers `ok`, but with `board_error`. The case now also asks for the waiting queue, the line in the log, a single record and no `board_error`, so it fails with the first catch off alone.

G2, that a write under a held migration gate changes no vault file, has no guard inside the module to switch off: the board writes to the store alone. Its test compares the vault before and after each writer. The page is the view's, so its guard lies there and has the two rows above.

## Violations of Decision 1

| Work | Violation | Result |
| --- | --- | --- |
| Missing safety tests | each guard above removed | the tests of the rows fail |
| Names, ports, refusals | `refreshPage` left out of the composer | `pulseWrite: the pulse view operations are required from the caller; refreshPage is missing`; 10 tests fail |
| Door and declaration | `PULSE_ACTIONS` exported as a value | the inventory lists `PULSE_ACTIONS`, and the closure lists `src/core/pulse/constants.ts` |
| Importers and loads | the door imported statically in `hooks/pulse-gate.ts` | the hook loads 78 files, its pin is 76 |
| Protocol evidence | each seeded fault | `tests/verification/pulse/faults.test.ts` finds each one |

## Results

44 calls were captured on one fixed temporary store at the base and at the result, with identifiers and times masked: writes of every kind through the tool, refusals, reads, the list, one item, the state of the watch service, the trigger commands, the rendering of the view, the hooks for the reply and for the start, the stop and the end of a session, and the records of the pulse and settings streams. The two captures are byte-identical. The commands that record the owner's authority are not part of the capture; their command tests hold them.

`src/core/pulse/fold.ts` and every file of `verification/pulse` except `mapping.md` are byte-identical to the base. The files under `tests/contract/snapshots/` are unchanged.

## Loads

The totals stand in Decision 6 of the design. No traced route is above its base. Lowered pins: the reply hook 525, the active inject hook 835 and 837, the view render hook 486, the stop hook 490 and the session end hook 515. `tests/cli/pulse-routes.test.ts` pins 423 and 427 for commands that loaded 471.

`bun run boundaries:measure -- --compare <base> --declared 1 --accept openspec/changes/pulse-board-door/accepted-loads.json` compares 662 load points: 30 new, none removed, no finding.

## Protocol

`bun run verify:models --only pulse`: 45 checks, each with its expected word. The invariants pass, and the controls and witnesses fail as they must. The run took about 13 minutes on a busy machine and preceded the change of `mapping.md`, which holds no model. `bun test tests/verification/pulse` passes.

## Level

`bun run boundaries:measure -- --module core/pulse` prints the level `declared`, with condition 2 unmet by 30 exceptions of the declaration and condition 3 unmet by 70 recorded edges into inner files. Each exception names the module whose declaration ends it, and the edges end with the change named by their disposition in Decision 7. No `inner` and no `host` line is left.

## Whole suite

Four shards, one after another: 44388 tests pass and 71 are skipped. Six fail:

- Three fail on the development machine before this change too: the two cases of `HEAD` of the board's web page and `an idle open connection`.
- Two belonged to `tests/mcp/lane-private-partition-reach-census.test.ts`. The watch module opens the door, so the search now finds the adoption, the move and the cleanup of the dispatcher, which no tool calls. Their rows are added, and the file passes.
- One remains: `tests/scripts/test-selection-real.test.ts`, the case of an isolated test edit. It must select below 12 % of the inventory. The base selects 389 of 3223 tests (12.07 %) and is over the bound already; this change selects 393 of 3233 (12.16 %), with the door test, the direction test, the route pins and the hook runs that lack a member. The bound is not raised here.
