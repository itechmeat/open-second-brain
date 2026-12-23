# Design

## Context

Figures marked M were measured with `bun run boundaries:measure -- --module core/store-migration`, a static closure of value imports, and the resolve tracer of `tests/helpers/route-load-trace.ts`, on the tree with the declared policy, secrets, decision model, claims, rules, notes, link graph and portability modules, before any part of `search-door` and before the two corrections below. Figures marked P are projected by replaying a measured trace without the edges a slice removes, or from a static closure. A projection decides the shape, never the acceptance.

| Fact (M) | Figure |
| --- | --- |
| Files and lines of the unit | 56, 21394 |
| Names that shipped code outside takes | 120 |
| Shipped importing edges, edges from tests | 59, 236 |
| Shipped importers | 24 files: 7 under `src/cli`, 16 under `src/core`, 1 under `hooks` |
| Inner files of declared modules it reaches | 15, by 24 recorded edges: policy 6 files, claims 3, rules 4, secrets 2 |
| Host files imported | 7 |
| Files of later modules imported | 3 |
| Forwarding file imported | 1, `src/core/brain/time.ts` |
| Exceptions the measurement prints, search files among them | 90, 6 |
| Carried C2, D1 and R4 entries | 3, 24, 1 |

The unit is class `eligible` for every shipped importer, and search imports nothing from it.

**Done by earlier changes.** The unit takes store creation, the upgrade run, the view writer role, the dream owner claim and owner protection from `StoreMigrationHost`, starts a detached process through `requireDetachedLauncher`, and holds the upgrade state and the dream owner constants itself. The one builder of the host record is `src/cli/store-migration-host.ts`. This change completes that form and does not replace it.

**Two corrections merge before part 1.** They repair defects of released versions and are not part of this change:

- the first, `interrupted-migration-moves`, makes the restore of a rollback and the archive move across volumes safe to interrupt (capability `store-migration-interruption`);
- the second makes the remaining state files whole or refused, checks restored paths, keeps restored secrets readable by their owner only, separates the state of two vaults and refuses a store of an unknown format.

**Where the files of a hook come from (M).** `src/core/brain/runtime-notices.ts` loads 49 files of the unit, because `auto-removal.ts` holds the notice reader beside the removal worker, and `move-into-vault.ts` holds the relocation line beside the move. A session start loads 51 and needs 15 of them. `src/core/view/auto-render.ts` loads 21, and three hooks import it only for `deviceHookAuditDir`, which needs none of them.

## Decision 1. Two parts, split for a dependency

| Part | Work | Acceptance | A violation that must fail |
| --- | --- | --- | --- |
| 1 | Missing safety tests, lowered names, ports, light reader files | Every property of Decision 2 has a test; the measurement prints no `inner`, `shim`, `host` or `later` line apart from search; loads as Decision 6 states | An inner import restored: the direction test names it. A member left out by a composer: the refusal test names it |
| 2 | The door, its consumers, the names of search, the declaration, contract page and records | The gate accepts the declaration; route pins and promises pass; the change is ready for archive | A value exported by `index.ts`, or a new edge to an inner file: the door test and rule D1 name it |

A declared unit may keep no edge to an inner file of a declared module, and six files here import search files. This unit can therefore be declared only after search is, while its ports need only the merged part 1 of `search-door`. No third pull request has a dependency or safety reason.

**The doors part 1 widens.** Part 1 adds names to the policy, rules and secrets doors. Their capabilities are defined by changes that are still open, so no requirement of `openspec/specs/` becomes false, and the deltas of this folder take effect at archive, as those of `search-door` do. If one of these capabilities is in `openspec/specs/` when part 1 is prepared, its delta leaves this folder and part 1 carries it as a change of its own, archived there.

## Decision 2. The properties of the store come first

"Stays" means: the same result, the same bytes, the same order of writes. File names without a folder lie in `tests/core/store-migration/`.

**Held today**

