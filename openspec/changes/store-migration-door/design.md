# Design

## Context

Figures marked M were measured with `bun run boundaries:measure -- --module core/store-migration`, a static closure of value imports, and the resolve tracer of `tests/helpers/route-load-trace.ts`, on the tree with the declared policy, secrets, decision model, claims, rules, notes, link graph and portability modules, before any part of `search-door`. Figures marked P are projected by replaying a measured trace without the edges a slice removes. A projection decides the shape, never the acceptance.

| Fact (M) | Figure |
| --- | --- |
| Files and lines of the unit | 56, 21394 |
| Names that shipped code outside takes | 120 |
| Shipped importing edges, edges from tests | 59, 236 |
| Shipped importers | 24 files: 7 under `src/cli`, 16 under `src/core`, 1 under `hooks` |
| Edges to inner files of declared modules | 15: policy 6, claims 3, rules 4, secrets 2 |
| Host files imported | 7 |
| Files of later modules imported | 3 |
| Forwarding file imported | 1, `src/core/brain/time.ts` |
| Exceptions the measurement prints, search files among them | 90, 6 |
| Carried C2, D1 and R4 entries | 3, 24, 1 |

The unit is class `eligible` for every shipped importer, and search imports nothing from it.

**Done by earlier changes.** The unit takes store creation, the upgrade run, the view writer role, the dream owner claim and owner protection from `StoreMigrationHost`, starts a detached process through `requireDetachedLauncher`, and holds the upgrade state and the dream owner constants itself. The one builder of the host record is `src/cli/store-migration-host.ts`. This change completes that form and does not replace it.

**Where the files of a hook come from (M).** `src/core/brain/runtime-notices.ts` loads 49 files of the unit, because `auto-removal.ts` holds the notice reader beside the removal worker, and `move-into-vault.ts` holds the relocation line beside the move. `src/core/view/auto-render.ts` loads 21, and three hooks import it only for `deviceHookAuditDir`, which needs none of them.

## Decision 1. Two parts, split for a dependency

| Part | Work | Acceptance |
| --- | --- | --- |
| 1 | Safety tests and two repairs, lowered names, ports, light reader files | Every property of Decision 2 has a test; the measurement prints no `inner`, `shim`, `host` or `later` line; loads as Decision 6 states |
| 2 | The door, its consumers, the names of search, the declaration, contract page and records | The gate accepts the declaration; route pins and promises pass; the change is ready for archive |

The reason is the declaration of search. A declared unit may keep no edge to an inner file of a declared module, and six files here import search files. This unit can therefore be declared only after search is, while its tests, repairs and ports need only the merged part 1 of `search-door`. One pull request would hold two data loss repairs back until the end of search. A third pull request has no dependency or safety reason: the tests and repairs are the first commits of part 1 and are accepted on their own there. Neither part leaves a requirement of `openspec/specs/` false.

## Decision 2. The properties of the store come first

No slice after section 1 of the tasks starts before this table is green. "Stays" means: the same result, the same bytes, the same order of writes.

