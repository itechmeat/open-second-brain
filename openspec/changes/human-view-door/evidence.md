# Evidence: human-view-door

Each run removed the named behaviour in a disposable copy of the tree, ran the test file with `bun test --isolate`, and restored the copy. Without a removal every file passes. File names without a folder lie in `src/core/view/`, test names without a folder in `tests/core/view/`.

## Safety tests (tasks 1.1 to 1.3)

| Row | Behaviour removed | Test | What failed |
| --- | --- | --- | --- |
| G1 | the look at the role under the lock, in `render.ts` | `writer-under-lock.test.ts` | the moved role: the pass answered `rendered` instead of `not-writer` |
| G2 | the check that the partition is held, in `view-records.ts` | `private-pages.test.ts` | the refused edit: a blob in a `private` folder of the store held the word; the appender refuses the record, not the blob |
| G2 | the privacy verdict of an edit, in `view-records.ts` | `private-pages.test.ts` | both cases of a private edit |
| G3 | the region check of log events, in `pages.ts` | `private-pages.test.ts` | a note, and a decision with its choice or its title marked |
| G4 | the region check of lane entries, in `lane-view-pages.ts` | `private-pages.test.ts` | a report by text and by title, a source by text |
| G4 | the check of reserved fields, in `lane-view-pages.ts` | `private-pages.test.ts` | a reserved report and a reserved source |
| G5 | the read of the shared partition alone, in `render.ts` | `private-pages.test.ts` | a private topic item and a private topic |
| G5 | the region check of topic records, in `render.ts` | `private-pages.test.ts` | a topic item with a region |
| G6 | both region checks of a board decision, in `decisions-page.ts` | `private-pages.test.ts` | a marked question and a marked reply; with one check left each still holds |
| G7, G8 | the admission of an edit, in `view-records.ts` | `frozen-vault.test.ts` | the machine that keeps its pages, view folder inside and outside the vault, frozen and with the gate held; on a switched machine the store refuses by itself |
| G9 | the configuration given to the agent, and to the view folder, in `auto-render.ts` | `tests/contract/view-two-vaults.test.ts` | the writer named in the records, and the missing page |
| G10 | an agent name kept from the first pass, in `auto-render.ts` | `tests/contract/view-two-vaults.test.ts` | the second brain named the first one's agent |
| G11 | `rules.md` left out of the guard's list, in `src/core/rules/gates/view-guard.ts` | `page-names.test.ts` | the file the guard does not know |
| G11 | a page added to `render.ts` alone | `page-names.test.ts` | the page of no known kind |

The check of a private item in `topic-pages.ts` changes no page of a pass, which reads the shared partition only. It serves the page `o2b topic show` prints, where its caller asks for private items or not.

The page of the pulse board shows what the stream of the board holds. The board refuses a private region at its own write, so a marked text reaches `pulse.md` only from a record written past that refusal; this change leaves it.

## Refusals (tasks 1.4 and 4.1 to 4.3)

`missing-operation.test.ts` has 90 rows, one for each entry and member. The store of these runs answers no read.

| Check removed | What failed |
| --- | --- |
| the entry check of `runAutoViewPass` | its 19 rows for a record or a member; the check of the render behind it names another entry |
| the entry check of `runViewPass` | its 10 rows; the store was read |
| the check of `viewDreamPassStep` | its 21 rows; the step was built |
| the check of the board page step in `withViewPass` | its 3 rows; the refusal came from the pass, after the check of the rules had run |
| `collectGarbage` left out of the list of members | one row at each of the three entries of an automatic pass |
| the check of `refreshPulsePage` | its 4 rows; the early return of a machine that is not the writer answered first |
| the folder resolved before the throttle, in `auto-render.ts` | the throttled session start in `auto-render.test.ts` |

## Catch blocks of the unit (tasks 0.3 and 4.2)

The unit has 69 catch blocks. Those that surround a call of an operation of the caller rethrow a missing one through `isMissingOperation`; the others guard a file, a lock or a parse.

| File | Blocks | That rethrow |
| --- | --- | --- |
| `auto-render.ts` | 2 | the whole pass; the other reads the stamp of the throttle |
| `board-family.ts` | 6 | the family, one file of it, one removal |
| `dream-view-step.ts` | 1 | the check of the rules |
| `pulse-page.ts` | 10 | the configured folder, the location, the refresh, the page of a pass |
| `render.ts` | 7 | the pulse page of a pass; the failure of one page rethrows in `pageFailure` |
| `retire.ts` | 5 | the removal of one page |
| `catch-up.ts`, `default-folder.ts`, `page-io.ts`, `page-stats.ts`, `view-records.ts` | 3, 12, 22, 3, 3 | none: no operation of the caller is called there |

The hook of a session start writes the message to standard error and to its audit and exits 0. The two workers write it to standard error and go on.

## Promises, door and declaration (tasks 7.1 and 7.3)

Each run changes one place of a disposable copy. The unchanged copy passes.

