# store-migration-module Specification

## Purpose

The module of Open Second Brain that moves a legacy brain into the store, imports late legacy writes, rolls a machine back and removes the legacy tree after its own backup: its declaration, door and context, and the promises its model and tests hold.

## Requirements

### Requirement: The unit is a declared domain module of tier 2

The directory `src/core/store-migration/` SHALL be the declared module `core/store-migration`, with layer `domain` and tier 2, a door `index.ts` and a `module.json`. Its `allow` SHALL be exactly the declared modules its files import. Every other imported source file SHALL be listed once in `exceptions` in the form rule M1 gives. No exception SHALL name a shim, a host file or a file planned for a module after `core/store-migration`.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the module listing prints `level declared` and no `inner`, `shim`, `host` or `later` line

#### Scenario: An unlisted import

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2

### Requirement: The door holds the opener and the types

`index.ts` SHALL export `openStoreMigration` as its only value, and types by whole `export type` statements. Its static closure SHALL be `index.ts` and `open.ts`.

#### Scenario: A value export is added

- **WHEN** a value of `auto-state.ts` is exported by the door
- **THEN** the door test fails on the inventory and on the closure

#### Scenario: A new inner import

- **WHEN** a file outside the module imports an inner file by an edge the declaration did not record
- **THEN** the gate fails with a finding of rule D1

### Requirement: Every value is a member of a group

`openStoreMigration()` SHALL return a handle with the method `groups` and one method for each of its 16 groups: `run`, `plan`, `rollback`, `removal`, `gate`, `worker`, `workerLog`, `removalWorker`, `update`, `transition`, `laneRepair`, `relocation`, `state`, `report`, `diagnostics` and `sizes`.

#### Scenario: The handle is opened

- **WHEN** a fresh process opens the door and calls no group
- **THEN** the handle holds one method for each named group, and no file of a group is loaded

### Requirement: A group loads its pinned files

Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

### Requirement: The checks of a brain read the migration through the door

The module `core/brain/doctor` SHALL import no file of this module but its door, for types. What its checks read of a migration SHALL arrive from the command or the tool that runs them, as members of the groups `diagnostics`, `report` and `sizes`, and the machine and the process SHALL arrive as one operation of the host record. A pass that lacks one of them SHALL refuse with an error that names the member, before its first check.

#### Scenario: A pass without an operation of the migration

- **WHEN** a caller runs a pass and leaves out one member of these groups
- **THEN** the error names the member, no check has run and no file has changed

#### Scenario: A command that needs only the graph

- **WHEN** `brain explorer` finds a page it cannot read
- **THEN** it stops with the name of the page and has opened neither the diagnosis nor the store migration

### Requirement: A run loads its code before it writes

A command, a hook or a worker that runs a writing operation of the module SHALL await every group and every operation of another module that the run needs before it calls the operation. The `update` command SHALL await them before it changes any installation. An operation of the module SHALL hold no dynamic import.

#### Scenario: The installed files change during a run

- **WHEN** the source tree becomes unreadable after a migration, a rollback or a removal began
- **THEN** the operation ends with the result it has with a readable tree

#### Scenario: A lazy import inside the module

- **WHEN** a dynamic import is added to a file of the module other than `open.ts`
- **THEN** the door test fails and names the file

### Requirement: The place is that of one configuration

The place a caller composes for a configuration SHALL take the device, the store, the agent, the vault and the switches from that configuration, where no variable of the environment sets them.

#### Scenario: A configuration that is not the default

- **WHEN** the place is composed for a configuration that names another device than the default one
- **THEN** the device it answers is the one of the given configuration

### Requirement: Dependencies follow the catalogue order

No file of the module SHALL import a host module or a module after `core/store-migration` in the catalogue order. No file of a module before it SHALL import a file of the module.

#### Scenario: Edges against the order

- **WHEN** the direction test runs on the final tree
- **THEN** it finds no line, and restoring any removed import makes it fail

### Requirement: A missing operation is refused by name

Every operation of another module, every process fact and every resolved place the module uses SHALL come from its caller through a parameter that names only the members the function reads. No member SHALL have a default or be optional. An entry point SHALL refuse a missing member by its name before its first read or write and before any early answer. A resolved value such as the empty device id SHALL keep its present meaning.

#### Scenario: A missing member

