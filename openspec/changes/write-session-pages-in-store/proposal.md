# Proposal

## Why

A write session answered `done` on a machine whose brain is in the store, but wrote its page as a file into the vault. The lists of the lanes and the search read the store there, so nothing found the page again. The `Brain/` folder the write made can also make a machine that has not recorded its store use files.

## What Changes

- The page of a write session goes through the page store of the lanes: a record on a machine whose brain is in the store, a file elsewhere.
- A commit over a file an earlier release left, whose text the store did not certainly take in, is refused with `target-unsettled` until `o2b brain migrate-store` has settled the file: it may be the only copy of its text.
- A path no record of the store can have is refused with `target-unnamed` before the session exists, and again at the commit.

## Capabilities

### New Capabilities

- `write-session-pages`: where the page of a write session is kept.

### Modified Capabilities

None.

## Impact

- `src/core/brain/notes/write-session/`.
- `docs/how-it-works.md` and `docs/cli-reference.md`.