| Changed | What failed |
| --- | --- |
| a role claim taken from any authority, in `src/core/topics/writer-state.ts` | promise 1 |
| both checks of the writer role in `render.ts` | promise 1 |
| the two answers that leave an unchanged page alone, in `render.ts` | promise 2 |
| the region check of log events, in `pages.ts` | promise 3 |
| the privacy verdict of an edit, in `view-records.ts` | promise 3 |
| the refusal of a large deletion, in `corrections.ts` | promise 4 |
| the path check of a retired page, in `retire.ts` | promise 5; the file beside the view folder was removed |
| the admission of an edit, in `view-records.ts` | promise 6 |
| the time budget of the pages, in `render.ts` | promise 6 |
| the entry check of `runViewPass` | promise 7 |
| the pages kept for the whole process, in `render.ts` | promise 7, and 3 and 6 with it |
| a value exported by the door | the export test and the closure test |
| a static import in the opener | the closure test and the group test |
| a group that loads another file | the member test and the group test |
| a new import of an inner file, in `src/cli/topic.ts` | the test of the recorded edges, and `boundaries:check` with rule D1 |
| the renderer imported again in `hooks/pulse-reply.ts` | the load test, which names the hook |
| tier 2 in `module.json` | `boundaries:check` and `boundaries:catalogue` name the tier |
| an import the declaration does not list | `boundaries:check` with rule M2 |
| a group handed on as a whole, in `dream-pass-steps.ts` | the census of the writes a tool reaches, `tests/mcp/lane-private-partition-reach-census.test.ts` |

That census now follows `openView` as it follows the other openers. Its table is unchanged, with the same 256 rows that have no handler above them; before it knew the door, 19 write sites had lost theirs.

## On top of the dream and the topics (tasks 8.1 to 8.5)

`missing-operation.test.ts` gained the 19 members of the topic operations at each of the four entries of a pass, and the entries `runTopicShowWithPage`, `keptLargeEdit`, `applyLargeEdit`, `claimViewWriter` and `requestViewWriter`. Promise 7 of `tests/contract/view-promises.test.ts` leaves out each member of the topics and of the writer role through the door.

`tests/cli/view-frozen.test.ts` holds the cases of both sides. Two of this change were dropped: a frozen large deletion left on the page, which contradicts the accepted rule, and two saves around a frozen replacement with the older one as a conflict copy, which the accepted case of two edits during one pass covers with recovery. The case of an edited board file on a frozen vault now expects the bytes in `o2b view recover`.

## On top of the task board and the pulse board (tasks 9.1 to 9.5)

`missing-operation.test.ts` gained the members of both boards at each entry of a pass. `tests/contract/view-door.test.ts`, `board-door.test.ts` and `pulse-door.test.ts` hold the edges that remain: none runs between the view and a board in either direction.

`frozen-vault.test.ts` holds the migration gate for a view folder inside and outside the vault. For the folder inside, the pass answers with the refusal of the migration and the vault keeps its bytes; for the folder outside, the pages are written and the vault keeps its bytes.

## After the review of the joined modules (tasks 10.1 to 10.4)

Each was switched off once:

| Switched off | Failing test |
| --- | --- |
| the device-local file of a private edit, in `render.ts` | `private-pages.test.ts` (1 case), `view-frozen.test.ts` (2 cases) |
| the same for a board file, in `board-family.ts` | `board-restore.test.ts` (1 case) |
| the gate asked during a pass, in `render.ts` | `frozen-vault.test.ts` (2 cases) |
| the gate asked for the pulse page, in `pulse-page.ts` | `frozen-vault.test.ts` (2 cases) |
| an open block that quotes nothing, in `fs-atomic.ts` | `view-page-writers.test.ts` (1 case) |
| an opening line inside a block, in `fs-atomic.ts` | `view-page-writers.test.ts` (1 case) |

`view-frozen.test.ts` expected the private edit beside the page as a conflict copy, on a machine without the private partition. It now expects the device-local file and that the next pass renders the page.

The census of the writes a tool reaches stopped before its first test: `pulse-operations.ts` loaded the view, the topics and the pulse board in a form it does not follow. The file now takes each group in a followed form, and the census follows `openPulse` too. Three rows left its table, because no module of the tool server loads the groups behind them: the two owner commands that place and move items, and the dispatcher of the change command. The table has 258 rows with no handler above them.

## On top of the upkeep module (tasks 11.1 to 11.4)

With the check of the registration switched off, `board-work-registration.test.ts` fails: the inputs of the board are answered although no work is registered.

A search on a machine without an index starts the build of the index in a process of its own and answers once the index is usable. That process still records its outcome. `policy-read-counts.test.ts` removed the store before that in some runs; the process then counted a skipped write in `store-write.json` and left the folder behind. The command is correct, the test is repaired. With the process delayed by three seconds before its record, the old test leaves two folders behind in each run and the new one none; without the delay, 48 runs of the new test left none.

## On top of the installers and the serving unit (tasks 12.1 to 12.5)

Each was switched off once:

| Switched off | Failing test |
| --- | --- |
| the refusal of a missing member of the view writer role at the creation of a store | `host-missing-operation.test.ts` |
| the refusal of a missing claim of the view writer | `host-missing-operation.test.ts` |
| the refusal of `renderDigest` | `digest-board-registration.test.ts` |
| the refusal of `serveDreamExecutor` | `dream-executor-registration.test.ts` |
| the refusal of `boardDreamInputs` | `board-work-registration.test.ts` |

Ten protections that the sections above and the changes of the two boards record were switched off again on the joined code, and each still fails its test.

The load limits of the host commands in `install-verb.test.ts` hold the figures of this change, and `o2b init` has one of its own.