| Property that stays | Held by |
| --- | --- |
| Nothing is imported before each backup passed its test restore; a failed copy or a failed test restore stops the run | `migrate.test.ts` (copy), the model property `backupBeforeImport` in `tests/verification/store-migration` (test restore) |
| A run killed during the import, between two shards, between two records of an item, after `migration-done` or after the switch record resumes, and imports each item once | `migrate.test.ts`, `auto-failure-table-killed.test.ts` |
| A verification gap or an unread shard stops the switch | `migrate.test.ts` |
| One gate for each machine: a live holder and an unknown holder are refused, a stopped run keeps the gate | `quiesce.test.ts`, `gate-lock-release.test.ts`, `stopped-gate.test.ts`, `gate-release-owner.test.ts` |
| A gate another vault's run holds is neither taken nor released | `migrate.test.ts` |
| An unreadable run state is neither "no run" nor "finished" | `run-state-read.test.ts`, `gatherer-read-failures.test.ts` |
| A rollback killed during the write-back resumes without a second copy; a finished one is refused | `rollback.test.ts`, `rollback-late-legacy.test.ts`, `rollback-quarantine.test.ts` |
| A removal moves the tree into an archive, imports again, writes the record and then the marker, and puts the tree back when lines are held back | `removal.test.ts`, the model properties on removal |
| Copies of secrets and of device state are readable by their owner only, or refused | `owner-only-copies.test.ts` |
| A machine keeps one migration backup for each store. A second vault is imported and bound for itself; its rollback is refused, because the backup is of the other vault | `second-vault.test.ts` |
| A move of the store into the vault that stops at any step is finished by the next run; the old root is never merged; late lines are carried once; a linked store folder is refused | `tests/core/store/store-relocation.test.ts`, `tests/core/store/vault-store-links.test.ts`, `move-into-vault.test.ts` |
| Stores of the releases 2.0.1, 2.2.0, 2.6.1 and 2.6.4 upgrade; a legacy vault of 1.98.0 converts, on one and on two machines | `tests/contract/released-store-*.test.ts`, `tests/e2e/update-*.test.ts` |
| The state move applies one manifest and refuses an edited one | `tests/core/state/migrate.test.ts`, `tests/cli/state-migrate.test.ts` |
| Reports, shard digests and tree digests | `tests/contract/store-migration-reports.test.ts` |

**Repaired before this change.** Part 1 starts from these tests and changes none of them.

| Property | Correction | Held by |
| --- | --- | --- |
| A rollback stopped anywhere in the restore ends with the whole snapshot, no half page enters the store, and later edits stay | first | `rollback-interrupted.test.ts` |
| A removal, or a put back, across volumes never deletes the only copy | first | `removal-interrupted.test.ts` |
| A resume whose backup manifest is torn or missing takes the backup again before it goes on | second | `cut-writes.test.ts` |
| A copied skill and the token map are whole or absent; a cut token map is set aside | second | `cut-writes.test.ts` |
| A restore never writes or deletes through a link or outside its root; restored secrets and their folders are readable by their owner only | second | `restore-paths.test.ts` |
| A store of an unknown format is refused by an open, an append, an initialisation and a migration before any write, and the session hooks survive it | second | `tests/core/store/newer-format.test.ts` |
| Two vaults on one store have their own watermark and throttle | second | `two-vault-throttle.test.ts` |
| One removal marker for each vault; a torn marker, `rollback.json` or `removal.json` is told from an absent one; a cut log row does not swallow the next; a damaged snapshot falls back to the kept copy | second | `torn-records.test.ts` |
| A freeze survives the migration and the rollback, whether or not its marker can be read; a freeze that was lifted does not return | part 1, a change of its own before the ports | `freeze-carried.test.ts` |
| A page edited after its copy was made is not deleted; a brain folder that becomes a link during a rollback, another store configured during a repair or while a migration waits stop the step | held before, without a test until part 1 | `late-changes.test.ts` |
| A token revoked or rotated on the switched machine does not become valid by a rollback, also when the machine kept a map of its own | part 1, as above | `device-config.test.ts` |

**Without a test.** Section 1 of the tasks writes these on the merged corrections, before other files of the unit change. G7 and G8 describe the state after the ports and are written with each port.

| No. | Property | Test to write |
| --- | --- | --- |
| G1 | A run keeps the order of its steps: gate, run on record, snapshot, backups, import, verification, settings, `migration-done`, `device-switched`, switch marker, vault binding, view writer, gate release | `step-order.test.ts`: the sequence of `MIGRATION_STEP` and the state on disk at each step |
| G2 | A run that release 2.6.4 began resumes, rolls back and removes. Its files carry no version | A synthetic fixture of `state.json`, journal, backup manifest, `rollback.json`, `removal.json` and marker for each stopped phase; it stays unchanged through both parts |
| G3 | Resume, rollback, removal, late import, `update`, the move into the vault and the lane repair refuse a store of an unknown format before they write to the store or the vault | One case for each entry. The automatic worker may record that it waits. The dry run reads no store and stays as it is |
| G4 | A state move manifest of another `schema_version` or `source_type` is refused | Two cases; nothing in either root changes |
| G5 | An unknown `phase` is never read as finished. The automatic path takes it as unreadable, a manual run starts anew with its own backup | One case for each entry that reads the phase. The behaviour is harmless today and is only pinned |
| G6 | `state.json` is replaced whole, and a stop between the snapshot and its record leads to a new, verified backup | A write that fails before the rename; a kill at a new step `snapshot-taken` |
| G7 | Each entry that takes an operation refuses a missing one before any effect | One table for each port, one row for each entry and member, `finishInterruptedSwitch` and each member of the host record included |
| G8 | No lower default decides: with a decoy home, configuration, gate, switch marker and binding in the environment, every entry works in the folders it was given | `context.test.ts`; the decoy stays byte-identical |
| G9 | A migration in one vault and a late import, rollback or removal in another alternate in one process without an effect on each other | `tests/contract/store-migration-two-vaults.test.ts`, first at the present paths |