| Property that stays | Held today by |
| --- | --- |
| The order of a run: host check, store, checks, gate, vault identity, run on record, snapshot, backups, test restore, `backed_up`, device-local move, import, verification, settings, `migration-done`, `device-switched`, watermark, phase, gate release | `tests/verification/store-migration` (replay), `fleet-cuts-and-identity.test.ts`, `auto-worker.test.ts` |
| Nothing is imported before each backup passed its test restore; a failed one stops the run | `migrate.test.ts`, the model property on backups |
| A run killed during the import, between two shards, between two records of an item, after `migration-done` or after the switch record resumes, and imports each item once | `migrate.test.ts` with `fixtures/kill-child.ts`, `auto-failure-table-killed.test.ts` |
| A verification gap or an unread shard stops the switch | `migrate.test.ts` |
| One gate for each machine; another vault, a live holder and an unknown holder are refused; a stopped run keeps the gate | `quiesce.test.ts`, `gate-lock-release.test.ts`, `stopped-gate.test.ts`, `gate-release-owner.test.ts` |
| An unreadable run state is neither "no run" nor "finished" | `run-state-read.test.ts`, `gatherer-read-failures.test.ts` |
| A rollback killed during the write-back resumes without a second copy; a finished one is refused; none runs after the tree left | `rollback.test.ts`, `rollback-late-legacy.test.ts`, `rollback-quarantine.test.ts` |
| A removal moves the tree into an archive, imports again, writes the record and then the marker, and puts the tree back when lines are held back | `removal.test.ts`, the model properties on removal |
| Copies of secrets and of device state are readable by their owner only, or refused | `owner-only-copies.test.ts` |
| A missing host record is refused before the store opens, for a migration and the automatic worker | `migration-host-required.test.ts` |
| Two vaults keep their own bindings and backups | `second-vault.test.ts` |
| Stores of the releases 2.0.1, 2.2.0, 2.6.1 and 2.6.4 upgrade; a legacy vault of 1.98.0 converts, on one and on two machines | `tests/contract/released-store-*.test.ts`, `tests/e2e/update-*.test.ts` |
| A store of an unknown format is not opened | `tests/core/store/store-open.test.ts`, `tests/contract/store-door/` |
| The state move applies one manifest and refuses an edited one | `tests/core/state/migrate.test.ts`, `tests/cli/state-migrate.test.ts` |
| Reports, shard digests and tree digests | `tests/contract/store-migration-reports.test.ts` |

File names without a folder lie in `tests/core/store-migration/`.

**Properties without a test.** Each gets one in section 1, against the present code.

| No. | Property | Test to write |
| --- | --- | --- |
| G1 | A rollback stopped inside the restore of the tree ends with the whole snapshot. **It does not hold**, see below | A kill between two files and one inside a file; the resumed rollback restores each page byte for byte and the store gains no record from a half page |
| G2 | A removal whose archive lies on another volume never loses a file when it stops. **It does not hold**, see below | A move over two volumes stopped after the copy, during the copy and during the deletion of the source; each resumed run leaves every file in the vault or in the archive |
| G3 | A run that an earlier release began resumes, rolls back and removes. `state.json`, the import journal, the backup manifest, `rollback.json`, `removal.json` and the removal marker carry no version | A synthetic fixture of these files in the form of release 2.6.4 for each stopped phase, read by the present code |
| G4 | Each entry point refuses a store of a newer format before its first write | One case for each entry: migrate, resume, roll back, remove, late import, worker, update, move into the vault, dry run, lane repair |
| G5 | A state move manifest of another `schema_version` or `source_type` is refused | Two cases; nothing in either root changes |
| G6 | An unknown `phase` in `state.json` is never read as finished and starts no removal | One case for each entry that reads the phase |
| G7 | A torn or missing backup manifest stops a resume before the switch and refuses a rollback, tree untouched | Both files cut in the middle and absent, on both entries |
| G8 | A torn `rollback.json` counts as a rollback that began; a torn removal marker opens no archive and no second removal | The reading side of both files |
| G9 | `state.json` is replaced whole | A write that fails before the rename leaves the earlier state readable |
| G10 | A stop between the snapshot and the record that it was taken leads to a new, verified backup | A kill at the new step boundary `snapshot-taken` of the step hook the runs already have |
| G11 | The entries that take an operation and have no refusal case today refuse a missing one before any effect: roll back, remove, update, move into the vault, lane repair, late import, state move | One table, written with the ports of section 4, one row for each entry and member |
| G12 | No lower default decides: with a decoy home, configuration, gate, switch marker and binding in the environment, every entry works in the folders it was given | `context.test.ts`; the decoy stays byte-identical |
| G13 | A migration in one vault and a late import, rollback or removal in another alternate in one process without an effect on each other | `tests/contract/store-migration-two-vaults.test.ts`, first at the present paths |

G11 and G12 describe the state after the ports and are written as the failing tests of section 4. All others run on the present code. A property that turns out not to hold is stated here with its result and repaired before the slices that touch its file.

**The two defects.** Both were reproduced on synthetic vaults by setting up the tree a stop leaves; G1 and G2 repeat them with a real stop.

