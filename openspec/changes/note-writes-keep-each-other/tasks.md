# Tasks

## 1. The lock

- [x] 1.1 A test with two processes that loses applied text without the change, and one that writes between the comparison and the rename of another writer.
- [x] 1.2 One lock for each note in the state folder of the machine, by its real path, with letter case and the composition of accents folded.
- [x] 1.3 Let a write inside a write of the same note run, take over the lock of a dead holder, and refuse a note that stays held.

## 2. The writers

- [x] 2.1 The note tools and the batch, with the code `note_busy`.
- [x] 2.2 The editors of fields and links: labels, attributes, tiers, link repairs, bridges, healed pages, graph imports, captured ideas, privacy marks and lifecycle changes.
- [x] 2.3 The annotation of markers, the rewrite of links, the move and the revert.
- [x] 2.4 A test that finds every caller of the two page editors (`writeEditedPage`, `editPageFrontmatter`) that neither takes the lock nor edits pages below `Brain/` alone.

- [x] 2.5 New notes of an import, a capture and a revert made exclusively, and a failed move that drops only a name it made.
- [x] 2.6 A repeated move that drops the old name of a note with two names, and nothing else.

## 3. Checks

- [x] 3.1 The load figures of hooks and commands are unchanged, and the cost of one write is measured.
- [x] 3.2 Module contracts, documents and changelog.