A property that turns out not to hold is stated here with its result and repaired before the slices that touch its file.

**Rows and journals appended in place.** `journal.jsonl`, `rollback-journal.jsonl` and the exported log shards are appended; `unparseable.jsonl` and the exported pages are written whole again on each resume. The contract page lists them.

**Mixed code during a run.** Today a process has loaded the whole run before it starts. With lazy groups, an update of the installed files during a long run could load a file of another release after the first write. Therefore each command and each worker awaits all groups and all operations of its run before it calls the entry point, and `update` awaits them before it changes any installation. Inside the unit there is no dynamic import. The door test pins this, and a route test runs each write command with the source tree made unreadable once its operations are loaded.

## Decision 3. Names that need no port

The rule: a name goes to a file that already holds names of the same subject and that every point which loads the name loads today. Its owner imports it from there and keeps it in its own inventory, so no handle loses a member. The homes are storage, audit or kernel files; none is a new file.

| Names | Home | Part |
| --- | --- | --- |
| `requireOwnerProtection`, `OwnerProtection`; the second of a time stamp by `isoSecondAt`, with a test that both forms agree on the values `auto-worker.ts` passes | `core/paths`, by its door | 1 |
| `brainSettingKey` | `core/text`, by its door | 1 |
| `sameVaultPath`, `readRemovalMarker`, `removalMarkerPath` | exported by `src/core/store/removal-marker.ts`, which holds them; `removal-marker-path.test.ts` holds both forms equal | 1 |
| `gitStoreRootDir`, `COMMITS_GRAMMAR`, `PREF_AUDIT_GRAMMAR`, `SCHEMA_MUTATION_AUDIT_DIR` | taken from `src/core/audit/attestation/store-facts.ts`, which holds them | 1 |
| `SCHEMA_DECIDED_RECORDS_FIELD`, `SCHEMA_IMPORT_BASELINE_ACTION` | move to `store-facts.ts`, beside the folder of the same audit. The claims group that holds them would bring seven more files (P) | 1 |
| `CLAIMS_GRAMMAR`, `DECISIONS_GRAMMAR`, `RECEIPT_GRAMMAR` | move to `src/core/brain/ledger-shards.ts`, beside `jsonlLedgerGrammar`. `surface-map.ts` reads them while it loads, so they cannot be ports | 1 |
| The relative folder of the truth ledger, `SWITCHED_SKILLS_DIR`, and the predicate `secretFolderOf` with its two folders | `src/core/brain/path-constants.ts`. `truthDir` stays in claims and joins the new constant; the unit joins it too | 1 |
| `DERIVED_FIELDS`, `normalizeDerivedKeys`, `PREFERENCE_TEXT_FIELD` | `src/core/store/preference-fields.ts`; the last one moves there | 1 |
| `isStoreFamilyEntry` with its suffixes | `src/core/sqlite-file-set.ts`, which holds the SQLite suffixes it is built from. `derived-store-guard.ts` is no home: `log-catchup`, `backlog-nudge` and `hygiene-digest` load it without `sqlite-file-set.ts` (M) and would gain a file | 2 |
| `FRESHEN_CLAIM_FILE`, `FRESHEN_PENDING_FILE` | `path-constants.ts`, beside `DERIVED_STORE_DIR` | 2 |
| `MIGRATED_FIELD` | `src/core/store/constants.ts`. The name joins the storage row of that file in `docs/module-store-remainder.md` in the same commit; without it the inventory test reports an uncovered export | 2 |

The part 2 rows wait for the declaration of search, which imports the names from their new home and keeps its members. `estimateIndexBuild`, `SEARCHABLE_STORE_STREAMS` and `isWriterLockHeld` arrive from the read group `migrationReads` of the search handle, passed by the dry run and state commands.

## Decision 4. Ports (part 1)

There is no common container of operations. Each function declares a `Pick` of what it reads. M4 and M5 travel together in one parameter `at`, a `Pick` of `MigrationSite` (`place.ts`, types only): the second argument after the vault, or the member `at` of an option object, where it replaces the configuration path. About 90 functions take it, and two parameters would only have doubled the argument lists.

