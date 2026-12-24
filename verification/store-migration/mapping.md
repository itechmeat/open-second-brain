# Model to code mapping

How the store migration model (`verification/store-migration/rows/*.qnt`)
is replayed against the migration code by
`tests/verification/store-migration/adapter.ts` and `replay.test.ts`.
Every operation a route offers (`migrateStore`, `rollback`,
`removeLegacy`, `runAutoTransition`, `forceReleaseGate`) is called through
the door of the module, `src/core/store-migration/index.ts`, with the
groups `run`, `rollback`, `removal`, `transition` and `gate`. The table
names an inner file only where the adapter prepares a state no operation
leaves by itself or reads a durable fact. The adapter only builds the host record the production route builds, prepares a
temporary machine and projects durable facts back into model variables.

## Host record and temporary machines

The adapter builds the `StoreMigrationHost` that `src/cli/store-migration-host.ts`
builds (`storeMigrationHost`) and passes it as `host` to
`migrateStore`. Every temporary machine lives under one
directory removed by the scenario: a vault, a store root outside the vault
or the store of a two-machine fleet, a config file, and sandboxed home,
state, data, cache and Windows app-data directories. No test reads or
writes the user's own state.

## Actions

`init` of each row is the scenario setup. The adapter reads the trace's
initial variant and builds that environment through the real files and
records (a live or dead gate, a busy run, a missing shard, pending cohort
devices, one or two vault roots, a machine without the private partition,
and an idle or busy rollback gate), never from a schedule default. It
records the initial observation from the durable files and drives each
later state through the real call below. Each trace state records the
action, its choice and the row's state; the adapter compares every field
of the state.

