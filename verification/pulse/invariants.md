# Invariants of the pulse board merge

The fifteen definitions of the pulse verification pilot of Open Second
Brain, in the order of the acceptance matrix. Each has one sentence, its
sources in `source-packet.md`, a pair of hand-worked inputs that differ in
one fact with both expected results, its status under rule 11 of
[the verification rules](../../docs/verification.md) and its evidence keys:
the checks of `checks.json` (the definition as invariant id, `-control` and
`-witness`), the control's weakened rule in `merge.qnt`, the witness
definition in `rows/<row>.qnt`, the seeded fault under `faults/` and the counter
of its generated histories.

The symbols (records, devices, authorities W and H, times) are those of
`decisions.md` and `mapping.md`. Every pair names the input fact that
changes the result.

## Statuses

Every row is **conformant**: its invariant passes on the ordinary model,
its control and its witness fail at the same bound, its kept traces
(`traces/<row>-*.json`) replay against `foldPulse` at every state, its
generated property holds on the fold and reaches every counted situation
of the row (`tests/verification/pulse/properties.ts`), and its seeded fault
makes that property fail with the row's named wrong result and a kept
trace of the row fail (`tests/verification/pulse/faults.ts`). A row is
**gated** once the CI job `verification` and the test shards have run all
of it on a pull request. A row that lacks any of these stays where it is;
no reason for deferral turns it green.

## The rows

| Definition | Sentence | Sources | Status | Control rule | Witness | Fault |
| --- | --- | --- | --- | --- | --- | --- |
| `sameBoard` | Readers with the same record set at the same time agree on the projection. | S1, S3 | conformant | `ARRIVAL_ORDER` | `sameBoardUnreached` | `faults/sameBoard.patch` |
| `oncePerId` | Each distinct owner answer appears once even when the text is identical. | S1, S5, S7 | conformant | `REPEAT_IDS` | `oncePerIdUnreached` | `faults/oncePerId.patch` |
| `fieldMerge` | The latest offer at equal authority wins per field, including explicit clears. | S1, S3 | conformant | `SKIP_CLEAR` | `fieldMergeUnreached` | `faults/fieldMerge.patch` |
| `shownShape` | A notice hides waiting and meanwhile while preserving the merged registers. | S3 | conformant | `SHOW_MEANWHILE` | `shownShapeUnreached` | `faults/shownShape.patch` |
| `closeRank` | Without an intervening answer, authority then fold order decides between closes. | S1, S4, S7 | conformant | `LATER_WINS` | `closeRankUnreached` | `faults/closeRank.patch` |
| `latestSeen` | A W close missing the latest answer of its round at its place is rejected even if the round is closed. | S4, S7 | conformant | `ANY_SEES` | `latestSeenUnreached` | `faults/latestSeen.patch` |
| `afterAnswer` | An informed W close after an answer supersedes an H winner from before that answer. | S4, S5, S7 | conformant | `KEEP_RANK` | `afterAnswerUnreached` | `faults/afterAnswer.patch` |
| `reopenOnce` | Only the first valid reopen naming the current winning close starts the next round. | S4, S7 | conformant | `ANY_REOPEN` | `reopenOnceUnreached` | `faults/reopenOnce.patch` |
| `roundFence` | A W close written for an earlier round is rejected while an H close takes the round at its place. | S4, S7 | conformant | `OLD_ROUND` | `roundFenceUnreached` | `faults/roundFence.patch` |
| `answerRound` | An owner answer belongs to the round at its place and earlier winning notes keep their original rounds. | S4, S5, S7 | conformant | `FIRST_ROUND` | `answerRoundUnreached` | `faults/answerRound.patch` |
| `retentionDue` | A date alone archives a closed item at the end of its UTC day and leaves an archive due until recorded. | S6 | conformant | `STRICT_TIME` | `retentionDueUnreached` | `faults/retentionDue.patch` |
| `archiveWinner` | An archive naming a superseded close at its place is rejected on admission. | S2, S6 | conformant | `ANY_ARCHIVE_REF` | `archiveWinnerUnreached` | `faults/archiveWinner.patch` |
| `archiveSuperseded` | An earlier archive admitted for a close cannot hide a later superseding close. | S6 | conformant | `ANY_ARCHIVE` | `archiveSupersededUnreached` | `faults/archiveSuperseded.patch` |
| `firstClaim` | The first claim keeps a token and the later colliding raise shows that token displaced. | S1, S8 | conformant | `GRANT_ALL` | `firstClaimUnreached` | `faults/firstClaim.patch` |
| `repairClaim` | A renumber to a free number settles a displaced item and leaves the holder untouched. | S2, S8 | conformant | `IGNORE_RENUMBER` | `repairClaimUnreached` | `faults/repairClaim.patch` |

## Pairs worked by hand

Each pair is read at T minus one unless stated. "Left" and "right" are the
two inputs; the fact in **bold** is the only difference. Both expected
results come from the quoted sources, not from the model or the fold.

