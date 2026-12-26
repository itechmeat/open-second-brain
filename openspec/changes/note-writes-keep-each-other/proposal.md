# Proposal

## Why

Two processes on one machine that wrote the same vault note could lose text that was reported as applied. A write compares the note with the text it read and then renames the new text over it. A write of the other process between these two steps was replaced, and both had answered that they were applied. Two processes that kept appending to one note lost 11 of 149, 9 of 148 and 1 of 156 applied appends in three measurements.

## What Changes

1. Every write that reads a vault note, changes it and puts it back makes its last comparison and the rename under one lock of that note. This holds for the note tools and the batch, for labels, attributes and tiers, for link repairs, accepted bridges and healed pages, for the annotation of markers, for graph imports, captured ideas and the repair of privacy marks, for the lifecycle changes of a memory that is a vault note, and for `o2b brain links normalize --write`.
2. A move holds the lock of the note it moves, and a revert the lock of the note it puts back or removes. A revert also compares the note once more right before it writes.
3. A move and `links normalize` rewrite the links in the text a note holds at that moment, not in the text an earlier read found.
4. A note whose lock stays busy is refused, and nothing of it is written. The note tools answer with the new code `note_busy`.
5. `o2b brain links normalize --write` names a note it had to leave and exits 1, and so does a folder move of `o2b brain note-lifecycle`.
6. A note made under a free name by an import, a capture or a revert never replaces one that took the name meanwhile.

## Capabilities

### New Capabilities

- `note-write-lock`: what two writers of one vault note on one machine may expect of each other.

### Modified Capabilities

None.

## Impact

1. Code: `src/core/store/local-lock.ts` (`withNoteLock`), `src/core/vault.ts` (`writeEditedPage`, `editPageFrontmatter`) and the writers named above.
2. Module contracts: `core/brain/notes`, `core/claims`, `core/brain/link-graph`, `core/brain/portability` and `core/upkeep` import `src/core/store/local-lock.ts` as an exception until the storage engine has its door. No tier changes: the lock and its takeover belong to the storage engine, and the model `verification/store-append` covers them.
3. Stored data: nothing in the vault or the store changes. The state folder of the machine gains the folder `note-locks`, which holds a lock only while a note is written.
4. Not in this change: a checksum that a caller sends with its write, the reading and editing of single lines or sections, and notes that are locked for longer than one write.
5. Pages below `Brain/` keep the protection they have.