- **WHEN** an entry point runs without one member of its port
- **THEN** it raises `MissingOperationError` naming that member, and no file, marker, record or gate changes

#### Scenario: A catch on the way

- **WHEN** the automatic worker, the update step, the late import, the legacy scan or the lane repair runs without an operation
- **THEN** the refusal reaches the caller, and no outcome, problem line or absent result stands in its place

#### Scenario: An operation that misses one of its own

- **WHEN** the reader of the procedural state of a removal, or the dream owner claim of a migration, is present and misses an operation of its own
- **THEN** the removal refuses by that name before the first file leaves the vault, also when a folder of replaced versions exists, and the migration refuses by that name before the machine is switched

#### Scenario: The refusals the module had before

- **WHEN** the host record, the launcher, the owner protection or the platform folders are missing
- **THEN** the refusal keeps its message and is a `MissingOperationError`

#### Scenario: A skipped update

- **WHEN** the update step is told to skip and lacks an operation
- **THEN** it refuses by name and does not answer that it skipped

#### Scenario: A diagnostic meets the defect of another module

- **WHEN** the doctor, the status or the notices of a session have every member of this module and an operation of another module is missing below one block
- **THEN** the refusal of that operation leaves the diagnostic by name, as the search capability states, and a hook that calls it still ends without an error

#### Scenario: A diagnostic meets an ordinary failure

- **WHEN** one block of the doctor, the status or the notices fails for any other reason
- **THEN** that block degrades as today and the others are shown

#### Scenario: A failure that is absorbed today

- **WHEN** one of those operations is present and fails for another reason
- **THEN** the answer is the answer of the base

### Requirement: The composer passes the real operations

The one builder of the host record SHALL take the owner-only copies from the secrets door, the preference bodies from the rules door and the owner protection from the host. No other shipped file SHALL build that record. Every other composer SHALL pass the bindings the design lists. `ensureVaultCurrent` SHALL refuse a missing builder at its entry and call it on its foreground path only.

#### Scenario: A permissive copy

- **WHEN** the builder passes a copy function that is not the binding of the secrets door
- **THEN** the composer test fails and names the member

#### Scenario: A permissive process check

- **WHEN** a composer passes a process check that is not the binding of its owner
- **THEN** the composer test fails and names the member and the composer

#### Scenario: An opt-out

- **WHEN** the configuration turns the automatic migration or removal off
- **THEN** the module receives it as off, and no worker of that kind starts

#### Scenario: A session start

- **WHEN** a session start needs a migration worker
- **THEN** the worker is started without a further pause after the first yield, and the host record is not built in that process

### Requirement: No lower default decides for the module

The module SHALL pass its roots and its process identity to every lower call that has a default reading process state or configuration, the storage and gate adapters included, SHALL call no lower adapter that resolves the configuration for itself, and SHALL register no process-global listener.

#### Scenario: A decoy environment

- **WHEN** the process environment and the home directory point at a decoy directory that holds a gate naming the vault, a switch marker and a vault binding, the caller names other roots, and every entry point runs
- **THEN** the decoy stays byte-identical, every report equals the report of the same run without the decoy, and the gate, journal, snapshot and markers lie under the caller's roots

### Requirement: No route of another module loads more files

At every traced hook and every route of another module the number of loaded files SHALL not exceed the base of the part, and each file that arrives SHALL be one the design names for that point. A route of this module SHALL grow only by files the design names. Load sets SHALL be compared as sets, and no pin SHALL be raised.

#### Scenario: A session starts

- **WHEN** the entry `active-inject` or `subagent-inject` is traced
- **THEN** no file of the import, the backup, the rollback or the removal of the legacy tree is loaded

#### Scenario: The board reply hook

- **WHEN** `pulse-reply`, `pulse-session-end` or `stop-log-guardrail` is traced
- **THEN** no file of the module is loaded

#### Scenario: A reader takes the run back

- **WHEN** `runtime-notices.ts` imports the removal notice from the file of the removal worker again
- **THEN** the load test names the added files and fails

### Requirement: Unknown state is refused or taken as unreadable

Every entry that opens the store SHALL refuse a store of an unknown format before it writes to the store or the vault. A state move manifest of an unknown version or source type SHALL be refused. A run state with an unknown phase SHALL never be read as finished. The run state SHALL be replaced whole. The tests of the capability `store-migration-interruption` and those of torn state files, restored paths and unknown formats SHALL pass unchanged.