| Port | Members | Taken by | Passed by |
| --- | --- | --- | --- |
| M1 `StoreMigrationHost`, extended | today's six, each required; `copyOwnerOnly`, `ensureOwnerOnlyRoot`; `writeDeviceSettings`, `placeDeviceTokens`; `permissionWarningSink`; M2 and M3 | migrate, resume, worker, update | `src/cli/store-migration-host.ts` |
| M2 `SettingsImport` | the policy group `settingsImport`, `DEFAULT_BRAIN_CONFIG` included; of the claims group `schemaPack` `STORE_SCHEMA_PACK_SOURCE` and `schemaRecordAttestation` | `brain-settings.ts`, the permissions check of `outcome.ts` | inside M1 |
| M3 `PreferenceBodies` | `preferencePageBody`, `withPreferenceProse` | `exporters.ts`, `row-records.ts`, so every entry that imports or exports | inside M1; by the commands for a rollback and a removal; for the late import by the callers of `runAutoViewPass` |
| M4 `MigrationPlace` | `dirs`, `configPath`, and as functions `vault`, `device`, `recordedDevice`, `agent`, `storeLocation`, `autoMigration`, `autoLegacyRemoval`, `stateRoot`. The home folder, the platform, the lock wait budget and the device id of the environment are read from `dirs` | every entry point, each its own part | the caller: `machinePlace` of `config.ts`, which gets the resolver of the store root handed over because storage and the configuration may gain no import of each other; `machineStateRoot` |
| M5 `ProcessFacts` | `pid`, `hostName`, `processAlive`, `processStartIdentity` (the own one included), `releaseAtExit`. The environment of a started worker is the member `env` of the start of the removal | gate, claims, spill files, worker, removal start, `upgrade-state.ts` | the caller: `processFacts()` of `runtime/process-identity.ts` |
| M6 rollback and removal | `handBackDeviceTokens`, `removeDeviceTokens`; `readProceduralState`; both also M7 and M3 | `rollback.ts`; `retire-adopted.ts` | the two command forms, the removal worker |
| M7 state move | `copyOwnerOnly`, `ensureOwnerOnlyRoot`, `protectToOwner` | `applyStateMigration`, `applyStateRollback` | `src/cli/state.ts`, in the form that applies |

The callers of `runAutoViewPass` are `hooks/view-render.ts`, `src/cli/brain/verbs/migrate-store.ts`, `src/cli/brain/verbs/repair.ts` and `src/core/view/dream-view-step.ts`. The last one gets M3 through `dreamPassHost` and `dreamPassHostAtStart` of `dream-pass-steps.ts`, which five entries call: `src/cli/brain/verbs/dream.ts`, `src/cli/brain/verbs/maintenance.ts`, `src/cli/dream/run.ts`, `src/mcp/brain/dream-tools.ts` and `src/mcp/brain/admin-tools.ts`. The member is required there, so the type check names an entry that is left out.

1. **A value is not a missing field.** The empty device id of a machine without configuration keeps its meaning. Only an absent member is refused. The silent fallbacks of `safeAgent` and of the lane repair move into the caller with the same results. What a run can change is a function, asked when it is needed: a run writes the device id on first use and creates the store.
2. **Lower adapters.** These read the platform folders in a default and gain one explicit `dirs` parameter for this unit: `migration-gate.ts`, `vault-adapter/vault-binding.ts`, and of `store/` `store-only.ts`, `store-open.ts`, `held-ledger.ts`, `store-write.ts`, `store-identity.ts`, `store-paths.ts` and `migration-availability.ts`. `holdMigrationGate` also takes the holder. `store/store-relocation.ts` takes `dirs`, the vault, the store location and the recorded device, each asked under its lock as today, instead of a configuration path; an owed relocation and a device read beforehand could be stale by then. These read them too and belong to the same rule, found with the decoy of G8: `appender.ts`, `clock-floor.ts`, `lane-fold-cache.ts`, `reader.ts`, `read/stream-read.ts`, `seen-shards.ts`, `shard-quarantine.ts`, `shard-quarantine-write.ts`, `store-init.ts` and `store-inspect.ts`. An open store handle carries the folders it was opened with (`storesDirOf` in `appender.ts` shows the form), so a function that takes a handle needs no new parameter. Other callers keep the default. `state/machine-state.ts` stays as it is: its lookup settles state on disk, so the caller passes the function that resolves the root, and the unit joins below it with `machineStatePathIn`, which keeps the check that a path stays inside.
3. **The one builder.** `storeMigrationHost` becomes asynchronous. It awaits the secrets door, the policy, claims and rules groups and the modules of the roles. `ensureVaultCurrent` takes the function that builds the record instead of the record, refuses a missing function at its entry and calls it only on its foreground path. A session start runs the background path, which starts a worker and never needs the record.
4. **The background path stays synchronous.** `hooks/active-inject.ts` does not await `ensureVaultCurrent`, which yields once and then runs without a pause until the workers are started. A dynamic import in between could let the hook end first. No further await may come before `startAutoMigration`, `startSwitchFinish`, `startAutoLegacyRemoval` and `startSelfHealUpgrade`. A test calls the function without awaiting it, lets one turn of the event loop pass and requires the recorded start.
5. **Bindings.** A presence check cannot tell a permissive stand-in from the real operation. The composer test covers every composer: the builder, the command forms of rollback and removal, `src/cli/state.ts`, the callers of `runAutoViewPass` and the start in `ensure-current.ts`. It requires the identical binding of `copyOwnerOnly`, `ensureOwnerOnlyRoot`, `protectToOwner`, `placeDeviceTokens`, `removeDeviceTokens`, `schemaRecordAttestation`, `processAlive`, `processStartIdentity`, `readProceduralState` and M3. The policy handle wraps its members, so for `storedPermissionsText` and `legacyPermissionsConflict` it compares results, a conflict and an unreadable document included. For the two switches of the automatic runs it proves that "off" in the configuration arrives as off. A census allows these names to be taken from their owners only.
6. **The limit of M4.** A function of another module that routes a write or a read of the vault asks the process itself which store is switched: the brain log, the metrics, the continuity rows, the snapshot with its event and its index, and the privacy readers of a converted record. The operations of the caller (M1, M2, M6) look up their own machine as well. Every route composes `at` from the same process, so both see one machine. `context.test.ts` proves the unit's own reads and writes, with a decoy that answers "not switched" for the vault and with stand-ins for the roles. The repair of lane ids writes through that routing too, and hands over the store it read, so a configuration that names another one refuses the write.
7. **Owner-only copies.** The secrets door is eager with 220 files (M), so neither the unit nor a hook imports it for two functions. The door exports them from `owner-copy.ts`, which defines them and which `store.ts` loads already. `owner-only-copy.ts` then has no shipped importer; it is removed together with the lines of `state/surfaces.ts` and of the tests that name it.