1. *Restore of a rollback.* `restoreBrain` empties `Brain/` and copies the snapshot file by file into place. `rollback.json` is written after it. A second run therefore first imports late legacy writes from the half restored tree. A page that was copied in part differs from what the store knows, enters the store as an edit, and is written back over the restored page. With a preference page cut 12 bytes before its end the rollback reported success and the vault held the cut text. A page that is missing entirely does no harm. **Repair:** the restore of the snapshot and of the backups writes each file under a temporary name beside its place and renames it. A stopped restore then leaves only whole files, the late import finds nothing to import, and late writes that arrived in between are still imported. No file format changes.
2. *Archive on another volume.* When a rename fails with `EXDEV`, `moveTree` copies, compares and deletes the source. A run stopped during that deletion leaves a whole archive and a part of the source. The next run copies again, sees two different trees and deletes the archive. In the experiment three pages were afterwards in neither place, and the third run recorded the removal as done. Their content is still in the store and in the snapshot. **Repair:** the copy goes to a temporary name in the archive and is renamed when it is verified. A root that already has its verified name in the archive is never compared or deleted again as a whole: each file left in the source is copied over when it differs, verified, and then deleted. A root moved by a plain rename keeps today's path.

The properties of the model already demand both results, but its replay does not drive a stop inside the restore, as `verification/store-migration/mapping.md` states. The model, its bounds and its traces do not change.

**Writes that are not atomic today.** The backup manifest, `rollback.json`, the removal marker, the transition watermark and the exported pages are written in place. G7 and G8 show how a torn file is read. If one of them is read wrongly, that write takes `atomicWriteFileSync`; otherwise it stays, and the contract page says so.

**Mixed code during a run.** Today a process has loaded the whole run before it starts. With lazy groups, an update of the installed files during a long run could load a file of another release after the first write. Therefore each command and each worker awaits all groups and all operations of its run before it calls the entry point, and `update` awaits them before it changes any installation. Inside the unit there is no dynamic import. The door test pins this, and a route test runs each write command with the source tree made unreadable once its operations are loaded.

## Decision 3. Names that need no port (part 1)

1. **Kernel doors.** `requireOwnerProtection` and `OwnerProtection` from `core/paths`; `brainSettingKey` from `core/text`; the second of a time stamp from `isoSecondAt` of `core/paths`, with a test that both forms agree on the values `auto-worker.ts` passes.
2. **The removal marker.** `src/core/store/removal-marker.ts` holds its own forms of `sameVaultPath`, `readRemovalMarker` and `removalMarkerPath`. They are exported, and the files of the unit take them there. `tests/core/store-migration/removal-marker-path.test.ts` already holds both forms equal.
3. **Audit and storage facts.** `gitStoreRootDir`, `COMMITS_GRAMMAR`, `PREF_AUDIT_GRAMMAR` and `SCHEMA_MUTATION_AUDIT_DIR` from `src/core/audit/attestation/store-facts.ts`; `DERIVED_FIELDS` and `normalizeDerivedKeys` from `src/core/store/preference-fields.ts`.
4. **Layout facts to lower.** `surface-map.ts` reads its grammars while the file loads, so they cannot be ports. `CLAIMS_GRAMMAR`, `DECISIONS_GRAMMAR` and `RECEIPT_GRAMMAR` move beside `jsonlLedgerGrammar` into `src/core/brain/ledger-shards.ts`, which all three owners import. `truthDir` and the folder name `SWITCHED_SKILLS_DIR` move into `src/core/brain/path-constants.ts`. Each owner imports the name from there and keeps it in its own inventory, as the owners of `store-facts.ts` do, so no handle loses a member.
5. **`PREFERENCE_TEXT_FIELD`** is the store field `text`. It moves to `src/core/store/preference-fields.ts`, the file of the other field names.

## Decision 4. Ports (part 1)

There is no common container. Each function declares a `Pick` of what it reads. `requirePolicyOperations` and `requireOperationFacts` of the paths door check members and raise `MissingOperationError`, before the first read or write of the entry point.