#### Scenario: A newer store

- **WHEN** a migration, a resume, a rollback, a removal, a late import, an update, a move into the vault or a lane repair meets a store of a newer format
- **THEN** it refuses or reports that, and the vault and the store are unchanged

#### Scenario: The automatic worker meets a newer store

- **WHEN** the automatic worker meets a store of a newer format
- **THEN** the vault and the store are unchanged, and at most its own record that it waits is written

#### Scenario: A manifest of another version

- **WHEN** a state move or its rollback reads a manifest whose `schema_version` or `source_type` it does not know
- **THEN** it refuses, and neither root changes

#### Scenario: An unknown phase

- **WHEN** `state.json` holds a phase this release does not know
- **THEN** no entry treats the run as finished, the automatic path takes the state as unreadable, and a manual run takes its own backup before it imports

#### Scenario: A write that fails

- **WHEN** the write of `state.json` fails before its rename
- **THEN** the earlier state is read

### Requirement: A run keeps the order of its steps

A migration SHALL take the gate, record the run, take the snapshot and the backups, import, verify, import the settings, write `migration-done` on the first machine and `device-switched`, write the switch marker, bind the vault, settle the view writer and release the gate, in this order.

#### Scenario: The steps are observed

- **WHEN** a migration of the first machine runs with an observer at each step
- **THEN** the steps arrive in this order, and at each one the state on disk is that of the steps before it

#### Scenario: Two steps are exchanged

- **WHEN** the switch is recorded before the verification
- **THEN** the order test fails and names the step

### Requirement: A run of an earlier release is finished

A migration, a rollback or a removal that release 2.6.4 began and did not finish SHALL be resumed by this code from the files that release wrote, with the result of an uninterrupted run.

#### Scenario: A stopped import

- **WHEN** a migration stopped by release 2.6.4 in the middle of the import is resumed
- **THEN** each legacy item has its records once and the device is switched

#### Scenario: A stopped rollback

- **WHEN** a rollback stopped by release 2.6.4 during the write-back is resumed
- **THEN** each record is in the restored tree once

### Requirement: A running migration holds its vault's gate

While a migration, a rollback or a removal of a vault runs on a machine, every local write to that vault SHALL be refused, every other start of a migration, rollback or removal of that vault SHALL be refused, and other vaults SHALL keep working. Automatic takeover SHALL count a holder whose liveness is indeterminate as running. A forced release SHALL refuse while the holder of the gate provably runs, and SHALL release a gate whose holder is indeterminate.

#### Scenario: A forced release during a run

- **WHEN** the gate is forced open while its holder provably runs
- **THEN** the release is refused, the gate stays and a local write to the vault is refused

#### Scenario: A forced release after a crash

- **WHEN** the gate is forced open after its holder stopped
- **THEN** the gate is released and the next local write lands

#### Scenario: An indeterminate holder

- **WHEN** the liveness of the gate's holder cannot be decided
- **THEN** automatic takeover refuses, and a forced release releases the gate

#### Scenario: A second runner

- **WHEN** a rollback or a removal of the vault starts while its migration runs
- **THEN** it is refused and nothing changes, and after the migration stopped it runs

### Requirement: Backups are verified before the import

No legacy item SHALL be imported before the snapshot and every backup were taken and each backup passed its test restore. A backup that fails its test restore SHALL stop the run before any record lands, with the legacy tree untouched.

#### Scenario: A backup that does not restore intact

- **WHEN** the test restore of one backup differs from its manifest
- **THEN** the run stops, no record lands and the legacy tree is untouched

#### Scenario: Backups that restore intact

- **WHEN** every backup passes its test restore
- **THEN** the import starts

#### Scenario: A stop after the snapshot

- **WHEN** a run stops after the snapshot was taken and before that is on record, and resumes
- **THEN** a verified snapshot and verified backups exist before the first item is imported

### Requirement: Nothing is imported twice

Across any interruption and resume, and with a second local runner, each legacy item SHALL become its store records exactly once, and two items with equal content at two paths SHALL stay two items. A later machine SHALL write nothing before its store holds the whole cut that the first machine's `migration-done` records.

#### Scenario: A crash between a record and its journal row

