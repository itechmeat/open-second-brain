# Decisions of the late answer model

The choices of the late answer model of Open Second Brain and why they were made.
The rules are those of [the verification rules](../../docs/verification.md); the
design is the change `repairs-lose-nothing`, decision 3.

## Boundary

Inside the model are one item of the dream work queue, the one rule it was
written from, the note and the applied record its answer ends in, and the passes
of one device, one after another. The rule is there, private or gone; the item is
waiting, accepted, finished or closed. The environment makes the rule private or
removes it at any step, also between two writes of a pass and while no process
runs, and ends the process at any step. The passes of one device never overlap,
because the queue lock and the pass lock are taken around the whole apply; that
is the claim of the lock, not of this model.

One rule stands for each of several: what the protocol asks of an item is asked
about every source of it, and what remains when one of two is gone is a new item,
which begins this model again.

## The limit

The rule is read when the apply of the item begins, under the lock that covers
the apply. A removal takes no lock of the queue, so one that lands between that
read and the write of the note is not seen (S5). The model keeps this step: the
environment may act between `beginApply` and `writeNote`, `applyFresh` speaks of
the rule as it was when the apply began, and the witness
`removedBetweenUnreached` is reached. A stronger sentence, that no note is ever
written from a rule that is gone, is false for the protocol and is not claimed.

## Outside the model

1. A part of the store that cannot be read, and the summaries over summaries. The
   scenario tests in `tests/core/brain/dream-queue/late-answers.test.ts` hold
   them. The partition an item moves to on a device that lacks it is held by
   `rollup-producer.test.ts` in the same folder.
2. Other machines. A removal that has not arrived is a removal that has not
   happened yet for this device.
3. A rule that comes back after its removal, or that is shared again after it was
   private. Neither gives a wrong note: the first is a removal the pass did not
   see, the second leaves a note more private than it has to be.
4. The note of a pass that stopped before its record, when the rule is removed
   before the next pass. The item is closed and the note stays: it was written
   while its rule was there, as any finished note of a rule removed later.
5. The order of two answers, leases, retries and expiry, and an answer that waits
   for the owner's review (`dream.apply_drafts: review`).

## State and observations

`source` and `reserved` are the rule: what it is now, and whether it is or was
private, which a retired rule keeps. `work`, `itemPrivate` and `records` are the
item; an item that was asked again because its rule became private is the same
`work` with `itemPrivate` set, since the queue follows a replaced item to its
successor. `notes` and `notePrivate` are the note. `noteFrom` and `noteAt` are the
rule as it was when the apply that wrote the note began and when it wrote, `began`
the same for the latest apply: raw facts recorded at the step. `writeNote` copies
`began` into `noteFrom`; no guard and no other variable depends on them. `pass`
and `up` are the process. `onceShared` and `stoppedAfterNote`
are history for the witnesses.

## Guided export

The machine is parameterized by `guided` and `SCHEDULE`. The ordinary model and
the controls take `guided = false` with an empty schedule. The trace export takes
`guided = true` with one named schedule, which narrows the choice of the next
action and leaves every guard and rule unchanged. No action has a choice of its
own. The declaration `const guided: bool` and the instance bindings name the
parameter; every use of it is one of two forms, which
`tests/verification/dream-queue/guided.ts` checks:

1. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
2. the index update `idx' = if (guided) idx + 1 else idx`.

The trace tool is the one in the rule-lifecycle test folder.

## Model layout

`model.qnt` holds the constants and the one machine with its invariants and
witnesses; `controls.qnt` holds the three negative controls, each the same machine
with one weakened rule: `SKIP_RECHECK` applies the accepted answer without reading
its rule again; `RECORD_BEFORE_NOTE` writes the applied record before the note;
`KEEP_WRITTEN_NOTE` leaves a note of the item as it stands when the pass meets it
again.

## Bounds and assumptions

The table is held to `checks.json` by the protocol's checks: one row per
invariant id with that id's `maxSteps`. The longest story of the sources, a note
written as shared, a stop, the rule made private and a second pass that finishes
the item, takes nine steps; the tenth leaves room for one more event in it.

| Id | Devices | Items | Rules | Passes | Environment actions | Crashes | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| applyFresh | 1 | 1 | 1 | any within the bound | make private, remove | any within the bound | 10 | One write is atomic; passes of one device do not overlap; a removed rule stays removed |
| applyOnce | 1 | 1 | 1 | any within the bound | make private, remove | any within the bound | 10 | The same; read when no pass is between its writes |
| privateNote | 1 | 1 | 1 | any within the bound | make private, remove | any within the bound | 10 | The same; a private rule stays private |

A step is one of `accept`, `makePrivate`, `remove`, `beginApply`, `writeNote`,
`writeRecord`, `crash` or `restart`.

## Conformance, properties and seeded faults

The replay and the properties call the same adapter, a device with its own home,
configuration and store, through the door of `core/dream`. The passes, the takes
and the answers are the calls of production; only the text of the answer is made
by the test.

A property draws histories from the action lists of its invariant, with one more
action put in at a drawn place, over one or two rules, and reads the invariant
after every action. For `applyFresh` it also reads the words of the note. It
counts the histories that reached each named situation and fails below ten. The
seed is fixed. `applyOnce` leaves out two cases the model does not have: an answer
accepted after the last pass, which no pass has met, and an item over two rules
that was replaced by one over the rule that is left, which waits to be asked
again.

Each patch in `faults/` weakens the same rule as the control of its row:
`applyFresh.patch` leaves the recheck out of the pass, `applyOnce.patch` writes
the applied record before the note, `privateNote.patch` takes a note of the item
for finished without asking whether it is private enough. A proof stages the
property in a disposable copy: the copy as it is passes, the patched one reports
the named wrong result.

## Budget

On the developer machine the ten checks take 30 seconds with the start of the
checker and the export of the fourteen traces 8 seconds, against the half of a
leg's timeout that rule 13 allows.

On the same machine the replay takes 4 seconds, the three properties 34 seconds
and the three fault proofs between 19 and 26 seconds each.