| Port | Members | Taken by | Passed by |
| --- | --- | --- | --- |
| M1 `StoreMigrationHost`, extended | today's six; `copyOwnerOnly`, `ensureOwnerOnlyRoot`; `writeDeviceSettings`, `placeDeviceTokens`; `warningSink`; M2 and M3 | migrate, resume, worker, update | `src/cli/store-migration-host.ts` |
| M2 `SettingsImport` | the policy group `settingsImport`; `DEFAULT_BRAIN_CONFIG` of `binding`; of claims `STORE_SCHEMA_PACK_SOURCE`, `schemaRecordAttestation`, `SCHEMA_DECIDED_RECORDS_FIELD`, `SCHEMA_IMPORT_BASELINE_ACTION` | `brain-settings.ts`, the permissions check of `outcome.ts` | inside M1 |
| M3 `PreferenceBodies` | `preferencePageBody`, `withPreferenceProse` | `exporters.ts`, `row-records.ts`, so every entry that imports or exports | inside M1; by the commands for a rollback and a removal; by `hooks/view-render.ts`, the dream pass and the repair command through `runAutoViewPass` |
| M4 `MigrationPlace` | device id, agent, store location, `dirs`, home folders, configuration path, lock wait budget, the settings for the automatic migration and removal | every entry point, each its own part | the caller, from the resolvers it uses today |
| M5 `ProcessFacts` | `pid`, own start identity, `processAlive`, `processStartIdentity`, `releaseAtExit`, the environment of a started worker | gate, claims, spill files, worker, removal start | the caller |
| M6 rollback and removal | `removeDeviceTokens`; `readProceduralState` | `rollback.ts`; `retire-adopted.ts` | the two command forms, the removal worker |

1. **A value is not a missing field.** The empty device id of a machine without configuration keeps its meaning. Only an absent member is refused. The silent fallbacks of `safeAgent` and of the lane repair move into the caller with the same results.
2. **Lower adapters.** `migration-gate.ts`, `store/store-only.ts`, `store/store-open.ts`, `store/held-ledger.ts`, `store/store-write.ts`, `store/store-identity.ts` and `vault-adapter/vault-binding.ts` read the platform folders in a default. Each gains one explicit `dirs` parameter for this unit; `holdMigrationGate` also takes the holder. `store/store-relocation.ts` takes the owed relocation, the device and `dirs` instead of a configuration path. Other callers keep the default, whose call of `processDirsEnv()` stays the only one of its file.
3. **The one builder.** `storeMigrationHost` becomes asynchronous. It awaits the secrets door, the policy, claims and rules groups and the modules of the roles. `ensureVaultCurrent` takes the function that builds the record instead of the record and calls it only on its foreground path; it refuses a missing function at its entry. A session start runs the background path, which starts a worker and never needs the record.
4. **The background path stays synchronous.** `hooks/active-inject.ts` does not await `ensureVaultCurrent`, which yields once and then runs without a pause until the workers are started. A dynamic import in between could let the hook end first. No further await may come before `startAutoMigration`, `startSwitchFinish`, `startAutoLegacyRemoval` and `startSelfHealUpgrade`. A test calls the function without awaiting it, lets one turn of the event loop pass and requires the recorded start.
5. **Bindings.** A presence check cannot tell a permissive copy from the real one, and an unprotected copy of a secret would pass it. A composer test asserts that `copyOwnerOnly` and `ensureOwnerOnlyRoot` are the bindings of the secrets door, that `protectToOwner` is `restrictToOwner`, and that M3 holds the bindings of the rules group. The policy handle wraps its members, so for M2 the test compares results. A census allows these names to be taken from those doors only.
6. **Owner-only copies.** The secrets door is eager with 220 files (M), so neither the unit nor a hook imports it for two functions. The door exports them, the builder takes them, and only commands and workers that take a backup load it.

## Decision 5. How a missing operation surfaces (part 1)

First rule: check at the entry, before any `try`. Second rule: where a check lies inside a `try`, the first statement of the catch rethrows `MissingOperationError`. What is absorbed today for another reason stays absorbed.

