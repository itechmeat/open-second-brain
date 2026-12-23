# Evidence

What was run for this change and what it answered. Each guard was removed in a disposable copy, one at a time, and the named test run there.

## Base

Measured on the base with the corrections of the dream, of topics and of the freeze merged.

- The load figures of 43 traced points are those of the table in Decision 6, without a difference.
- `store partition leave private --force` with the folder removed succeeds and loads 538 files, 5 of the board: the figure of the refused form holds.
- The answers of every subcommand of `brain board`, of the board tool, the checkpoint, the briefs, the doctor, a session start, a pass and a leave were recorded on one synthetic brain in both forms, with the records and the device files. Two recordings of the base are equal, so a difference later is a difference of the code.

## Guards of section 1

| Guard removed | Test that fails |
| --- | --- |
| below local reach: `boardHeldHere`, `completeItem`, `checkTask`, `withBoardPass`, `readBoardDreamLogs`, `boardItemSpec`, `boardSessionStore`, `boardSessionBlock` | its own case of `below-reach.test.ts` |
| the store id of the reads of an apply | the case of a second store in `dream-operations.test.ts` |
| the quarantine filter of pledges; of obligations | `projection-quarantine.test.ts` |
| the stop in `write.ts`; `capture.ts`; `withBoardPass`; the freeze check of the store's door | `write-stops.test.ts` |

`boardHeldHere` had no guard: its case failed on the base and passes with the guard this change adds.

## One configuration

`board-one-configuration.test.ts` with the scope of the correction reduced to a plain call, before the inputs of section 3:

| Brain | Calls that reach the other brain |
| --- | --- |
| keeps its pages | the close of an occurrence and the checkpoint of a session write to it; the morning brief and the digest show it |
| served from the store | the same, and `show`, `export` and the brief of today show it; the pass writes a digest cache of it |

The same run after the store source of slice 3.3:

| Brain | Calls that still reach the other brain | Through |
| --- | --- | --- |
| keeps its pages | the close of an occurrence writes to it | `completeObligation` |
| keeps its pages | the checkpoint of a session writes its own ledgers there, and no record of the board | the ledgers of the checkpoint, outside the board |
| served from the store | the same two; `show`, `export` and the brief of today show it | `listPledges` |
| served from the store | the pass writes a digest cache and a repair mark of it | the pass outside the board |

The morning brief and the digest no longer show it. `completeObligation` and `listPledges` take no configuration and stand on the list of Decision 4.

The last run before the lane functions took a configuration, with the module declared and the pass handed over, gave the same list on both brains and nothing more.

A server opens the scope for each of its calls, so the run through a server is green with and without this fault: it shows that a request is safe, not that the path is handed on. `tests/core/board/in-process-configuration.test.ts` calls the board with no scope around it, and `triggers.test.ts` the due triggers. Before the lane functions took a path, 12 of their 20 cases failed: on a brain that keeps its pages the close of a pledge, the close of an occurrence and the due triggers wrote to the other brain; on a brain served from the store the same three did, `show`, the owed slice, `export` and the brief of today showed it, `check` wrote its seen shards, and `why` did not find the pledge. All 20 pass since.

Still without a path, outside the board: the ledgers of the checkpoint, and the digest cache and the repair mark of a pass.

## Observations

- A store that cannot be opened gives an empty lane fold and no error, so a pledge in quarantine is shown while the store cannot be read.
- On a brain served from the store a freeze refuses a write at the door of the store. A capture answers it for each item, and a part of a pass names it as a warning. Nothing is written in either case.

## Host inputs

- Each function of the host record was left out once at each entry that reads it, in `host-members-required.test.ts`; the entry refuses it by name while every other function of the host and every property of the store fails the test when touched.
- Load sets of the 43 points after the host inputs: no file arrives anywhere. The session hook stands at 864 of 868 files. With the whole host record handed to it instead of the git reader alone, thirty files arrived there, most of them the session adapters.

## Store source

- Each part of the source was left out once at each of the 20 entries that take it, below local reach and at it, in `store-source-order.test.ts`; the entry refuses it by name while every other part fails the test when asked.
- Load sets of the 43 points after the store source: `src/core/maintenance/board-store.ts` arrives at the command of the board, the digest, the three briefs, the doctor, the health, the tools and the session start, and nowhere else. No other file arrives, and no total stands above the base. The session hook stands at 865 of 868 files.

## Door

- Load sets of the 43 points after the door and the first two steps of its importers: `index.ts` and `open.ts` arrive at the command of the board and at the tools, and nowhere else. The command of the board stands at 481 files, 4 below the base; the board tool at 1494, 2 below; every other tool 13 below, because the actions load at the call.
- A leave of the partition that succeeds loads 540 files through the door against 538 on the base, so it keeps its edge.
- The board tool answers as a promise since the groups load at the call. Its tests await it; what they expect is unchanged.

