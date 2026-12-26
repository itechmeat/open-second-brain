# Mapping of the observed work model to the code

How the steps and variables of the observed work model of Open Second Brain
translate into the rule (`observeWork` in `src/core/board/observed-work.ts`), its
device record (`src/core/board/observed-record.ts`) and the permission table
(`src/core/board/permissions.ts`).

## Actions

| Model action | In the code                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `ask`        | A line of the transcript that a person typed, and the event of that prompt                                                 |
| `resume`     | A line of the transcript that nobody typed, a notification, and its event                                                  |
| `edit`       | A call of an edit tool in the transcript with its answer, and the file with uncommitted changes                            |
| `commit`     | A commit on a branch that holds the files                                                                                  |
| `byHand`     | A change of a file outside the session, or its change taken back                                                           |
| `end`        | `ObservedEvent` with `turnOver` or `sessionEnded`                                                                          |
| `look`       | The first half of a look: the transcript read on, the piece of work taken in, the device record written                    |
| `settle`     | The second half: the card found or made, git asked, the card closed or moved; `cut` stops it right behind the card it made |
| `crash`      | The death of a worker between the two halves                                                                               |
| `otherHand`  | A move, a close, a cancellation or an undo through the board's own actions, as a person writes it                          |

## Variables

| Model                    | In the code                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `cards`: `turn`, `col`   | The card with the retry identity of the session and its working turn, and its column                 |
| `cards`: `last`          | Whether the last record applied to the card that is no note names the rule `observed`                |
| `cards`: `parked`        | `piece.parked` of the device record: the last work the rule had read when it moved the card to To do |
| `cards`: `reopened`      | Not kept by the code; only `oneOpenCard` reads it                                                    |
| `piece`: `first`, `last` | `piece.first` and `piece.last` of the device record, the working turns by number                     |
| `piece`: `read`          | `place.offset` of the device record: how far the transcript was read                                 |

## Conformance

`tests/verification/observed-work/conformance.ts` drives a real transcript, a real
store with its board and its device records, and two worker processes (`worker.ts`).
The rule, the board, the fold, the permissions, the device record and the reader of
the transcript are the real code. Git is a list of commits and changed files in one
file that both workers read; the tests of the group `repository` hold the real git
reader. A worker stands still at its second read of the board, which is the first act
of the second half of a look: there the parent lets it go on, stops it, or lets the
other one run.

| Model          | The adapter                                                                                          |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| `look w n`     | The worker gets a copy of the transcript that ends behind entry `n` and is told that more follows    |
| `settle w cut` | The first question to git throws; when the card stood already, the worker is stopped where it stands |
| `crash w`      | The read of the board at which the worker stands throws, so nothing behind it runs                   |
| A host event   | A run that is stopped before it reads the transcript, so the event alone stays                       |
| Two looks      | One minute apart, the least time between two looks at one record                                     |

After every step the replay compares `cards` with `turn`, `col`, `last` and `parked`,
and `piece`. The column of a card that was closed as cancelled reads `gone`. The
number `parked` is not compared in two cases: for a card of an earlier piece of work,
because the device record keeps it for the piece it holds, and after a move by another
hand, because the rule asks for it no more.

The adapter sets `len`, `turn`, `startAt`, `typed`, `editAt`, `workedAt`, `mark`,
`dirty` and `landed` itself: they are the person, the session, the host and git. What
one worker holds (`held`) is seen only through what it writes. The variables
`misjudged`, `close`, `move`, `heldBack` and `idx` are the model's own.

A look that finds no working turn ends in the code without a second half, and a record
whose session ended and whose card was seen closed is not looked at. The model takes the
step `settle` there too, and it changes nothing. A look that is the first to find its
card closed has a second half: it moves nothing and marks the piece of work as closed in
the device record, which the model does not keep.

## Properties and seeded faults

`tests/verification/observed-work/properties.ts` checks each invariant on the real
rule over generated histories of two sessions in one checkout (`decisions.md`,
"Properties"). Each fault is one patch, named for the invariant it breaks:

| Patch                   | What it takes out                                         | The wrong result            |
| ----------------------- | --------------------------------------------------------- | --------------------------- |
| `oneOpenCard.patch`     | The retry identity of the card                            | `second-open-card`          |
| `doneIsCommitted.patch` | The question whether a file of the work is not committed  | `done-without-its-commit`   |
| `handsOff.patch`        | The refusal of the rule on a card another hand moved last | `moved-behind-another-hand` |

## Reproduction

```sh
bun run verify:models --only observed-work --json
bun tests/verification/observed-work/traces.ts --check
bun test tests/verification/observed-work
```