| Place | Answer a missing operation would give today | How it surfaces |
| --- | --- | --- |
| `auto-worker.ts`, `runAutoStoreMigration` | The outcome `failed`, recorded with a cooldown | All members checked beside `requireMigrationHost`, before the `try` |
| `auto-worker.ts`, attempts of the upgrade, roles and records | A note in the outcome | The catches rethrow |
| `auto-removal.ts`, the worker and its state | The outcome `failed` for a day | Checked at the entry |
| `auto-transition.ts`, `runAutoTransition` | `status: "error"`, unseen in the view pass | Checked before the `try`; `runAutoViewPass` checks the member beside its pulse operations |
| `update-step.ts`, `updateStoreMigration` | `failed` in the update report | Checked before the `try` |
| `legacy-scan.ts`, `visit` | A problem line for each item, so the item counts as unparseable | M3 is checked before the scan; the catch rethrows |
| `lane-id-repair.ts` and the call in `src/core/dream/dream.ts` | No repair; the next pass tries again | Checked before the first read; the catch in the dream pass rethrows |
| `cohort-here.ts`, `auto-report.ts`, the relocation line | `null`, no line | Checked at the entry |
| `gate-state.ts`, `auto-probe.ts`, `auto-state.ts` | "Not running", "unknown" or no record | M5 is checked at the entry; the catches surround file reads only |
| `spill-map.ts` | A scratch folder that is not cleaned | M5 is checked in the constructor |
| `ensureVaultCurrent` | An entry in `errors` | The builder is checked at the entry; each catch rethrows |
| `runtime-notices.ts` and the hooks | No line | Checked before the blocks of best effort. Hooks stay fail-open: their outer catch ends them as for any failure, and a composer test requires every member |

Task 4.1 lists every catch around a port call again, one evidence row each. The unit has catches in 37 files, most around file reads.

## Decision 6. Loads

**The base.** For each part it is the merged tree it starts from. Search part 1 changes many of the files below, so task 0.3 measures again, and the design is corrected with the result. The comparison is of sets: for each traced point the evidence lists the files that left and that arrived. A file may arrive only if this section names it for that point, and no total rises at a hook or a route of another module. No pin is raised; a pin with slack is lowered.

**New files of part 1.** `auto-removal-notice.ts` holds the state record, `peekAutoRemovalNotice` and `startAutoLegacyRemoval` with its check. `relocation-surface.ts` holds the relocation line and its texts. `hooks/lib/device-audit-dir.ts` holds `deviceHookAuditDir`, which the four hooks import; `auto-render.ts` loses it. `ensure-current.ts` imports `auto-worker.ts` on its foreground path only. `src/cli/store.ts` imports `store-move.ts` when that verb runs.

**Files that leave.** The sets are named once:

| Set | Files |
| --- | --- |
| W, the run | of the unit: `backup`, `brain-settings`, `catalogue`, `cohort-in-flight`, `cohort-status`, `convert`, `destinations`, `device-evidence`, `device-silence`, `device-state-layout`, `dry-run`, `exporters`, `import-batch`, `incremental-reads`, `lane-entry-records`, `lane-map`, `later`, `legacy-claims`, `legacy-scan`, `local-state`, `migrate`, `migration-host`, `move-into-vault`, `outcome`, `removal`, `retire-adopted`, `rollback`, `row-records`, `sizes`, `surface-map`, `sync-leftovers`, `transition-watermark`, `transition`, `auto-removal` |
| F, what only the run needs | `permissions/legacy-conflict.ts` of policy, `owner-only-copy.ts` and `device-token-path.ts` of secrets, `commitments/decisions/receipts.ts`, `project-history/git/store.ts` and `git/reader.ts`, `runtime/device-config.ts`, `runtime/permission-warnings.ts`, `state/layout-names.ts`, `state/surfaces.ts`, `store/removal-marker.ts`, `store/read/signals.ts`, `brain/offset-cursor.ts` |
| H, the host record | `src/cli/store-migration-host.ts`, `brain/vault-seed.ts`, `dream/owner/create.ts`, `dream/owner/status.ts`, `store/store-init.ts`, `upkeep/init-store.ts`, `view/writer.ts` |

**Files that may arrive.** N: `auto-removal-notice.ts`. L: `relocation-surface.ts`. A: `hooks/lib/device-audit-dir.ts`. B: `src/core/rules/index.ts` and `src/core/rules/open.ts`. D, part 2: `index.ts` and `open.ts` of the unit. `store/store-relocation.ts` stays where L is loaded.