## Decision 5. How a missing operation surfaces (part 1)

Three rules decide every catch:

1. **Entry.** An entry point checks all members its run needs in its first statement: before any `try`, before an early answer such as the skipped `update`, and before any read or write such as the cleaning of scratch files at the import lock.
2. **Inside the unit.** A catch around a call that takes a port rethrows `MissingOperationError` first. What it absorbs for another reason stays absorbed.
3. **Outside.** A caller that absorbs failures for its reader checks the members it hands over at its own entry, before its blocks of best effort. A reader that composes the place itself (`machinePlace`, `processFacts`) hands over every member and needs no check. A missing operation of another module leaves the doctor, the status and the notices by name: the search capability decides that, and its catches are kept. Any other failure still costs one block, and a hook still ends without an error. `tests/contract/search-refusals.test.ts` holds both for each of the three.

Two operations run late and are asked before the run begins: the reader of the procedural state before the first file leaves the vault (`requireProceduralReader`), and the dream owner claim before the gate, by its option `check`, which writes nothing. A refusal met after the move or after the switch would leave a removal nobody is told of, or a switched machine whose run no resume can finish.

`requireMigrationHost`, `requireDetachedLauncher`, `requireOwnerProtection` and `requirePlatformDirsEnv` raise other errors today. They raise `MissingOperationError` or a subclass of it, with the same messages. That class is a `TypeError`, and it arrives with `search-door`.

| Place | Rule | Answer a missing operation could get without it |
| --- | --- | --- |
| `auto-worker.ts`, `runAutoStoreMigration` | 1 | the outcome `failed` |
| `auto-worker.ts`, the attempt, the roles and the records | 2 | `failed` with a cooldown, or a note |
| `auto-removal.ts`, `runAutoLegacyRemoval`, its lock and `publishOwnSwitchCut` | 1, 2 | `refused`, or `null` |
| `auto-transition.ts`, `runAutoTransition` | 1 | `status: "error"` |
| `update-step.ts`, `updateStoreMigration` | 1 | `failed` in the update report, or `skipped` |
| `transition.ts`, the import lock | 1 | scratch files removed before the refusal |
| `legacy-scan.ts`, `convert.ts`, `dry-run.ts`, `rollback.ts`, the reading of one item | 1, 2 | an unparseable, kept or uncounted item |
| `backup.ts`, the snapshot and the backups | 1, 2 | `MigrationBackupError` after retries |
| `migrate.ts`, the dream owner claim; `removal.ts` and `retire-adopted.ts`, the retired entries | 1, 2 | no claim, a record left live; both files of the removal rethrow |
| `lane-id-repair.ts` | 1 | no repair |
| `cohort-here.ts`, `auto-report.ts`, `auto-probe.ts`, `auto-state.ts`, the results of `move-into-vault.ts` | 1, 2 | `null`, "unreadable" or a result line |
| `spill-map.ts` | 1, in the constructor | a scratch folder that stays |
| `auto-render.ts`, `repairs/start.ts`, `dream.ts`, the worker forms of `migrate-store.ts`, `ensure-current.ts` | 3 | an error status, a log line, an entry in `errors` |
| `doctor/run.ts`, `doctor/store-side-pass.ts`, `store-status.ts`, `operator-snapshot.ts`, `runtime-notices.ts` | 3 | a missing finding or line |

