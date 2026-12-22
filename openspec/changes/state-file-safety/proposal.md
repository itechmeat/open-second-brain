# Proposal

## Why

The store migration keeps its progress and its copies in files on the device. Several of them could be cut short, damaged or shared, and the next command then took a wrong turn:

1. An unreadable backup manifest, removal marker or removal journal counted as "there is none", which took the way back away or started a second removal over the first.
2. A copy of a skill, a token map or a state file that stopped part way left half a file, and the next run kept it as the user's own.
3. A restore followed links out of the vault and gave restored secrets the mode of their source.
4. One marker, watermark and throttle file served every vault of a store, so one vault's work replaced or delayed another's.
5. A store of a format this release does not know was opened and written to.

## What Changes

1. Copies and records are published whole. A resumed migration without a readable manifest takes the backup again.
2. An unreadable removal marker refuses the rollback, and an unreadable removal journal refuses both the rollback and the removal; the message names the file and the next step. A cut rollback record or journal line no longer stops a rollback or loses the line after it, and a damaged snapshot archive gives way to a copy of it.
3. Restores check every place for links before they write, and secret folders are restricted to their owner before a secret lands, on Windows too.
4. The marker, the watermark and the throttle are kept per vault. The single files of earlier releases still count.
5. A store of a newer or unknown format is refused before any write.

## Capabilities

### New Capabilities

- `store-migration-state-files`: what a cut, damaged, shared or newer state file does to the commands that read it.

### Modified Capabilities

- `dependency-direction`: the removal marker has one path per vault, and the path of earlier releases is still read.

## Impact

`src/core/store-migration/`, `src/core/store-engine/identity.ts`, `src/core/store/`, `src/core/rules/gates/legacy-archive.ts`, `src/core/runtime/device-config.ts`, the text report of the migration command, and `docs/brain-store.md`. No setting or command changes. The per-vault files have new names in the device-local migration folder; an earlier release does not read them.