| Traced point | Base (M) | Left by part 1 (P) | Arrives | Head at most (P) |
| --- | --- | --- | --- | --- |
| `active-inject` | 930 | 57: W, F, H, `auto-worker`, `auto-claimed-writes` | N, L | 875 |
| `subagent-inject` | 666 | 68: W, F and the snapshot files | N, L | 600 |
| `subagent-inject`, sub-agent delivery | 669 | 63, as above | N, L | 608 |
| `pulse-reply` | 533 | 168: the view pass with 21 files of the unit | A | 366 |
| `pulse-session-end` | 525 | 168, as above | A | 358 |
| `stop-log-guardrail` | 511 | 266, as above | A | 246 |
| `view-render` | 487 | 29: inner files of claims, rules, policy, secrets, project history and commitments | A, B; `preference-body.ts`, `preference-store.ts`, `store/preference-fields.ts` and `audit/attestation/store-facts.ts` stay | 465; 467 with D |
| `status` | 712 | 70: W, F and the snapshot files | N, L | 644 |
| `onboarding` | 752 | 69, as above | N, L | 685 |
| `brain doctor`, `brain status` | 1067, 1117 | 33: the part of W the doctor does not read | N, L | 1036, 1086 |
| `store status` | 540 | 124: W, F and the snapshot files | N, L | 418 |
| `brain_status`, `brain_doctor`, `second_brain_status`, `brain_note` | 1615, 1612, 1597, 1599 | 20 each | N, L | 1597, 1594, 1579, 1581 |

The other ten hook rows load no file of the unit (M) and do not change. `brain dream` (853), `brain upgrade` (714), `brain note` (419), `state status` (256) and the notes tools stay at or below their base. The files the dream pass needs for M3 are the two of B; the three files of the view pass that it loses pay for them, and if the measurement leaves no room, the pass takes the two functions from its own rules handle.

**Own routes.** `brain migrate-store` loads 908 files in each of its five forms and `update --dry-run` 912 (M). Part 1 takes 14 inner files away (P). The builder adds at most the doors and openers of claims, rules and the secrets door with six files it brings: `index.ts`, `attestation-paths.ts`, `bundle.ts`, `exec.ts`, `sync-exposure.ts` and `token-store.ts`, and the members' own files, which the run loads today. In part 2 each form loads the groups of its form only, so `--force-release-gate`, `--dry-run` and `--rollback` fall. These routes may not exceed their base except for the file names listed here; `state migrate` may pay D and the search door with its opener. Each owned route gets a pin. `store move-into-vault` was not traced and is measured in task 0.3. The traced plain, rollback and removal forms ended before they changed the fixture, so their loads during a run are measured in the same task.

Time is measured beside the files for `active-inject`, `view-render` and the owned routes: the median of 20 runs on base and head, stated and not pinned.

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
| `transition` | `auto-transition.ts` | `hooks/view-render.ts`, the repair command, the migrate command, the dream command |
| `relocation` | `move-into-vault.ts` | `store move-into-vault` |
| `state` | `state-migrate.ts` | `state` |
| `report` | `auto-report.ts` | `brain upgrade` |

`outcome.ts` holds three operations with one closure of 404 files (M). It is split by operation, so that a rollback does not load the import; the three functions keep their names. `src/core/view/auto-render.ts` takes `runAutoTransition` as a required member beside its pulse operations.

**Recorded edges.** An importer that reads synchronously on the start path of a hook, or belongs to a unit that is not declared, keeps its edge with one reason:

| Importers | Reason |
| --- | --- |
| Files under `tests` | A test of the inside reads the inside (B1) |
| `hooks/lib/active-context.ts`, `src/core/brain/runtime-notices.ts`, the background path of `src/core/maintenance/ensure-current.ts` | Synchronous reads on the start of a session; the notices must be shown and consumed in one step |
| `src/core/delivery/store-status.ts`, `src/core/brain/doctor/migration-check.ts` and `lane-id-check.ts`, `src/core/brain/temporal/operator-snapshot.ts`, `src/core/dream/dream.ts` | Synchronous functions of undeclared units; the door follows with their declaration |
| `src/core/dream/owner/constants.ts`, `src/core/dream/trigger/check.ts` and `due.ts`, `src/core/topics/candidates.ts`, `src/core/repairs/start.ts`, `src/core/maintenance/self-heal-upgrade.ts`, `self-heal-upgrade-state.ts` and `detached-launcher.ts` | Constants, types and single file helpers read when a file loads |