Task 4.1 repeats the list on the merged base, one evidence row for each catch. The unit has catches in 40 files, most around file reads, which no rule touches.

## Decision 6. Loads

**The base.** For each part it is the merged tree it starts from. The base below is the tree with search part 1 and without this change (M). The head is the whole of part 1, with the corrections merged (M). M4 and M5 changed no set at any of the 45 traced points and at the move that finishes: `place.ts` holds types only, and each file that composes a place was loaded there already. The comparison is of sets: for each traced point the evidence lists the files that left and that arrived. A file may arrive only if this section names it for that point, and no total rises at a hook or a route of another module. No pin is raised; a pin with slack is lowered.

**New files of part 1.** `auto-removal-notice.ts` holds the state record, `peekAutoRemovalNotice` and `startAutoLegacyRemoval` with its check. `relocation-surface.ts` holds the relocation line and its texts. `hooks/lib/device-audit-dir.ts` holds `deviceHookAuditDir`, which the four hooks import; `auto-render.ts` loses it. `ensure-current.ts` imports `auto-worker.ts` on its foreground path only. `src/cli/store.ts` imports `store-move.ts` when that verb runs.

**Files that leave.** The sets are named once:

| Set | Files |
| --- | --- |
| W, the run | of the unit: `backup`, `brain-settings`, `catalogue`, `cohort-in-flight`, `cohort-status`, `convert`, `destinations`, `device-evidence`, `device-silence`, `device-state-layout`, `dry-run`, `exporters`, `import-batch`, `incremental-reads`, `lane-entry-records`, `lane-map`, `later`, `legacy-claims`, `legacy-scan`, `local-state`, `migrate`, `migration-host`, `move-into-vault`, `outcome`, `removal`, `retire-adopted`, `rollback`, `row-records`, `sizes`, `surface-map`, `sync-leftovers`, `transition-watermark`, `transition`, `auto-removal` |
| F, what only the run needs | `permissions/legacy-conflict.ts` of policy, `owner-only-copy.ts` and `device-token-path.ts` of secrets, `commitments/decisions/receipts.ts`, `project-history/git/store.ts` and `git/reader.ts`, `runtime/device-config.ts`, `runtime/permission-warnings.ts`, `state/layout-names.ts`, `state/surfaces.ts`, `store/read/signals.ts`, `brain/offset-cursor.ts` |
| H, the host record | `src/cli/store-migration-host.ts`, `brain/vault-seed.ts`, `dream/owner/create.ts`, `dream/owner/status.ts`, `store/store-init.ts`, `install/init-store.ts`, `view/writer.ts` |

**Files that may arrive.** N: `auto-removal-notice.ts`. L: `relocation-surface.ts`. A: `hooks/lib/device-audit-dir.ts`. B: `src/core/rules/index.ts` and `src/core/rules/open.ts`. C: `src/core/claims/index.ts` and `src/core/claims/open.ts`. S: of secrets `index.ts`, `attestation-paths.ts`, `bundle.ts`, `exec.ts`, `sync-exposure.ts` and `token-store.ts`. D, part 2: `index.ts` and `open.ts` of the unit. `store/store-relocation.ts` stays where L is loaded.

| Traced point | Base (M) | Left (M) | Arrived (M) | Head (M) |
| --- | --- | --- | --- | --- |
| `active-inject` | 832 | 54 | N, L | 780 |
| `subagent-inject` | 461 | 94 | N, L | 369 |
| `subagent-inject`, sub-agent delivery | 483 | 80 | N, L | 405 |
| `pulse-reply` | 523 | 157 | - | 366 |
| `pulse-session-end` | 515 | 158 | - | 357 |
| `stop-log-guardrail` | 501 | 231 | - | 270 |
| `view-render` | 477 | 15 | B | 464 |
| `status` | 555 | 76 | L | 480 |
| `onboarding` | 559 | 93 | N, L | 468 |
| `brain doctor` | 985 | 28 | L | 958 |
| `brain status` | 1030 | 28 | L | 1003 |
| `brain dream` | 819 | 2 | B | 819 |
| `brain_status` | 1522 | 19 | N, L | 1505 |
| `brain_doctor` | 1516 | 19 | N, L | 1499 |
| `second_brain_status` | 1500 | 19 | N, L | 1483 |
| `brain_note` | 1496 | 19 | N, L | 1479 |

The other traced hooks and `brain upgrade`, `brain note` and `store status` load the same files on base and head. The trace counts the files below `src`, so A is not in these figures: it adds one file below `hooks` where a hook reads the audit folder. `brain dream` needs B for M3 and pays with two files of the view pass. The files that left are listed by point in `evidence.md`.

