# Design

## One lock for each note, on this machine

The lock is the directory lock the brain store uses (`withLocalLock`): created in one step, waited for with a bound, taken over from a holder that died. It lies in the state folder of the machine. In the vault a sync tool would carry it to other machines, and it would stand among the notes.

Its name is a digest of the real path of the note. Links are resolved first. Letter case and the composition of accents are folded on every system, not only where the file system ignores them: asking the file system would need a probe for each folder, and two notes that differ in nothing else only wait for each other a little.

Where the state folder takes no lock at all, the write is refused with an error that says so. A write without the lock would hide that the promise does not hold; the brain store cannot write there either.

## What lies under it

Only the last comparison and the rename, and for a revert, a move and a rewrite of links the one read before them. The text is prepared outside. A note that changed after it was read is refused as before, because the prepared text answers a note that is no longer there; the caller reads again. The rewrite of links is computed again instead, since it holds for any text.

An import, a capture or a revert that found no note under a name makes the note exclusively: the finished file is linked to the name, which fails when the name is taken. The lock alone is not enough there, because a new note and the target of a move take no lock of that name. A note that came meanwhile stays: the captured idea is added to it, the import names it and goes on, and the revert reports the drift. Where the file system knows no hard links, a rename right after a last look takes the place of the link, and a note made between the two is replaced. The look is repeated before every attempt of a rename that Windows refuses for a moment.

A move that fails takes back only a name its own steps made, and only while the file there holds nothing the source lacks. A failure before that, such as a busy lock, leaves the destination alone.

A move that stopped between its two steps leaves one file under two names. Its repeat asks again under the lock whether they still are one file. If they are, it drops the old name only; if not, the new name is occupied. The folders are read to tell two names from one name in another letter case, where dropping the old name would drop the note.

A write inside a write of the same note runs under the lock that is held. The work under the lock is synchronous, so the set of held notes is one of the call that runs.

A batch looks at all its notes first, each under its own lock, and then writes them one after the other, holding one lock at a time. Two batches over the same notes in another order can therefore not wait for each other. A lock that turns busy between the look and the write stops the batch there, and the answer says how many operations are written and from which one on to repeat, as for a note that changed. No receipt of such a batch is kept, so the whole batch sent again would write the first ones twice.

## When the lock stays busy

A write waits as long as any short lock of the store does, five seconds unless set otherwise, and is then refused by the name of the note. An editor of fields reports this as a page it left as it was, which its callers already handle: a repair or an import passes over the note, names it and goes on. The refusal does not say who holds the note, because it can reach a caller on another machine.

A holder that dies leaves the lock behind. It is taken over at the age of one minute, as every lock of the store. Until then the note is refused. A shorter age would take the lock from a writer that a slow disk or a sleeping machine held up.

## What stays open

1. An editor takes no lock. A save between the last comparison and the rename is still replaced, and so is a write by an editor that does not look.
2. A writer that is stopped for more than a minute between the comparison and the rename, and then goes on, replaces what was written meanwhile.
3. Two machines that write one note are for the sync tool to settle.
4. A process of an earlier release takes no lock.
5. A deletion of a note takes no lock. It can take an append of that moment with it, although the append was reported as applied, or the append can bring the note back.
6. The lock holds for processes that share one state folder. A process with a state folder of its own is as another machine.
7. A lock is judged by its age. When the clock is set back while a dead holder leaves one, the lock is dated in the future and the note stays refused until the clock has passed that date by a minute.