| Row                        | Model actions and choices                                                                                                                                   | Code called by the adapter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gateHeld`                 | `attempt` `forceRelease`; `crash` `dies` `reused`                                                                                                           | `quiesce.ts` `holdGateFor` in setup and `forceReleaseGate` for the attempt; observes `readMigrationGate`, the process probes and the refusal result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `oneRunnerPerVault`        | `attempt` `rollback` `removeLegacy`; `crash` `dies` `reused`                                                                                                | `quiesce.ts` `holdGateFor` for the migration gate in setup and for the second runner in the attempt; observes the gate record, the process probes and the refusal result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `backupBeforeImport`       | `attempt` `copyBackup` `verifyBackup` `importRecords`; `deliver` `tamper`                                                                                   | `backup.ts` `takeMigrationBackups` over `migrationCatalogue` for the backup and its manifest, and `migrateStore` for the import; the model's `copyBackup` splits the copy and manifest write inside that call so `tamper` can stand between the manifest and the test restore. Observes the source, copy and manifest hash maps, whether the calls returned or threw, and the migrated store records.                                                                                                                                                                                                                                                                                                                                                                           |
| `importOnce`               | `attempt` `runCrashA` `runCrashB` `runClean` `secondRun`; `crash` `dies` `reused`; `resume` `resume`                                                        | `migrateStore` with `importBatchItems = 1` and the existing `hooks.afterItemAppended` throw between a record and its journal row, then `migrateStore` with `resume`; observes the migrated records per item key, the journal rows, the run state and the gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `laterMachineWaitsForCut`  | `attempt` `laterMigrate`; `deliver` `other` `last` `duplicate` `completion`                                                                                              | A two-device store prepared with `appendRecord`: one event record and a `migration-done` cut of two records ending at it. `migrateStore` on the later device; `deliver other` appends another event record to the same shard, `last` delivers the missing cut record, `completion` appends the `migration-done` of a store that held only the marked record, and `duplicate` repeats a delivery without changing the shard copy; observes the import marks, the completion, the cut, the local shard record ids, the outcome mode, the switched state and the migrated records.                                                                                                                                                                                                                                                                                                                          |
| `removalAfterVerifiedCopy` | `attempt` `importRecords` `verifyImport` `remove`; `deliver` `loseShard`                                                                                    | `migrateStore` with the existing `hooks.beforeVerify` throwing to stop after the import for `importRecords`, clearing the event shards for `loseShard`, then `migrateStore` with `resume` for `verifyImport`, and `removeLegacy` for `remove`; observes the legacy item count, the journal rows whose record ids are still in the store, the migration state, the switch, the removal and the call outcomes.                                                                                                                                                                                                                                                                                                                                                                    |
| `removalWaitsForCohort`    | `attempt` `remove` `removeForced`; `deliver` `switchOne` `retireOne` `lateOne` `recordsInFlight` `recordsArrive`                                            | A one-machine `makeFleet`: `migrateStore`, `migration.silent_device_days` set to zero; `deliver switchOne` records a `device-switched`, `retireOne` a `device-retire`, and `lateOne` writes a legacy shard of a new device; `removeLegacy` runs the removal; observes the result, the forced flag, the cohort, switched and retired sets from `cohortStatus`, and the in-flight set from `cohortRecordsInFlight`. The adapter handles `switchOne`, `retireOne`, `lateOne`, `remove` and `removeForced`, and the kept trace drives `remove`; `recordsInFlight` and `recordsArrive` are reached by the generated property alone, whose `inFlight` histories record a `migration-done` cut naming a shard this store lacks and run `removeLegacy` against `cohortRecordsInFlight`. |
| `nothingLeavesUnkept`      | `attempt` `remove` `resume`; `deliver` `collide` `clear`                                                                                                    | A one-machine `makeFleet`: `migrateStore`, the other cohort devices retired by records, then `removeLegacy` with the archive destination collision; observes the vault roots, the archive root directories, the collision, `readRemovalInProgress` and `readRemovalMarker`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `lateLinesBeforeRemoval`   | `attempt` `remove` `resume`; `deliver` `privatePage` `archivePage`; `crash` `interrupt`                                                                     | A one-machine `makeFleet`: `migrateStore`, the other cohort devices retired, `moveNeverHeld` taking the private partition off this machine, a private page delivered, then `removeLegacy`; a resumed scenario prepares the removal journal and archived tree with the private page. Observes the partition, the vault and archive pages, the journal, the legacy tree, the marker and the result.                                                                                                                                                                                                                                                                                                                                                                               |
| `lateLinesOnce`            | `attempt` `firstImport` `lateImport`; `deliver` `append` `editAppend` `edit`                                                                                | `migrateStore` for the first import, a real edit or append to the legacy shard, then `migrateStore` in `transition` mode; observes the file lines, the migrated versions by item key and the incremental-read state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `rollbackOnce`             | `attempt` `rollback`; `deliver` `late` `lateAgain`; `crash` `dies` `reused`                                                                                 | `migrateStore`, a store `log-event` record appended by `appendRecord` when delivered, then `rollback`; observes the store records, the backup snapshot, the legacy log occurrences, the rollback state and the gate. `lateAgain` has no durable step of its own and the replay refuses it; the kept trace does not drive it.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `rollbackRestoresWhole`    | `attempt` `rollbackClean` `rollbackCrashAfterReplay` `rollbackCrashAfterRestore` `rollbackCrashBeforeState` `rollbackCrashDuringRestore`; `resume` `resume` | `migrateStore`, a store `log-event` after the switch, `rollback` with the existing `hooks.afterReplayed` crash, then `rollback` again; observes the switch, the store record, the legacy log rows, `rollback.json` and the rollback journal. The adapter handles `rollbackClean`, `rollbackCrashAfterReplay` and `resume`, and the kept trace drives `rollbackCrashAfterReplay` and `resume`, the only crash the code offers a hook for; `rollbackCrashDuringRestore` is reached by the generated property alone, which empties the legacy tree as a restore that died after its removal leaves it and runs `rollback` on it, and `rollbackCrashAfterRestore` and `rollbackCrashBeforeState` are model bounds with no replay.                                                   |

The adapter also exports the two members of the group `gate`
and the wrappers `runMigrationEntry`,
`migrateStoreEntry`, `rollbackEntry`, `removeLegacyEntry` and
`autoTransitionEntry`. The property tests use the same wrappers, the
automatic transition by `runAutoTransition`, and the
same temporary machines.

The kept removal trace drives the archive move to the destination collision
(a file at the archive place of `Brain`, and one where the first would be
kept, since a taken place alone is set aside) through `removeLegacyEntry`, catches the real interruption the move loop
raises after the first root moved, clears the collision, and drives the
resumed `removeLegacyEntry` that finishes the remaining root and writes the
marker last. The kept rollback trace drives the restore and the replay
through `rollbackEntry` with the existing `afterReplayed` hook, which throws
after the replayed record, and then drives the resumed `rollbackEntry` that
keeps the restored tree and finishes without losing the record.

## Observable facts compared after every step

The trace state holds the row's `state` record with every model field.
Every field comes from the adapter's observation of durable facts or the
real call's result, never from the schedule:

- `gatePresent`, `holderPid`, `holderStart`, `procAlive`, `procStart`,
  `lastAttemptRunning`, `lastAttemptRefused`, `lastAttemptReleased`: the
  gate file read through `readMigrationGate`, the process probes, the
  recorded start identity and the call result;
- `gateKind`, `holderAlive`, `gateStart`, `holderStart`, `firstWasRunning`,
  `secondStarted`, `refused`: the gate file, the process probes and the
  real `holdGateFor` result;
- `surfaces`, `sources`, `copies`, `manifest`, `backupTaken`, `testRestored`,
  `verified`, `refused`, `imported`, `records`: the source files, the
  manifest rows and their hashes against the backup copy hashes, the
  `takeMigrationBackups` outcome and the migrated store records;
- `recordsA`, `recordsB`, `journalA`, `journalB`, `phase`, `gatePresent`,
  `gateAlive`, `gateStart`, `procStart`, `secondRefused`: the migrated
  marks per item key, the journal file rows, `state.json` and the gate;
- `cutCount`, `cutLast`, `shard`, `waiting`, `laterWrote`, `switched`: the
  `migration-done` cut, the local event shard records, the `migrateStore`
  outcome mode, the switch and the migrated records;
- `legacyItems`, `journaled`, `stored`, `migrated`, `switched`, `refused`,
  `removeTried`, `removed`: the legacy inbox items, the journal rows whose
  record ids remain in the store, the switch, the removal and the result;
- `cohort`, `switched`, `retired`, `inFlight`, `forced`, `removed`,
  `refused`, `attemptPending`: the removal result, `cohortStatus` device
  states, the `cohortRecordsInFlight` device list, the forced flag and the
  pending legacy devices observed before the removal attempt;
- `allRoots`, `vaultRoots`, `archiveRoots`, `blocked`, `journal`, `marker`,
  `interrupted`: the vault directories, the archive directories, the
  collision file, `readRemovalInProgress` and `readRemovalMarker`;
- `hasPrivate`, `vaultPages`, `archivePages`, `journal`, `vaultIntact`,
  `archived`, `marker`, `refused`: the store partition, the private pages
  in the vault and archive, the removal journal, the legacy tree, the
  marker and the result;
- `line1`, `hasLine2`, `importedV1`, `importedV2`, `imported2`,
  `hasWatermark`, `knownLine1`, `knownLines`: the legacy shard lines, the
  migrated records by item key and the incremental-read state;
- `store`, `snapshot`, `writesR1`, `writesR2`, `switched`, `rolledBack`,
  `gatePresent`, `gateAlive`, `gateStart`, `procStart`, `refused`: the
  store records, the backup snapshot, the legacy log occurrences, the
  rollback state, the switch and the gate;
- `switched`, `lateInStore`, `recordPresent`, `snapshotPresent`,
  `restoredState`, `journalDone`: the switch, the late store record, the
  legacy log rows, `rollback.json` and the rollback journal.

## Fault scope

Each seeded fault is a unified diff of one file under
`src/core/store-migration/`, applied by
`tests/verification/store-migration/tree-patch.ts`, the strict applier:
headers must name the one repository path with `a/` and `b/`, hunk
counts must match, context must stand exactly at its line, paths and
imports must stay inside the disposable copy, and the copy is removed on
every outcome. The fault child imports the staged copy's properties
module, so its adapter, the door with its groups and the fixtures all come from the
disposable copy. A clean staged copy passes the row's property and the
patched copy reports the row's named wrong result.