**Own routes**

| Route | Base (M) | Left (M) | Arrived in part 1 (M) | Head (M) | Part 2 (P) |
| --- | --- | --- | --- | --- | --- |
| `brain migrate-store`, a run and a resume that finish | 703 | 1 | B, C, S; of policy `index.ts`, `open.ts`, `protect-targets.ts` and `safeguard.ts`; `claims/schema-pack.ts`; `src/cli/owner-copies.ts`; N | 719 | D arrives; a form loads its own groups only |
| `--rollback`, `--remove-legacy` | 703 | 4 | B, S, `src/cli/owner-copies.ts`, N | 709 | D arrives; a form loads its own groups only |
| `--dry-run` | 710 | 4 | B, `src/cli/owner-copies.ts`, N | 710 | D arrives; a form loads its own groups only |
| `state migrate` without `--apply` | 299 | 54 | `shell-quote.ts` | 246 | D arrives; a form loads its own groups only |
| `state migrate` and `state rollback` with `--apply` | 299 | 13 | S; `crypto.ts`, `device-token-path.ts`, `envelope.ts`, `store.ts` and `value-cipher.ts` of secrets; `agent-identity.ts`, `reliability/audit.ts`, `shell-quote.ts`, `strings.ts`, `src/cli/owner-copies.ts` | 302 | D arrives; a form loads its own groups only |
| `store move-into-vault`, up to its refusal of a store root the person set | 518 | 104 | N, L | 416 | D arrives; a form loads its own groups only |
| `update --dry-run` | 714 | 1 | as a run, without N | 729 | as above |

**On the merged tree (M).** The tables above compare part 1 with the tree it started from. The declared doors of search, upkeep, install and serving have joined since, and the composer of the owner-only copies stands in `src/cli/helpers.ts`, which every route that takes it loads anyway, so `src/cli/owner-copies.ts` is gone and no longer arrives. The released tree is the one without this change and without the doors of upkeep and install; the doors beside it are the tree with them and without this change.

| Route | Released tree | With the doors beside it | With this change |
| --- | --- | --- | --- |
| `brain migrate-store`, a run and a resume that finish | 713 | 698 | 703 |
| `--rollback`, `--remove-legacy` | 713 | 698 | 693 |
| `--dry-run` | 720 | 705 | 694 |
| `state migrate` without `--apply` | 300 | 292 | 237 |
| `state migrate` and `state rollback` with `--apply` | 300 | 292 | 292 |
| `store move-into-vault` | 529 | 516 | 405 |
| `update` | not traced | 708 | 708 |
| `status` | not traced | 553 | 465 |
| `onboarding` | not traced | 555 | 446 |

The move that finishes loads the same 416 files as its refusal. These routes may not exceed their base except for the files named here. A move of keys and secrets pays for the door that protects them. Each gets a pin (task 9.3). Time is measured beside the files for `active-inject`, `view-render` and the owned routes: the median of 20 runs on base and head, stated and not pinned. Measured in turns on a machine that did other work (`view-render` with 40 runs, as its first 20 scattered); a migration is measured up to its refusal of a vault without a store:

| Point | Base | Head |
| --- | --- | --- |
| `active-inject` | 613 ms | 603 ms |
| `view-render` | 540 ms | 540 ms |
| `brain migrate-store --dry-run` | 162 ms | 160 ms |
| `brain migrate-store --rollback`, refused | 153 ms | 152 ms |
| `state status` | 60 ms | 62 ms |
| `store move-into-vault --dry-run` | 88 ms | 72 ms |

## Decision 7. The door (part 2)

`index.ts` exports `openStoreMigration` and types. `open.ts` has the method `groups` and one method for each group. A group imports its files by literal relative dynamic imports. No value is exported eagerly: the constants `DREAM_OWNER_STATE_DIR` and `DREAM_PASS_LOCK`, the upgrade state and the launcher check are read at load by files of later units, which keep recorded edges.

| Group | Members from | First users |
| --- | --- | --- |
| `run` | `outcome.ts` (`migrateStore`), `migrate.ts`, `sync-leftovers.ts` | `brain migrate-store` |
| `plan` | `dry-run.ts` | its `--dry-run` form |
| `rollback` | `outcome.ts` (`rollback`), `rollback.ts` | its `--rollback` form |
| `removal` | `outcome.ts` (`removeLegacy`), `removal.ts`, `sizes.ts` | its removal form |
| `gate` | `quiesce.ts` | `--force-release-gate` |
| `worker` | `auto-worker.ts`, `auto-state.ts`, `worker-log.ts` | the worker form, `ensureVaultCurrent` in the foreground |
| `removalWorker` | `auto-removal.ts` | the removal worker form |
| `update` | `update-step.ts` | `update` |
| `transition` | `auto-transition.ts` | the callers of `runAutoViewPass` in Decision 4 |
| `relocation` | `move-into-vault.ts` | `store move-into-vault` |
| `state` | `state-migrate.ts` | `state` |
| `report` | `auto-report.ts` | `brain upgrade` |