Type imports of these files move to the door, because a type loads nothing. The final list is pinned in the door test.

**Names of search.** These edits wait until search is declared:

- `isStoreFamilyEntry` with its suffixes moves from `store-family.ts` to `src/core/derived-store-guard.ts`, a storage file about the same folder; `FRESHEN_CLAIM_FILE` and `FRESHEN_PENDING_FILE` to `src/core/brain/path-constants.ts` beside `DERIVED_STORE_DIR`; `MIGRATED_FIELD` to `src/core/store/constants.ts`. They are read at load or on a hook, and every hook that loads a file of the unit already loads the three homes (M). Search imports them from there and keeps its members.
- `estimateIndexBuild`, `SEARCHABLE_STORE_STREAMS` and `isWriterLockHeld` arrive from the read group `migrationReads` of the search handle, passed by the dry run and state commands.

## Decision 8. Declaration (part 2)

Layer `domain`, tier 2, level declared. `allow` and `exceptions` are the lines the measurement prints then. No exception names a shim, a host file or a file of a later module. `forbidExternal` is omitted while undeclared code still reaches the targets. No accept file is written, because Decision 6 admits no other file at an existing point. The three C2 entries end with M4 and M5.

The row of `src/core/migration-gate.ts` in `docs/module-store-remainder.md` expires when this unit is declared. The gate is read by storage writers, so it stays in storage: the row is corrected to the storage owner and predicate in part 2, before the declaration.

`docs/modules/core/store-migration.md` lists the per-vault state on disk, no module state, the files written in place, and seven promises: the gate and the second runner; nothing imported twice; verified backups before the import; nothing leaves the vault unkept; late writes once; the rollback; independent vaults.

## Decision 9. Tests and evidence

1. **Protocol evidence.** The capability `store-migration-verification` stays the home of the model, its bounds, controls, witnesses, traces and time budget. Only the adapter and `mapping.md` change: the adapter passes the ports in part 1 and imports the door in part 2. A seeded patch that no longer applies is rebased under one rule: it removes the same guard, and its test reports the same named wrong result. A trace that no longer replays stops the work.
2. **Recorded reports** with their digests pass unchanged in both parts.
3. **Refusals.** One table for each port, one case for each member and entry; vault, store and state folders fail on any access.
4. **Direction.** `tests/contract/store-migration-direction.test.ts` lists the edges to host files, later modules and inner files. The list of the base shrinks with each slice and is empty at the end of part 1, apart from the six files of search, which end in part 2.
5. **Door, routes, censuses.** `tests/contract/store-migration-door.test.ts`, `tests/cli/migrate-store-routes.test.ts`, and `tests/helpers/opener-forms.ts` learns the opener. The writer, write site and append shard censuses keep their populations; a write reached through a port keeps its handler. Allowed counts do not grow.
6. **Disabled behaviour.** Each guard and promise has one recorded run that fails with the behaviour removed.

## Risks

- **A repair changes what a stopped rollback does.** Its results are G1 and G2 only, both on a real stop, and the replay and the recorded reports hold every other path equal.
- **A stopped run of an earlier release meets new code.** G3 is written first and stays unchanged through both parts.
- **A default decides again.** The decoy case fails when one lower call lacks its folder.
- **The base moves with search.** Figures here predate it. Task 0.3 measures again before the first load decision.

## Open questions

1. Whether the two repairs should reach users before this change does. Recommendation: yes, as a correction of their own on the main line, with G1 and G2. Part 1 then starts from it, and its section 1 loses tasks 1.2 and 1.3. The number of pull requests of this change does not change.
2. Whether the dream pass has room for the rules door (task 5.4). Decision 6 names the fallback.
3. Whether the five files written in place should become atomic. Recommendation: only those that G7 or G8 show to be read wrongly.
