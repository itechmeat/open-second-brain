# Invariants of the revision a caller names

The three definitions of the note revision model of Open Second Brain. Each has
one sentence, its sources in `source-packet.md`, a pair of hand-worked inputs that
differ in one fact with both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys: the
invariant check, its control and its witnesses in `checks.json`.

## Statuses

Every row is **conformant** and **gated**: it has a source, a pair, a negative
control that reports `FAIL` at the same bound and reachable witnesses that report
`FAIL` at the same bound; the kept traces in `traces/` replay with two writer
processes; a generated property over the same two processes holds the row, and the
row's patch in `faults/` makes that property report the row's wrong result.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `namedRevision` | An applied write that named a revision passed a last comparison at which the page was at that revision. | S1, S4 | conformant, gated | `SKIP_NAMED` | `namedAppliedUnreached` |
| `oneWinner` | Of two writers that named the same revision both are applied only when the page came back to it in between or one of the two lost its lock before its rename. | S2, S3, S5 | conformant, gated | `SKIP_LAST` | `oneRefusedUnreached` |
| `refusalKeeps` | A refused write changed nothing. | S1 | conformant, gated | `REFUSE_LATE` | `refusedLastUnreached` |

Four more witnesses keep the exceptions and the limit inside the model instead of
an assumption that hides them:

1. `namedRevision-gap`, `saveReplacedUnreached`: the owner saves between the last
   comparison and the rename, and the save is replaced (S5).
2. `oneWinner-back`, `cameBackUnreached`: both are applied, neither lost its lock,
   and the owner had brought the page back in between (S2).
3. `oneWinner-overtaken`, `overtakenUnreached`: both are applied, and one of them
   lost its lock between its last comparison and its rename (S2, S5).
4. `oneWinner-early`, `overtakenEarlyUnreached`: both are applied, and no lock was
   lost there, only one before the last comparison of its holder (S2, S3).

## Pairs worked by hand

"Left" and "right" are the two inputs; the fact in **bold** is the only
difference. Both expected results come from the quoted sources, not from the
model.

1. `namedRevision`. Left: a writer reads the page and sends its text with the
   revision it read; **nobody touches the page**. Right: **the owner saves another
   text** after the read. S1. Left: applied. Right: refused, and the page is the
   one the owner saved.
2. `oneWinner`. Both writers read the page and both begin their call with the
   revision they read; the first is applied. Left: the second makes its last
   comparison **right after that**. Right: **the owner brings the old text back**
   before the second makes its last comparison. S2. Left: the second is refused and
   the page holds the text of the first. Right: the second is applied too.
3. `refusalKeeps`. A writer began its call with the revision the page has. Left:
   the owner saves **before** the last comparison. Right: the owner saves **right
   after** it. S1 and S5. Left: refused, and the page holds the text of the owner.
   Right: applied, and the page holds the text of the writer.

## Additional cases

1. A write that names no revision is applied to the page its call read, whatever
   the writer read before (S1).
2. The page holds the text of the writer when the call begins. With an old revision
   the write is refused, otherwise nothing is written (S1).
3. The owner saves the very text of the writer between the call and the last
   comparison. A write that named a revision is refused, because the page is no
   longer at it; one that named none finds nothing left to do (S1, S4).
4. A writer that stops after its rename has changed the page, and its caller gets
   no answer. The model counts the write as applied.
