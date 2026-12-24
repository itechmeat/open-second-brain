# Design

## One lock for each note, on this machine

The lock is the directory lock the brain store uses (`withLocalLock`): created in one step, waited for with a bound, taken over from a holder that died. It lies in the state folder of the machine. In the vault a sync tool would carry it to other machines, and it would stand among the notes.

Its name is a digest of the real path of the note. Links are resolved first. Letter case and the composition of accents are folded on every system, not only where the file system ignores them: asking the file system would need a probe for each folder, and two notes that differ in nothing else only wait for each other a little.

Where the state folder takes no lock at all, the write is refused with an error that names the folder. A write without the lock would hide that the promise does not hold; the brain store cannot write there either.

## What lies under it

Only the last comparison and the rename, and for a revert, a move and a rewrite of links the one read before them. The text is prepared outside. A note that changed after it was read is refused as before, because the prepared text answers a note that is no longer there; the caller reads again. The rewrite of links is computed again instead, since it holds for any text.

An import or a capture that found no note under a name looks again under the lock before it makes one. A note that came meanwhile stays: the captured idea is added to it, and the import names it and goes on.

A write inside a write of the same note runs under the lock that is held. The work under the lock is synchronous, so the set of held notes is one of the call that runs.

A batch looks at all its notes first, each under its own lock, and then writes them one after the other, holding one lock at a time. Two batches over the same notes in another order can therefore not wait for each other. A lock that turns busy between the look and the write stops the batch there, and the answer says how many operations are written, as for a note that changed.

## When the lock stays busy

A write waits as long as any short lock of the store does, five seconds unless set otherwise, and is then refused by the name of the note. An editor of fields reports this as a page it left as it was, which its callers already handle: a repair or an import passes over the note, names it and goes on.

A holder that dies leaves the lock behind. It is taken over at the age of one minute, as every lock of the store. Until then the note is refused. A shorter age would take the lock from a writer that a slow disk or a sleeping machine held up.

## What stays open

1. An editor takes no lock. A save between the last comparison and the rename is still replaced, and so is a write by an editor that does not look.
2. A writer that is stopped for more than a minute between the comparison and the rename, and then goes on, replaces what was written meanwhile.
3. Two machines that write one note are for the sync tool to settle.
4. A process of an earlier release takes no lock.
5. A deletion of a note takes no lock. An append at that moment can bring the note back.
