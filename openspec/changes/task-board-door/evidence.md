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

## Observations

- A store that cannot be opened gives an empty lane fold and no error, so a pledge in quarantine is shown while the store cannot be read.
- On a brain served from the store a freeze refuses a write at the door of the store. A capture answers it for each item, and a part of a pass names it as a warning. Nothing is written in either case.

## Host inputs

- Each function of the host record was left out once at each entry that reads it, in `host-members-required.test.ts`; the entry refuses it by name while every other function of the host and every property of the store fails the test when touched.
- Load sets of the 43 points after the host inputs: no file arrives anywhere. The session hook stands at 864 of 868 files. With the whole host record handed to it instead of the git reader alone, thirty files arrived there, most of them the session adapters.

## Store source

- Each part of the source was left out once at each of the 20 entries that take it, below local reach and at it, in `store-source-order.test.ts`; the entry refuses it by name while every other part fails the test when asked.
- Load sets of the 43 points after the store source: `src/core/runtime/board-store.ts` arrives at the command of the board, the digest, the three briefs, the doctor, the health, the tools and the session start, and nowhere else. No other file arrives, and no total stands above the base. The session hook stands at 865 of 868 files.

## Door

- Load sets of the 43 points after the door and the first two steps of its importers: `index.ts` and `open.ts` arrive at the command of the board and at the tools, and nowhere else. The command of the board stands at 481 files, 4 below the base; the board tool at 1494, 2 below; every other tool 13 below, because the actions load at the call.
- A leave of the partition that succeeds loads 540 files through the door against 538 on the base, so it keeps its edge.
- The board tool answers as a promise since the groups load at the call. Its tests await it; what they expect is unchanged.

## Recorded answers

The recording of the base was repeated with the new code on the same two synthetic brains: every subcommand and action, the checkpoint, the briefs, the doctor, a session start, a pass, a leave, the records and the device files. Both forms equal the recording of the base, line by line. The index metrics file of the brain that keeps its pages appears in some runs of the base and not in others.