`outcome.ts` holds three operations with one closure of 404 files (M). It is split by operation, so that a rollback does not load the import; the three functions keep their names.

**The view pass in two steps.** In part 1 `auto-render.ts` keeps its static import of `runAutoTransition` and hands M3 through. In part 2 it takes `runAutoTransition` itself as a required member beside its pulse operations, and the import goes.

**Recorded edges.** An importer that does not move keeps its edge with one reason and one disposition of `docs/module-graduation.md`:

| Importers | Reason | Disposition |
| --- | --- | --- |
| Files under `tests` | A test of the inside reads the inside | development, recorded (D5) |
| `src/core/brain/runtime-notices.ts`, the background path of `src/core/maintenance/ensure-current.ts` | Synchronous reads on the start of a session; the notices must be shown and consumed in one step | 3, the door when its own module is declared |
| `src/core/delivery/store-status.ts`, `src/core/brain/doctor/migration-check.ts` and `lane-id-check.ts`, `src/core/brain/temporal/operator-snapshot.ts`, `src/core/dream/dream.ts` | Synchronous functions of undeclared units | 3 |
| `src/core/dream/owner/constants.ts`, `src/core/dream/trigger/check.ts` and `due.ts`, `src/core/topics/candidates.ts`, `src/core/repairs/start.ts`, `src/core/maintenance/self-heal-upgrade.ts`, `self-heal-upgrade-state.ts` and `detached-launcher.ts` | Constants, types and single file helpers read when a file loads | 3 |
| `hooks/lib/active-context.ts` | A synchronous read on the start of a session, in a hook, which no module will own | 5, open question 2 |

Type imports of these files move to the door, because a type loads nothing. The final list is pinned in the door test.

## Decision 8. Declaration (part 2)

Layer `domain`, tier 2, level declared. `allow` and `exceptions` are the lines the measurement prints then, and the evidence records the count of each `unmet` condition of graduation. No exception names a shim, a host file or a file of a later module. `forbidExternal` is omitted while undeclared files the unit reaches start programs; `node:child_process` is added when none of them does. No accept file is written, because Decision 6 admits no other file at an existing point. The three C2 entries end with M4 and M5.

The row of `src/core/migration-gate.ts` in `docs/module-store-remainder.md` expires when this unit is declared. The gate is read by storage writers, so it stays in storage: the row is corrected to the storage owner and predicate in part 2, before the declaration.

`docs/modules/core/store-migration.md` lists the per-vault state on disk, no module state, the files appended in place, and seven promises: the gate and the second runner; nothing imported twice; verified backups before the import; nothing leaves the vault unkept; late writes once; the rollback; independent vaults. Part 1 adds the new members to the contract pages of policy, rules and secrets.

## Decision 9. Tests and evidence

1. **Protocol evidence.** The capability `store-migration-verification` stays the home of the model, its bounds, controls, witnesses, traces and time budget. Only the adapter and `mapping.md` change: the adapter passes the ports in part 1 and imports the door in part 2. A seeded patch that no longer applies is rebased under one rule: it removes the same guard, and its test reports the same named wrong result. A trace that no longer replays stops the work.
2. **Recorded reports** with their digests pass unchanged in both parts.
3. **Direction.** `tests/contract/store-migration-direction.test.ts` lists the edges to host files, later modules and inner files. The list of the base shrinks with each slice and is empty at the end of part 1, apart from the six files of search, which end in part 2.
4. **Door, routes, censuses.** `tests/contract/store-migration-door.test.ts`, `tests/cli/migrate-store-routes.test.ts`, and `tests/helpers/opener-forms.ts` learns the opener. The writer, write site and append shard censuses keep their populations; a write reached through a port keeps its handler. Allowed counts do not grow.
5. **Disabled behaviour.** Each guard and promise has one recorded run that fails with the behaviour removed, those of G7 and G8 in part 1.

## Risks

- **A stopped run of an earlier release meets new code.** G2 is written first and stays unchanged through both parts.
- **A default decides again.** The decoy case fails when one lower call lacks its folder.
- **The base moves with search and the corrections.** Figures here predate them. Task 0.3 measures again before the first load decision.
- **A correction lacks a line of its table.** Task 0.3 finds it, and the line gets its test and repair in section 1.

## Open questions

1. Dated 2026-12-22: when `hooks/lib/active-context.ts` takes the door. Recommendation: with the change that makes the start of a session read its notices asynchronously; until then its edge stays recorded.