- **WHEN** a run stops after an item's record lands and before its journal row, and the run resumes
- **THEN** the store holds one record for that item

#### Scenario: A crash before the record

- **WHEN** a run stops before an item's record lands, and the run resumes
- **THEN** the store holds one record for that item

#### Scenario: A later machine before the cut arrived

- **WHEN** a later machine runs while one shard of the first machine's cut has not arrived
- **THEN** it writes nothing and names the missing file

### Requirement: The legacy tree leaves only after a verified copy

The legacy tree SHALL leave the vault only after the snapshot and the backups are verified, every legacy item is verified in the store and this device's switch is recorded. A verification gap SHALL block the switch record. The tree SHALL be moved into an archive, never deleted, apart from what a rebuild recreates.

#### Scenario: A verification gap

- **WHEN** one item fails verification
- **THEN** no switch is recorded, the legacy tree stays untouched, the removal refuses and the report names the item

#### Scenario: Everything verified

- **WHEN** every item is verified and the cohort allows removal
- **THEN** the legacy tree moves into the archive and the snapshot stays

### Requirement: Nothing leaves the vault unkept

In every reachable state each legacy item that a rebuild cannot recreate SHALL be in the vault tree or in the archive. The removal marker and the `legacy-tree-removed` record SHALL be written only after every root reached the archive and the final import converged with nothing held back. A removal whose final import held lines back or did not converge SHALL put every root back into the vault and refuse. After the tree left, a rollback SHALL be refused.

#### Scenario: A crash during the archive move

- **WHEN** a removal stops in the middle of the archive move and resumes
- **THEN** every root is in the archive once, every line has a store record and the marker is written last

#### Scenario: A late line held back

- **WHEN** a late line for a partition this machine lacks arrives between the removal's first import and the move
- **THEN** every root goes back into the vault and the removal refuses

#### Scenario: A rollback after the tree left

- **WHEN** a rollback runs after the legacy tree left the vault
- **THEN** it is refused and nothing changes

### Requirement: The legacy tree waits for the whole cohort

The removal SHALL refuse while any cohort device has neither switched nor been retired by hand or by silence, or while a switched device's switch record or cut has not arrived. `--force` SHALL pass a pending device and SHALL NOT pass a store shard that cannot be read.

#### Scenario: A switch record still on its way

- **WHEN** device B's migration mark has arrived and its switch record has not
- **THEN** the removal refuses and names device B

#### Scenario: The switch record arrived

- **WHEN** device B's migration mark and switch record have both arrived
- **THEN** the removal proceeds

#### Scenario: A silent device writes again

- **WHEN** a device retired by silence writes a record dated within the threshold
- **THEN** it is pending again and the removal refuses

#### Scenario: Force and an unreadable shard

- **WHEN** the removal runs with `--force` and a store shard of a cohort device cannot be read
- **THEN** the removal refuses

### Requirement: A step looks again right before it writes

A removal SHALL delete an original only while it equals its archived copy. A rollback SHALL look for a linked brain folder again after its late import. The repair of lane ids SHALL write only into the store it read, and a dream pass whose repair failed SHALL name the reason in its summary. A migration whose store changed while it waited for its gate SHALL stop before its first write.

#### Scenario: A page is edited after its copy was made

- **WHEN** a page changes between its copy into the archive and the deletion of its original
- **THEN** the removal stops, and the edited page is in the vault

#### Scenario: The brain folder becomes a link during a rollback

- **WHEN** the brain folder is replaced by a link to another folder while the rollback imports late writes
- **THEN** the rollback refuses, and the other folder is unchanged

#### Scenario: Another store is configured during a repair

- **WHEN** the configured store changes between the read and the write of the lane id repair
- **THEN** no record is written into either store

#### Scenario: Another store is configured while a migration waits

- **WHEN** the configured store changes while a migration waits for its gate
- **THEN** the migration stops, no record lands in either store and the gate is open

### Requirement: The foreground maintenance works for the given configuration

The foreground path of `ensureVaultCurrent` SHALL run the upgrade and the migration for the machine the given configuration names, whatever machine the process names.

#### Scenario: The process names a machine that has switched

- **WHEN** the foreground path is given the configuration of another, unswitched machine
- **THEN** that machine is upgraded and migrated, and no file of the machine the process names changes

