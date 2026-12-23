# Module `core/store-migration`

The domain module of Open Second Brain that moves a vault from the old layout, files below `Brain/`, into the store, and back: the dry run with its estimate, the run and its continuation, the import of later changes to the old layout, the rollback, the removal of the old tree, the workers that do these steps by themselves, the move of a store and of the machine state, and the reports about all of them. It is used through its door, `src/core/store-migration/index.ts`. The door exports `openStoreMigration()` and the types; every operation is a member of one of the 18 groups of the handle, loaded with its own files at the point of use, and the groups with their members are listed in `tests/helpers/store-migration-groups.ts`, to which `tests/contract/store-migration-door.test.ts` and `tests/contract/store-migration-loads.test.ts` hold the opener. The promises below are tested through that door in `tests/contract/store-migration-promises.test.ts` and, for two vaults in one process, in `tests/contract/store-migration-two-vaults.test.ts`.

A caller supplies the vault root, the machine (`MigrationSite`: the platform folders, the path of the configuration, the device, the store location, the switches of the automatic runs, the facts of the process) and the operations of other modules a run reads or calls, such as the owner-only copies, the claim of the view writer and of the dream owner, the readers of the policy and the managed-file upgrade. The production record of them is built by `src/cli/store-migration-host.ts`. An operation refuses a record without a member it needs with an error that names the member, before it reads or writes anything, and no catch turns that refusal into another outcome (`tests/core/store-migration/operations-required.test.ts`).

The checks of a brain read the migration through the group `diagnostics`, with `report` and `sizes`: the run of this machine, its records, the devices still on the old layout, the misfiled ids and what is left in the vault. The command or the tool that runs the checks loads these groups and hands their members to `core/brain/doctor` together with the machine they are asked about (`tests/contract/doctor-composers.test.ts`). None of the three loads an import, a rollback or a removal.

Two groups serve `core/maintenance`: `start` starts the automatic migration and the removal of the old tree when a vault is brought current, and `upgradeRecord` keeps the record of a failed automatic upgrade.

Two groups serve the daily pass of the dream. `laneRepair` holds the repair of the misfiled ids alone, and the caller of a pass hands it over together with the import of late writes from `transition`. `workerLog` holds the log of a detached worker, and the hook and the server that start a due pass load it when they start one.

A caller loads the group of a command before the command writes. From the first change of a file to its end a command loads no further source file, so an install that is replaced meanwhile cannot stop a run half way (`tests/cli/migrate-store-late-loads.test.ts`). One load of `o2b update` can follow the migration it runs: when a shared MCP process of an older version hands over and ran the watch service of the pulse board, the code that starts the service again. A start that fails is reported and changes nothing the migration wrote.

A write or a read that another module routes by itself, such as the brain log and the place of the recovery snapshot, asks the process which machine is switched. Every caller builds the record from the same process, so both name one machine. `ensureVaultCurrent` in the foreground is given a configuration: it runs its upgrade and its migration with the process naming that one.

## State

On disk, below the state of the device in the store: the state of the run (`state.json`), its journal, the backups with their manifest, the plan and the state of a rollback and of a removal, and the records of the workers. The gate and the marker of a switched machine are kept by storage, the items themselves by the store. Appended in place are the journal of a run, the journal of a rollback, and the log shards of the old layout a rollback writes back; every other file is replaced whole. The journal and the kept unreadable items belong to the owner of the account only. The module holds no value between calls.

## Promises

1. One run, rollback or removal works on a machine at a time, under the gate; a second one is refused before it writes, and a held gate is freed only by its owner or by the command for it.
2. Nothing is imported twice: a run that was stopped anywhere and continued leaves each item once, as an unbroken run does.
3. The backups stand and are verified before the first item is imported; without them the run stops and nothing is changed.
4. Nothing leaves the vault without a kept copy: a removal moves every file that is no rebuildable view to the archive, byte for byte, and imports late pages first.
5. What is written to the old layout after the switch arrives in the store once.
6. A rollback gives the old layout back whole, together with what was written to the store since, once.
7. The machine and the operations come from the caller, a missing operation is refused by name before any effect, and vaults do not affect each other.