1. `sameBoard`. Left: reader 1 receives U then V; reader 2 receives U then
   V. Right: reader 2 receives **V then U**. U and V are agent edits at the
   same stamp on A and B, so fold order puts U (device `dev-a`) before V
   (`dev-b`) whatever the arrival order (S1); the later offer at equal
   authority wins each field it names (S3). Both sides: summary Blue,
   details Extra, on both readers.
2. `oncePerId`. Left: P, Q. Right: P, **P again**, Q. A repeated envelope is
   applied once by its id (S1); two answers with equal text and distinct ids
   are two answers (S5). Both sides: answers P then Q, each once.
3. `fieldMerge`. Left: U, V where V **omits** details. Right: U, V where V
   **clears** details. V orders after U at equal authority (S1, S3). Left:
   summary Blue, details Extra. Right: summary Blue, details null.
4. `shownShape`. Left: M alone. Right: **N** then M. M offers meanwhile
   Later; N makes the item a notice and clears waiting and meanwhile (S3).
   Stored meanwhile is Later on both sides. Left shows a question with
   waiting continuing and meanwhile Later; right shows a notice with waiting
   null and meanwhile null.
5. `closeRank`. Left: D, F with F at authority **W**. Right: F at authority
   **H**. No answer intervenes (S4). Left: D wins, done, note Done, kept
   through 2030-01-03. Right: F wins, withdrawn, note Stop, kept through
   2030-01-02.
6. `latestSeen`. Left: P, Q, F with F naming **P**. Right: F naming **Q**.
   F is an agent close after two answers; the latest answer at its place is
   Q (S4, S7). Left: answered, F rejected. Right: withdrawn by F, F counted.
7. `afterAnswer`. Left: D, F. Right: D, **P**, F, with F naming P. Left: no
   answer, D (H) beats F (W), done with note Done. Right: F orders after
   the answer it names and supersedes D (S4, S7): withdrawn, answers P then
   F's note Stop, D's note gone.
8. `reopenOnce`. Left: D, F, L with L naming **F**. Right: L naming **D**.
   D (H) wins round one over F (W); a reopen must name the winning close
   (S4). Left: done, L rejected. Right: round two open with reason First.
9. `roundFence`. Left: D, L, F with F at authority **W**. Right: F at
   authority **H**. F was written for round one and orders after the valid
   reopen L (S4, S7). Left: round two stays open, F rejected. Right: round
   two withdrawn by F.
10. `answerRound`. Left: D, Q. Right: D, **L**, Q. Left: Q after the close
    of round one makes it answered, Q in round one (S4). Right: Q belongs to
    round two (S4, S5). Both: D's note Done stays in round one.
11. `retentionDue`. Left: E read at **T minus one**. Right: E read at **T**.
    E's retention ends at the end of 2030-01-01, which is T (S6). Left:
    visible, no archive due. Right: archived, one due entry naming E.
12. `archiveWinner`. Left: E, Z. Right: E, **D**, Z, read at T plus two. Z
    names E. Left: E wins, Z admitted, archive recorded. Right: D (H)
    supersedes E before Z's place, so Z names a close that does not win:
    Z rejected, D live (S2, S6).
13. `archiveSuperseded`. Left: E, Z. Right: E, Z, **D** with D at T plus
    two, read at T plus three. Z is admitted for E; D then supersedes E.
    Left: archive recorded. Right: D live, archive not recorded and no
    rejection (S6).
14. `firstClaim`. Left: X and Y at equal stamps with Y claiming **1**.
    Right: Y claiming **2**. X on `dev-a` orders first (S1, S8). Left: X
    holds `al1`, Y shows `al1` displaced. Right: Y shows `al2` not
    displaced.
15. `repairClaim`. Left: X, Y (both claiming 1). Right: X, Y, **R**. Left: Y
    displaced at `al1`. Right: Y holds `al2`, marked "was `al1`" for seven
    days; X unchanged (S8).

## Additional cases

Decision 3 of the design adds these. Cases 1, 3, 4 and 6 have a kept
trace and a generated situation counted against the threshold. Cases 2
and 5 rest on their kept traces alone: a restart and a time advance are
model actions, and a generated history has neither, so its counted
situations reach only D and P before F, and E with Z read at one fixed
time.

1. Every contested sequence above in reverse delivery order at the same
   final time gives the same final projection.
2. `afterAnswer`: D, P, a restart, then F; P stays visible after the
   restart.
3. `latestSeen`: P, Q, G, F with F naming P rejects F with G still winning;
   P, Q, F with null `sees` rejects F.
4. `reopenOnce`: D, F, L, K with both reopens naming D keeps First and
   rejects K.
5. `retentionDue`: E, both time advances, then Z clears the due entry on
   recording the archive.
6. `repairClaim`: R, Y, X rejects R at first; with Y, R is ignored and the
   rejection disappears; with X, Y loses the collision and R settles it.
