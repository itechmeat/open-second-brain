# Decisions of the note revision model

The choices of the note revision model of Open Second Brain and why they were made.
The rules are those of [the verification rules](../../docs/verification.md); the
design is the change `exact-note-edits`, part 2.

## Boundary

Inside the model are one page, two writers with one call each, the lock of the
page and the owner with an editor. A writer reads the page, keeps its revision and
later sends its text, with that revision or with none. The call reads the page and
compares the named revision, takes the lock, compares the page with what it read,
renames its text over it and gives the lock up.

The environment saves the page at any step, also between the last comparison and
the rename, with any other text, one the page held before included. It stops a
writer at any step. Any two steps of the two writers and the owner can follow each
other in any order.

The exclusion of the lock and its takeover are the claim of
`verification/store-append`. Here the lock is one variable, and what it allows is
taken at its worst: see the next section.

## The lock

Age is not modelled. A writer that asks for the lock can get it at any step, from
a holder that stopped and from one that is only slow and goes on later. This is
wider than the minute of S3, so nothing is assumed about how long a step takes. A
writer whose lock went to the other cannot tell and goes on.

A release removes the lock only while it is the writer's own. A lock the other took
over stays, and so does the record of its holder. `withNoteLock` takes an owned lock
for that (`lockDirSyncOwned`), and the kept trace `overtaken-lock-stays` replays it.
So a lock is lost in one way alone: its holder was stopped until the other took it
over.

In the code the look at the folder and its removal are two calls, and `fs-lock.ts`
says so: a takeover between them would still have its folder removed. The model takes
them as one step. For that the writer has to stand still for the rest of a lock's life
between these two calls, and the taker loses a lock it holds.

A writer that finds the lock held waits or is refused as busy. Neither changes the
page, and the model has no step for the refusal: it leaves the state of a writer
that never gets the lock.

## The limit

A save takes no lock, so one that lands between the last comparison and the rename
is replaced (S5). The model keeps this step, `namedRevision` speaks of the page as
it was at the last comparison, and the witness `saveReplacedUnreached` is reached.
A stronger sentence, that a write never replaces a page which is not at the named
revision, is false for the protocol and is not claimed.

## A turn lost before the last comparison

S2 excuses the second applied write when one of the two lost its lock before its
replacement. That covers two orders, and the model keeps a witness for each. In
`overtakenUnreached` the lock went between the last comparison and the rename of its
holder. In `overtakenEarlyUnreached` it went before the last comparison: the first
writer takes the lock and is stopped, the second takes it over and compares, the
first goes on, compares too, finds the page as it was, and both rename. Nobody was
stopped between a comparison and a rename. The protocol does not exclude it, since a
holder does not look at its lock again. So `oneWinner` excuses a lock lost at any
moment before the rename, in either writer.

## Outside the model

1. A third writer, and a second call of one writer. They add no new outcome to
   `oneWinner`: a lock is lost only by a takeover, writers that kept theirs compare and
   rename one after the other, and the later one finds the text of the earlier unless
   the page came back. This is an argument and not a check of the model. The test
   `note-write-race.test.ts` runs three writers over the case where a release by name
   would have let the third one in.
2. What a caller on another machine is shown, and that its revision is made from
   that text alone. The model has one revision for each text.
3. A revision no read returned. It is one the page is not at, and the call refuses
   it as any old one.
4. Batches, a deleted, moved or locked page, and the page as another machine has it.
5. The kinds of a write. An update, an append and an edit differ in how the text is
   made, not in when it is compared.
6. The checksum itself: two texts with one checksum are taken for impossible.
7. The steps inside the lock itself: the look and the removal of a release (above), and
   the making of the folder and the probe of its time that follows. A folder removed between them ends the write with the error of
   the lock and leaves the page.

## State and observations

A revision is the text it was made from. The revision a call names is the one its
writer read, so `names` says only whether it names it.
`atKnown` and `afterOther` record at the last comparison whether the page was at the
revision the writer read and whether the other writer had renamed by then, `saved`
whether a save of the owner is the last change of the page between that comparison
and the rename, `wrote` the rename itself, and `lost` the phase in which the lock
went. They are raw facts, recorded at the step, and no step depends on them. In
particular the last comparison itself compares the page with `before`, what the call
read, and never with the named revision: that the two agree is what `namedRevision`
says.

`result` is set to `applied` at the rename, when the page is changed for every
reader, and not at the answer, which a stopped writer never gives.