### Requirement: The temporary files of a run are closed

The watermark of the late import SHALL be replaced whole. The folder of the temporary database a run keeps its maps in SHALL be open to its owner only, also when the folder exists already.

#### Scenario: A folder left open

- **WHEN** a run needs the temporary database and its folder is open to others
- **THEN** the folder is closed before the database is created

### Requirement: The records of a run are their owner's alone

The journal of a migration, the watermark of the late import and the state of its reads name private items, and the kept unreadable items hold their raw text. All SHALL be readable by their owner only from their first byte, where the file system has modes. A run, an import or the look at the legacy tree at a session start SHALL close the files an earlier release left open.

#### Scenario: Files of an earlier release

- **WHEN** a migration is resumed, late writes are imported, or a session start finds nothing to import, and those files are readable by others
- **THEN** only their owner can read them afterwards

### Requirement: Late legacy writes are imported exactly once

A switched machine SHALL import each legacy line written after its switch exactly once, whether the file grew, was edited in the middle or was delivered twice. A file whose bytes read before no longer match their checksum SHALL be read whole. An edit in place that changes neither size nor times within one tick of the volume's clock is outside this promise and stated as an assumption.

#### Scenario: A file grew

- **WHEN** a legacy log grows by one line and the import runs twice
- **THEN** the new line is imported once

#### Scenario: A line edited in the middle

- **WHEN** a legacy log is edited in the middle at equal size and its times change
- **THEN** the file is read whole and every line is imported once

### Requirement: A rollback restores once and in order

A rollback SHALL restore the whole legacy tree from the snapshot and the backups, also when the restore is interrupted and resumed, and leave the snapshot unchanged. It SHALL then write back each store record with a legacy form that the restored tree lacks, once and in record order, including after an interruption and resume.

#### Scenario: An interrupted restore

- **WHEN** a rollback stops during the restore and resumes
- **THEN** the tree holds every item of the snapshot and the backups, and the snapshot is unchanged

#### Scenario: A record that arrived after the snapshot

- **WHEN** a record of another device arrived after the snapshot and the rollback is interrupted during write-back and resumed
- **THEN** the restored tree holds that record once

#### Scenario: A record already in the snapshot

- **WHEN** the snapshot already holds a record
- **THEN** the rollback does not write it back

### Requirement: A freeze survives the migration and the rollback

A freeze SHALL stand on both sides of a migration and of its rollback until an operator lifts it. Before the switch is recorded the marker of the vault SHALL be placed where the switched machine reads it. A rollback SHALL give the vault the marker of the machine, and SHALL keep one another machine set in the vault since the switch. A freeze that was lifted SHALL NOT return with the restored tree.

#### Scenario: A frozen brain is migrated

- **WHEN** a frozen brain is migrated
- **THEN** the migration finishes, its view writer and dream owner included
- **AND** the machine refuses content writes with the same marker until `o2b brain unfreeze`

#### Scenario: A freeze set after the switch is rolled back

- **WHEN** a machine is frozen after its switch and the migration is rolled back
- **THEN** the vault holds that marker and refuses content writes until `o2b brain unfreeze`

#### Scenario: A freeze lifted between two stopped attempts

- **WHEN** an attempt that carried the freeze is stopped, the freeze is lifted, and the next attempt is stopped while it carries
- **THEN** the attempt after it leaves the machine without a freeze

#### Scenario: A freeze lifted after the switch

- **WHEN** a brain was frozen at the switch, the freeze was lifted since, and the migration is rolled back
- **THEN** the brain is not frozen, although the snapshot holds the marker

### Requirement: A freeze marker nobody can read stops no run

A marker that cannot be examined or read SHALL count as a freeze on both sides, and SHALL neither fail nor hold a migration or a rollback.

#### Scenario: A marker nobody can read

- **WHEN** the marker is a link loop, a pipe or a file without read permission
- **THEN** the migration and the rollback finish, the brain is frozen, and `o2b brain unfreeze` lifts it

### Requirement: Vaults do not affect each other

Operations of the module on one vault SHALL change nothing in another vault, its gate, its journal or its device-local migration state, and every handle the operations open SHALL be closed when they return. A machine holds one migration backup for each store, so a rollback of a vault whose backup it does not hold SHALL be refused.

#### Scenario: Two vaults in one process

