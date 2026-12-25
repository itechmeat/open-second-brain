# Invariants of the late answer

The three definitions of the late answer model of Open Second Brain. Each has one
sentence, its sources in `source-packet.md`, a pair of hand-worked inputs that
differ in one fact with both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the invariant check, its control and its witness in `checks.json`.

## Statuses

Every row is **conformant** and **gated**: it has a source, a pair, a negative
control that reports `FAIL` at the same bound and a reachable witness that
reports `FAIL` at the same bound; the kept traces in `traces/` replay through the
door of `core/dream`; a generated property over the same door holds the row, and
the row's patch in `faults/` makes that property report the row's wrong result.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `applyFresh` | No note is written from a source that was gone when its apply began. | S1, S4, S5 | conformant, gated | `SKIP_RECHECK` | `goneAtApplyUnreached` |
| `applyOnce` | An accepted answer whose source is there ends as one note and one record, also when a pass stops between the two, and only an item whose source is gone is closed. | S1, S3, S4 | conformant, gated | `RECORD_BEFORE_NOTE` | `finishedAgainUnreached` |
| `privateNote` | After a pass finished an item whose source was private when its apply began, its note is private. | S2 | conformant, gated | `KEEP_WRITTEN_NOTE` | `sharedBeforeUnreached` |

`applyFresh` has a second witness, `removedBetweenUnreached`: the source is
there when the apply begins and gone when the note is written. It keeps the
limit of S5 inside the model instead of an assumption that hides it.

## Pairs worked by hand

"Left" and "right" are the two inputs; the fact in **bold** is the only
difference. Both expected results come from the quoted sources, not from the
model.

1. `applyFresh`. Left: the answer over one rule is accepted, the rule is
   **there**, a pass runs. Right: the rule is **removed** before the pass. S1
   and S4. Left: the note is written and the item finished. Right: no note is
   written and the item is closed.
2. `applyOnce`. Left: a pass writes the note and **its record**. Right: a pass
   writes the note and **stops before its record**, and a second pass runs. S3.
   Both: one note, one record, the item finished.
3. `privateNote`. Left: an earlier pass wrote the note as shared and stopped,
   and the rule is **still shared** when the next pass runs. Right: the rule is
   **private** by then. S2. Left: the note stays shared. Right: the note is
   private.

## Additional cases

1. A rule removed before the answer is accepted: the item is closed at the
   answer, and no pass applies it (S1).
2. A rule made private before the answer is accepted: the item asked again is
   private, and so is its note (S2).
3. A rule made private and then removed, both before the pass: no note is
   written (S1).
4. A rule removed between the recheck and the write of the note: the note is
   written, and the item finished (S5).
5. A pass stops after the note, and the rule is removed before the next one:
   the item is closed and the note stays (`decisions.md`, "Outside the model").
