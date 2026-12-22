# Proposal

## Why

The store migration keeps its progress and its copies in files on the device. Several of them could be cut short, damaged or shared, and the next command then took a wrong turn:

1. An unreadable backup manifest, removal marker or removal journal counted as "there is none", which took the way back away or started a second removal over the first.
2. A copy of a skill, a token map or a state file that stopped part way left half a file, and the next run kept it as the user's own.
3. A restore followed links out of the vault and gave restored secrets the mode of their source.
4. One marker, watermark and throttle file served every vault of a store, so one vault's work replaced or delayed another's.
5. A store of a format this release does not know was opened and written to.
6. Copies and comparisons read whole files into memory, so a file of several gigabytes could not be moved.
7. A Brain snapshot failed when a lock file vanished between its listing and its archive, and a page renamed in that moment was left out without a word.
8. The state move and its rollback deleted a file that was edited after its copy was made, and followed links out of their folders.
9. The marker of a stopped skill accept syncs with the vault, and the recovery on another machine could change the file it names outside the vault.

## What Changes

1. Copies and records are published whole. A resumed migration without a readable manifest takes the backup again.
2. An unreadable removal marker refuses the rollback, and an unreadable removal journal refuses both the rollback and the removal; the message names the file and the next step. A cut rollback record or journal line no longer stops a rollback or loses the line after it, and a damaged snapshot archive gives way to a copy of it.
3. Restores check every place for links before they write, and secret folders are restricted to their owner before a secret lands, on Windows too.
4. The marker, the watermark and the throttle are kept per vault. The single files of earlier releases still count.
5. A store of a newer or unknown format is refused before any write.
6. Files are copied, hashed and compared in steps of a fixed size.
7. A snapshot lists the tree again when a lock or an entry vanished under it, and still fails when a content file is gone from its archive or cannot be read.
8. `o2b state migrate` and `o2b state rollback` delete a file only when its bound bytes are at the other end. `o2b state migrate` exits 1 when it kept a file, and names it. `o2b state rollback` refuses two folders that are one or lie one inside the other, has three new refusal codes, `leads_outside`, `not_a_state_path` and `copy_not_removed`, and takes `--config`, the machine config that placed the search index.
9. The recovery of a stopped skill accept changes a file outside the vault only where this machine recorded the same accept, in a new device-local folder `skill-accept/`. A marker under another proposal's name counts as unreadable.

## Capabilities

### New Capabilities

- `store-migration-state-files`: what a cut, damaged, shared or newer state file does to the commands that read it.
- `brain-snapshot-walk`: what a snapshot does when the tree changes while it is listed.

### Modified Capabilities

- `dependency-direction`: the removal marker has one path per vault, and the path of earlier releases is still read.

## Impact

`src/core/store-migration/`, `src/core/store-engine/`, `src/core/store/`, `src/core/state/`, `src/core/rules/gates/legacy-archive.ts`, `src/core/runtime/device-config.ts`, `src/core/runtime/owner-acl.ts`, `src/core/brain/secrets/`, `src/core/brain/manifest.ts`, `src/core/integrity/`, `src/core/fs-atomic.ts`, `src/core/fs/`, `src/core/snapshots/`, `src/core/surface/skill-accept-journal.ts`, `src/core/surface/skill-proposals.ts`, `src/cli/state.ts`, the text report of the migration command, `docs/brain-store.md` and `docs/cli-reference.md`. No setting changes. `o2b state migrate` and `o2b state rollback` change as said above. The per-vault files have new names in the device-local migration folder; an earlier release does not read them.