- **WHEN** migrations, late-line imports and rollbacks alternate between two temporary vaults in one process with a decoy environment
- **THEN** each vault's tree, gate, journal, records and archive reflect only its own operations, and the decoy is unchanged

### Requirement: Stored data and upgrades stay compatible

The change SHALL leave the golden store scenario, the upgrades from every released version and from a legacy vault, the command, tool and plugin surfaces and the recorded migration reports with their shard and tree digests unchanged.

#### Scenario: Released stores

- **WHEN** the contract suite upgrades each released store
- **THEN** every upgrade passes with its original bytes, rules, signals and topics

#### Scenario: A legacy vault

- **WHEN** the end-to-end tests upgrade a legacy vault of one and of two machines
- **THEN** each passes with the counts of the base

#### Scenario: A changed byte

- **WHEN** one byte of a golden shard differs
- **THEN** the golden store check fails

### Requirement: The protocol evidence stays that of its home capability

The model, fault, trace and budget requirements of the protocol SHALL be those of the capability `store-migration-verification`, neither restated nor weakened here. Every invariant, bound, control, witness and kept trace SHALL stay byte-identical, and the generator counters of each of the twelve properties SHALL stay as that capability requires. Only the replay adapter and its mapping SHALL change, and a seeded patch whose guard this change edits SHALL be rebased to remove the same guard.

#### Scenario: The evidence is compared with the base

- **WHEN** the verification folder and its tests are compared with the merged base
- **THEN** only adapter and mapping files and the patches the evidence file lists as rebased differ, and every invariant sentence, bound, control, witness and trace equals the base

#### Scenario: A rebased patch

- **WHEN** a seeded patch no longer applies and is rebased
- **THEN** it removes the guard its property names, the same test reports the same named wrong result on the patched code and passes on the clean code, and the evidence file lists the patch with both

#### Scenario: A rebased patch aims elsewhere

- **WHEN** a rebased patch removes another guard than the one its property names
- **THEN** its property's test does not report the named wrong result, and the fault case fails

#### Scenario: A bound is lowered to pass

- **WHEN** the bound of one check is lowered in this change
- **THEN** the comparison names the changed file, and acceptance fails

#### Scenario: The adapter reaches the code through the door

- **WHEN** the kept traces are replayed on the result
- **THEN** the adapter imports only the door, passes every port, and every step compares as on the base

#### Scenario: The leg overruns

- **WHEN** the warm time of the store migration checks and trace rederivation exceeds half of the timeout of the leg that runs it
- **THEN** acceptance fails, and no bound is lowered to fit

### Requirement: No file moves and no shim appears

This change SHALL move no source file and SHALL create no relocation shim. Files the change adds SHALL be new files under the module root or under the unit that owns their subject.

#### Scenario: The diff holds no rename and no copy

- **WHEN** the renames and copies of the change under `src` and `hooks` are listed against the merged base, with rename and copy detection on, and the forwarding files of the tree are counted on the base and on the result
- **THEN** no rename and no copy is listed, and the second count is not above the first

#### Scenario: A file is moved with a forwarding file

- **WHEN** a file of the module is moved to another directory and a forwarding file is left at its old path
- **THEN** the check prints a copy line for the new path, the count of forwarding files grows by one, and acceptance fails

### Requirement: The inventory rows of the storage files are resolved

The row of the store remainder inventory that names `core/store-migration` SHALL name the storage owner of `src/core/migration-gate.ts` no later than the declaration, and that file SHALL stay in storage. A name that moves into `src/core/store/constants.ts` SHALL join the storage row of that file in the same change.

#### Scenario: The row would expire

- **WHEN** the declaration is added while a row still names `core/store-migration` with a predicate the declaration makes true
- **THEN** the inventory test of the store door fails and names the row

### Requirement: The contract page states the promises

`docs/modules/core/store-migration.md` SHALL have at most 80 lines, with the state on disk, the files appended in place, the exceptions and seven promises, each held by one test through the door. The unit SHALL carry no C2, C3 or L1 entry.

#### Scenario: A promise without a test

- **WHEN** the promise test of one number is removed
- **THEN** the count of promises and tests differs, and acceptance fails

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed, on its own assertion and not on a missing import. The change SHALL record one such run for each.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence holds the failing run of the rewritten test
