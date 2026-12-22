# Proposal

## Why

Two operations on a migrated vault could lose content when they were stopped and run again:

1. A rollback copied the snapshot straight into the live `Brain/`. A stop in the middle of a page left half of it, and the next rollback imported that half as an edit of the user and wrote it back.
2. A removal of the legacy tree whose archive is on another volume copies, compares and deletes. A stop during the deletion left a partly deleted source; the next run saw that it differed from the archive and deleted the archive. Putting the tree back used the same move.

## What Changes

1. A rollback stages the snapshot inside `Brain/` and renames each entry into place, so a stop leaves entries whole or missing.
2. A move across volumes copies and checks everything before it deletes anything, deletes a source file only while the target holds the same bytes, and never deletes the target. Run again, it finishes, also when the target is already there on the same volume; what it replaces is kept beside the archive and named in the report.
3. State left by 2.6.4 or earlier is handled: half copied files of a stopped rollback are taken out after the tree is copied aside, and a removal refuses while a file in the vault is its archived version cut short.

## Capabilities

### New Capabilities

- `store-migration-interruption`: what a stopped rollback or a stopped move of the legacy tree leaves, and what running it again does.

## Impact

`src/core/store-migration/backup.ts`, `exporters.ts`, `journal.ts`, `removal.ts`, `auto-removal.ts` and `rollback.ts`, the text reports of the rollback and removal commands, the `replaced` field in the removal's `--json` output, and `docs/brain-store.md`. A rollback keeps a new device-local record, `rollback-restore.json`, until it ends. No setting, command or existing stored format changes.
