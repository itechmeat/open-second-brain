# Invariants of the folder forget

The one definition of the folder forget model of Open Second Brain. It has one
sentence, its sources in `source-packet.md`, pairs of hand-worked inputs that
differ in one fact with both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the invariant check, its control and its witnesses in `checks.json`.

## Statuses

The row is **conformant** and **gated**: it has its sources, its pairs, a
negative control that reports `FAIL` at the same bound and reachable witnesses
that report `FAIL` at the same bound; the kept traces in `traces/` replay on a
device; a generated property over the same device holds the row, and the patch
in `faults/` makes that property report the row's wrong result.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `purgeMatches` | Nothing is removed before a confirmation, nothing the confirmed preview did not hold, and after a crash a new preview holds exactly the rest. | S1, S2, S3, S4, S5 | conformant, gated | `SKIP_COMPARE` | `refusedUnreached` |

The second witness, `finishedAgainUnreached`, reaches a confirmation that
stopped behind its first append and a later one that removed the rest. The
third, `replacedBehindTraceUnreached`, reaches an entry that was replaced
between the second trace and the write and that the forget left alone.

## Pairs worked by hand

"Left" and "right" are the two inputs; the fact in **bold** is the only
difference. Both expected results come from the quoted sources, not from the
model.

1. A preview, then its confirmation. Left: **nothing** is written in between.
   Right: **a signal that cites the folder** arrives in between. S1, S2. Left:
   everything the preview held is gone. Right: the confirmation is refused, every
   entry is there, and a new preview lists the signal too.
2. A preview, its confirmation, a stop. Left: the process stops **before** the
   first append. Right: it stops **behind** it. S5. Left: the next preview holds
   what the first one did. Right: it holds what the append did not take.

## Additional cases

1. The page left and a signal came, so the count is the same: refused (S3).
2. A file of the folder is taken in again after the preview: refused (S4).
3. The same behind the second trace: the new page stays, and the next preview
   lists it (S1).
4. The process stopped before the first append, and the old preview is confirmed
   once more: it still holds what is there, so it is accepted (S1).
5. The process stopped between the two partitions of the first step: the page is
   gone, and the private signal and its rule are whole. The old preview is refused,
   and a new one holds the two (S5, S6).
6. The process stopped behind the signals: the rule is left without them, and a new
   preview holds it (S5, S6).