## Recorded answers

The recording of the base was repeated with the new code on the same two synthetic brains: every subcommand and action, the checkpoint, the briefs, the doctor, a session start, a pass, a leave, the records and the device files. Both forms equal the recording of the base, line by line. The index metrics file of the brain that keeps its pages appears in some runs of the base and not in others.

The recording was repeated with the module declared and the functions of the pass handed over: 1610 lines for the brain that keeps its pages and 1653 for the one served from the store, equal to the recording of the base in every line. That covers the records, the summary and the work items of a pass.

## Registration

- The operations each surface registers were listed in a process of its own, on the base and after: the same names in the same order at every surface that reads the queue. The morning brief, the brief of the digest and the instructions of the server register nothing any more; no function they load reads the queue.
- Every caller outside the dream that reads the queue is reached only through a file that loads the registration. `surface-registrations.test.ts` holds eleven of them.

## Violations

Each was made alone in a disposable copy, and the named test or the gate failed.

| Violation | What fails |
| --- | --- |
| the guard of local reach removed from `boardHeldHere`, `completeItem`, `checkTask`, `withBoardPass`, `readBoardDreamLogs`, `boardSessionStore`, `boardSessionBlock` | its own case of `below-reach.test.ts` |
| the store id of the reads of an apply not compared | `dream-operations.test.ts` |
| the quarantine filter of pledges; of obligations | `projection-quarantine.test.ts` |
| the stop in `write.ts`; in `withBoardPass` | `write-stops.test.ts` |
| the memory of unreachable items not kept by store | `dream-candidates-pointer.test.ts` |
| the check of the inputs at `withBoardPass`, `boardDreamPassStep`, `offerSessionLogs`, `offerBoardQuestions`, `produceBoardItem`; of the context at `board-candidates` and at a board question | its own case of `dream-inputs-required.test.ts` |
| the registration not loaded by the digest | `surface-registrations.test.ts` |
| `readDreamWork` imported by `dream-reads.ts` | `board-seams.test.ts` |
| `actions.ts` imported by `src/mcp/brain/board-tools.ts` while it loads | `board-door.test.ts` |
| a value of `actions.ts` exported by the door | `board-door.test.ts`, `board-loads.test.ts` |
| `process.env` read in a board file | the boundaries gate, rule C2 |
| an import in no list | the boundaries gate, rule M2 |

## Loads at the end

- The base is the dream module, the search module and the corrections of topics and of the freeze together. No total of the 43 points stands above it; the table of Decision 6 holds both figures.
- The comparison of all 675 load points with `accepted-loads.json` has no finding.
- 325 pinned figures of 18 route and hook tests were measured again, and each pin with slack is lowered to its figure.

## Checks at the end

- The whole suite in four shards on the bun of the build: 44494 pass, 73 skip, 3 fail. The three were an importer list that did not know the door, a preview of the door tool that two constant imports held back, and a source of the dream the ownership list had not named. They are repaired, and their files with every test of the board, the pages, the view and the hooks pass: 4614, then the register of forwarding paths alone. The suite was not run again as a whole.
- Types, lint, pack list, boundaries, load comparison, format, paths, catalog, links, mirrors and this specification: no finding. The bundle does not change.
- No description or schema of a tool changed, so the Python plugin tests were not run.

## Together with the pulse board, the topics and the dream

The merged tree was measured against the tree before the four doors, in fresh processes on one fixture with a card. No point loads more than before.

| Point | Before | With both boards |
| --- | --- | --- |
| hook `pulse-reply` | 533 | 510 |
| hook `pulse-session-end` | 525 | 500 |
| hook `active-inject` | 841 | 821 |
| hook `stop-log-guardrail` | 511 | 486 |
| hook `view-render` | 487 | 482 |
| hook `session-capture` | 497 | 490 |
| hooks `pulse-gate`, `post-write-reminder` | 76; 84 | 76; 84 |
| `brain board show`, `check`, `export` | 476 | 471 |
| `brain pulse list`, `show`, `watch status` | 462 | 389 |
| `brain pulse trigger run`, `trigger test` | 462 | 393 |
| `brain dream --dry-run` | 820 | 807 |
| `brain today`; `brain digest`; `brain morning-brief` | 439; 541; 508 | 439; 522; 476 |
| `topic list`; `view render`; `status` | 413; 424; 566 | 351; 419; 565 |
| tools `brain_board`, `brain_pulse`, `brain_topic` | 1496 | 1422 |
| tool `brain_context` | 1503 | 1429 |
| tool `brain_dream` | 1503 | 1481 |
| tool `brain_note` | 1499 | 1425 |

The board gives the pulse board the group `quotes`, and the door test pins its two files and three members. `board-dream-work.ts` no longer arrives at eight points of `accepted-loads.json`, so their entries are gone; the opener of the topics arrives at the command of the board, which loads the operations of a milestone before the action.
