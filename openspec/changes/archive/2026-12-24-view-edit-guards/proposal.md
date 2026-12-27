# Proposal

## Why

The human view reads an edit of its own pages back as the owner's word. Faults in what reaches those pages, and in what is kept of an edit:

1. With the view folder at the vault root, or in another place the note tools may write, a tool of an agent could write a page the view then read as the owner's edit, and a reworded rule gained human authority.
2. On a frozen brain that keeps its pages, a render stored the edit the owner had made on a page, while the same brain refused every other content write.
3. A board file edited to the same text again later was written over without being kept, once the first version had left the days `o2b view recover` lists.
4. A large edit refused once and made again after a newer edit was refused again, and the command the report named had nothing to accept.

## What Changes

1. No write of an agent reaches a page whose edits count as the owner's. The note tools, imports, the review queue, reverts, the uninstall of a knowledge pack, the rollback of a skill accept or of a state migration, link repairs, marker writes, exports to a named path and the inbox drain refuse such a page by name before the write, or pass it over and say so, however its path is spelled.
2. While the brain is stopped a render refuses the edit as `o2b brain feedback` refuses a write. The page keeps the edit, and the first render after the stop takes it.
3. The same text on a board file is kept again when it comes back later; the same bytes seen twice around one render stay stored once.
4. A refused edit made again on the page is kept again with its refusal, so `o2b view accept` offers it. It is still never applied by itself.

## Capabilities

### New Capabilities

- `view-edit-authority`: what may write a page of the human view, and what becomes of an edit the owner makes there.

## Impact

`src/core/rules/gates/`, `src/core/fs-atomic.ts`, the note, link and portability writers of `src/core/brain/`, `src/core/sources/capture/`, `src/core/surface/`, `src/core/store-migration/`, `src/core/view/`, `src/core/store/` and the commands that take a destination. The command line loads its installer only for the commands that use it. No setting, command or stored format changes. An export or a note write whose path is a page of the view, or a folder of its pages, is now refused.