`TEXTS` has four values: the text the page starts with, one of the owner, and the
text of each writer. The owner can save each of them, so the text of a writer can be
there before the writer.

## Guided export

The machine is parameterized by `guided` and `SCHEDULE`. The ordinary model and
the controls take `guided = false` with an empty schedule. An export of a trace
takes `guided = true` with one named schedule, which narrows the choice of the next
action and of its writer, its text and whether it names the revision, and leaves
every guard and rule unchanged. The declaration
`const guided: bool` and the instance bindings name the parameter; every use of it
is one of three forms, checked by `tests/verification/note-revision/guided.ts`:

1. a domain `nondet x = DOMAIN.filter(c => not(guided) or c == SCHEDULE[idx].<field>).oneOf()`;
2. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
3. the index update `idx' = if (guided) idx + 1 else idx`.

## Model layout

`model.qnt` holds the constants and the one machine with its invariants and
witnesses; `controls.qnt` holds the three negative controls, each the same machine
with one weakened rule: `SKIP_NAMED` does not compare the named revision when the
call begins; `SKIP_LAST` lets every last comparison pass; `REFUSE_LATE` lets the
rename happen first and refuses afterwards.

## Bounds and assumptions

One row per invariant id with the `maxSteps` of all its checks in `checks.json`.

| Id | Writers | Calls | Pages | Texts | Saves of the owner | Stops | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| namedRevision | 2 | 1 each | 1 | 4 | any within the bound | any within the bound | 10 | One rename and one read of the page are atomic; equal checksums mean equal texts |
| oneWinner | 2 | 1 each | 1 | 4 | any within the bound | any within the bound | 12 | The same |
| refusalKeeps | 2 | 1 each | 1 | 4 | any within the bound | any within the bound | 12 | The same |

A step is one of `save`, `read`, `call`, `takeLock`, `compare`, `rename`, `release`
or `stop`. Two whole calls with their reads take twelve steps. The longest story of
the sources, both writers applied with the old text brought back in between, takes
eleven, because the second can take the lock before the first gives it up.
`namedRevision` speaks of one write, whose story takes six; to it the other writer
is one more who replaces the page, and ten steps hold both calls up to their
renames.

The shortest runs that reach the controls and the witnesses, worked by hand:

| Check | Steps |
| --- | --- |
| `namedRevision-control` | 6: `read`, `save`, `call`, `takeLock`, `compare`, `rename` |
| `namedRevision-witness` | 5: one whole call without its release |
| `namedRevision-gap` | 6: the same with a `save` before the `rename` |
| `oneWinner-control` | 10: both calls without a release |
| `oneWinner-witness` | 9: one applied, the other up to its last comparison |
| `oneWinner-back` | 11: both calls without a release, and a `save` |
| `oneWinner-overtaken`, `oneWinner-early` | 10 |
| `refusalKeeps-control` | 6 |
| `refusalKeeps-witness` | 5 |

## Conformance, properties and seeded faults

The replay and the properties use the same two writer processes over one folder with
its own home, configuration and store. The reads, the writes and the lock are those of
production, and a writer only waits between two of its steps. `mapping.md` names the
places.

A property draws histories of at most the bound of its invariant and reads the
invariant after every action. A history is an action list of the invariant with one
more action put in at a drawn place, for either writer, or both calls in a drawn order
with up to two saves. The property counts the histories that reached each named
situation and fails below ten. The seed is fixed. For `refusalKeeps` it also asks that
no step of a writer but its rename changes the page.

Each patch in `faults/` weakens the same rule as the control of its row, all in
`write-batch.ts`: `namedRevision.patch` does not compare the named checksum,
`oneWinner.patch` leaves the last comparison out, `refusalKeeps.patch` replaces the
page first and refuses afterwards. A proof stages the property in a disposable copy:
the copy as it is passes, the patched one reports the named wrong result.

## Budget

On the developer machine, with other work running on it, the thirteen checks take 422
seconds with the starts of the checker, against the 15 minutes that rule 13 allows:
half of a leg's timeout. The three invariants take 71, 108 and 109 seconds, each
control and witness between 6 and 30. The export of the seventeen traces takes 8
seconds.

`namedRevision` also holds at twelve steps, but the check took 299 seconds in one run
and 369 in another, and the runner ends a check after 360. So its bound is ten.

On the same machine the replay takes 1 second, the three properties 7 seconds and
each of the three fault proofs 5 seconds.
