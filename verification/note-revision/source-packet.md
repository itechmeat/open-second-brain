# Source packet of the revision a caller names

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
note revision model of Open Second Brain. Every invariant of `invariants.md` is
written from the clauses quoted here, never from the code or its tests. Each
clause of a capability is cited by the capability and its requirement, so the
citation stays true after the change that holds it is archived into
`openspec/specs/`. A design is cited by its change and heading; its folder moves to
`openspec/changes/archive/` when the change is archived.

## S1. A write that names a revision

Document: capability `note-revision-guard`, requirement "A write can name the
revision it is based on".

> An update, an append or an edit that names a checksum SHALL be applied only when the page is still at it at the last comparison before its replacement, and SHALL otherwise be refused as `checksum_mismatch` with the current checksum and without a change. A write that names none SHALL behave as before.

Scenario "The page changes while the write runs":

> WHEN the page is at the named checksum when the write begins and is changed before the last comparison THEN the write is refused as `checksum_mismatch` with the checksum of the changed page

Scenario "A write that changes nothing":

> WHEN an update that would leave the page as it is names an old checksum THEN it is refused as any other write with an old checksum

## S2. Two writers with one revision

Document: the same capability, requirement "One of two writers with the same
revision wins".

> Of two writers on one machine that name the same checksum of one page, at most one SHALL be applied, unless the page was brought back to that checksum in between, or one of the two lost its lock before its replacement, because it was stopped for longer than a lock of the machine lasts.

## S3. The lock of a note

Document: capability `note-write-lock`, requirement "An applied write of a note
stays".

> A write that reads a vault note outside `Brain/`, changes it and writes it back SHALL make its last comparison with the text it read and the replacement of the note under one lock of that note, shared by the processes that use one state folder.

Document: `openspec/changes/note-writes-keep-each-other/design.md`, "When the lock
stays busy".

> A holder that dies leaves the lock behind. It is taken over at the age of one minute, as every lock of the store. Until then the note is refused. A shorter age would take the lock from a writer that a slow disk or a sleeping machine held up.

## S4. When the revision is compared

Document: `openspec/changes/exact-note-edits/design.md`, "The revision a caller
names", "Comparison".

> `expected_checksum` on an update, an append or an edit is compared right after the page is read, before a private part, a heading or a count is looked at. The write that follows keeps the bytes it read as the expected ones of the last comparison under the lock, which is there already.

> When the last comparison fails, a caller that named a checksum gets `checksum_mismatch` with the checksum of the page as it stands then, and one that named none gets `target_changed` as today.

> A write whose result stands on the disk already is refused as well when the checksum it names is an old one; one that names none has nothing left to do then and is answered as not updated, as today.

## S5. The limit

Document: the same section, "What stays open".

> an editor takes no lock, so a save between the last comparison and the rename is replaced, as today; a writer stopped for over a minute before its replacement can lose its lock and its turn; and a change on another machine is seen once the sync tool has brought it.

## Public names

The argument `expected_checksum` and the codes `checksum_mismatch` and
`target_changed` of the note write tools, as S1 and S4 name them.

## Open questions

None of the clauses contradict each other. Two things stay open in the code and are
excused or named, not modelled: a holder that was itself stopped for longer than a
lock lasts, which S2 excuses, and the look at the lock folder and its removal as two
steps of a release (`decisions.md`, "The lock").
