# Proposal

## Why

The human view reads an edit of its own pages back as the owner's word. Faults in what reaches those pages, and in what is kept of an edit:

1. With the view folder at the vault root, or in another place the note tools may write, a tool of an agent could write a page the view then read as the owner's edit, and a reworded rule gained human authority.

## What Changes

1. No write of an agent reaches a page whose edits count as the owner's. The note tools, imports, link repairs, marker writes, exports to a named path and the inbox drain refuse such a page by name before the write, or pass it over and say so, however its path is spelled.

## Capabilities

### New Capabilities

- `view-edit-authority`: what may write a page of the human view, and what becomes of an edit the owner makes there.

## Impact

`src/core/rules/gates/`, `src/core/fs-atomic.ts`, the note, link and portability writers of `src/core/brain/`, `src/core/sources/capture/` and the commands that take a destination. No setting, command or stored format changes. An export or a note write whose path is a page of the view, or a folder of its pages, is now refused.
