# policy-module Specification

## Purpose

Open Second Brain exposes policy and permission decisions through a portable tier 1 module. The same decisions apply across the command line and MCP, with authority and state supplied by the caller.

## Requirements

### Requirement: One declared policy module

The policy row SHALL have one domain declaration of tier 1 in `src/core/brain/policy/`. It SHALL contain the policy blocks, signal facts, stance table, permissions, safety, vault scope, write binding, trust and the former flat-root implementations of the row, each at the path `combined-relocation` gave it. Imports between them SHALL be direct. The two nested index files and the former configuration barrel SHALL remain private.

#### Scenario: The row lies under one root

- **WHEN** the module listing of the boundaries measurement runs on the result
- **THEN** it prints no `planned` line and no `shim` line, and no second module is declared under the root

#### Scenario: A new consumer reaches inside policy

- **WHEN** a new source file or test imports the permissions resolver directly after declaration
- **THEN** the boundary check fails with D1 and the update cannot give the new edge an allowance

### Requirement: Dependencies agree with the graph

The declaration SHALL allow exactly the other declared modules it imports through their doors, including type and dynamic imports. Each undeclared dependency SHALL have one exact source path. Neither an upward cycle nor an import of the host configuration is permitted.

#### Scenario: The settings fold remains outside the engine

- **WHEN** policy imports the undeclared settings fold and has no direct store engine import
- **THEN** the declaration lists the fold file as an exception in the form its catalogue owner gives and omits the engine from its allowed modules
- **AND** deleting the exception or listing the unused engine fails M2

#### Scenario: An existing declaration names a claimed file

- **WHEN** sessions depends on the safeguard file by exception
- **THEN** its two callers use the policy door, its declaration allows policy and its old exception is removed in the same change

### Requirement: Exceptions take their fixed forms

The `until` of each exception SHALL be the form rule M1 of the module conventions gives for its target, with the owner the module catalogue plans for the file. The declaring change SHALL carry no entry that names a shim and none of the form `the import is removed`.

#### Scenario: A condition names the wrong owner

- **WHEN** the `until` of a storage exception names an owner other than the one the catalogue plans for that file
- **THEN** the boundary check fails with M1 and names the entry and the expected form

### Requirement: The level follows the conventions

The level of the module SHALL be the one rule G2 of the module conventions computes. This change SHALL reach declared and SHALL define no level of its own.

#### Scenario: The level on the result

- **WHEN** the boundaries report and the module listing run on the result
- **THEN** it gives policy the level declared and names each unmet condition of G2 with its count, and conditions 1 and 4 are not among them unless the base printed a `planned` line that is reported with its reason

### Requirement: The door preserves demand points

The door SHALL expose only the named values and whole-statement types of the design. It SHALL provide synchronous safeguard operations, the protection target names and a synchronous `openPolicy` returning a handle with the independently loaded operation groups pinned in its door test and `close()`. A group SHALL expose only the listed members. Loading the door SHALL perform no policy read or write. Opening a handle or loading a group SHALL resolve no store, writing agent or device.

#### Scenario: Session discovery needs only the operation name

- **WHEN** discovery imports `OPERATION` through the door
- **THEN** the import loads no settings writer, permission ledger, freeze writer, protection implementation or vault walker

#### Scenario: A permission table is requested

- **WHEN** a caller opens the permissions group for a dry run
- **THEN** the caller can load and resolve the document without opening the ledger group or publishing a record

#### Scenario: An unknown protection target on a machine without a vault

- **WHEN** `brain protect` or `brain unprotect` receives an unknown target and no vault is configured
- **THEN** the command reports the unknown target with the supported targets, as before, without resolving a vault or opening a handle

### Requirement: Handlers load the door on demand

Each registered handler SHALL take the door by a literal dynamic import inside its asynchronous handler function, and its type imports SHALL stay static.

#### Scenario: A verb loads the door

- **WHEN** the load points of the tree are compared with those of the base after a handler moves to the door
- **THEN** the verb's own load set gains no file and the door appears as a load point with its stated route count

### Requirement: Registered entry points use the door

The seven CLI handler files and one MCP handler of the design SHALL import policy only through its door. The command and tool registrations, argument and response schemas, consent checks, local reach checks, attribution, refusal codes and exits SHALL remain unchanged. Neither composition surface SHALL acquire a second implementation of a policy decision.

#### Scenario: An operator sets a value and an agent tries to remove it

- **WHEN** the CLI sets a shared setting on a switched store and `brain_settings` tries to unset it
- **THEN** the CLI record carries human authority and the tool returns `human_value_in_force` without appending another record

#### Scenario: A board setting has an alternate spelling

- **WHEN** a caller below local reach requests a board write with whitespace or a `brain.` prefix
- **THEN** MCP refuses before mutation and before resolving the writing agent, just as for the canonical name

#### Scenario: A protection preview becomes stale

- **WHEN** the destination changes between preview and an approved apply
- **THEN** the command preserves the intervening edit and reports the existing refusal

### Requirement: The contract has executable evidence

Each promise of the contract SHALL have a test using only the policy door for access to policy. The suite SHALL also verify the exact export inventory and exercise the registered CLI and MCP routes in process.

#### Scenario: An internal helper is exposed

- **WHEN** an additional named helper is exported or a raw module namespace escapes through a handle
- **THEN** the inventory test fails even if the boundary check accepts the named export

#### Scenario: A promise test reaches past the door

- **WHEN** the imports of the promise tests are listed
- **THEN** none of them names a policy file other than the door, and the freshness of each direct settings, binding and marker reader is tested in that reader's existing test file

### Requirement: The contract page has its fixed shape

The contract at `docs/modules/core/brain/policy.md` SHALL hold, in at most 80 lines, a title naming the module, a `## State` section and a `## Promises` section with the seven numbered promises of the design, the last being "Vaults do not affect each other". It SHALL hold an `## Exceptions` section only for exceptions to Review rules and SHALL NOT list entries the baseline carries.

#### Scenario: A carried entry on the page

- **WHEN** a line under `## Exceptions` names a Static rule
- **THEN** the page test fails and names the page and the line

### Requirement: The permissions source distinguishes absence from failure

The effective document SHALL use the winning human-authored shared text first. Only an unswitched vault without such text may fall back to its legacy file. A malformed document, unreadable settings shard or unavailable required shared partition SHALL fail closed.

#### Scenario: An agent record competes with the legacy file

- **WHEN** the only winning shared text has agent authority and an unswitched vault has a valid file
- **THEN** the file supplies the document
- **AND** with no file the result is an absent document

#### Scenario: A switched machine loses access

- **WHEN** a switched machine cannot read its required shared partition and an old file is still present
- **THEN** the read raises the permission document error with the safe public detail and never consults the old file

### Requirement: Permission warnings keep their text and frequency

The permissions parser, loaders and legacy conflict predicates SHALL report a document warning only to the warning sink their caller supplies, and policy SHALL keep no warning memory and write to no process stream. The shared writer SHALL keep today's text and write each path, field and message once per process for one store scope, and two store scopes SHALL NOT suppress each other.

#### Scenario: One store read through several paths

- **WHEN** a document with an unknown field is read by the loader, by the conflict predicate of a store migration and by the doctor's permissions check in one process
- **THEN** the warning appears once

#### Scenario: Two stores with the same defect

- **WHEN** two stores in one process hold shared documents with the same unknown field
- **THEN** the warning appears once for each store

### Requirement: A permission decision is deterministic

Matching entries SHALL precede the agent override, the assigned role and the default in that order. Targeted entries SHALL beat blanket entries. At equal scope, deny SHALL beat ask, ask SHALL beat allow, and the first equally tight entry SHALL win. The verdict, source and reason SHALL be invariant under equivalent target spellings and credential routes.

#### Scenario: Equivalent targets disagree with a blanket rule

- **WHEN** a blanket deny and a targeted allow match a write whose path differs from the target only by separators or dot segments
- **THEN** the targeted allow wins with its entry id
- **AND** a targetless query uses the blanket deny

#### Scenario: Two matching entries deny

- **WHEN** two deny entries and one ask entry match at the same scope
- **THEN** the first deny supplies the source and reason for every credential route

### Requirement: The decision ledger preserves the audit result

Append SHALL report success or return a failed result with an audit reason. A query SHALL retain deterministic row order, match the requested filters including both time bounds and apply the limit last. Reads SHALL preserve strict failure for unreadable storage.

#### Scenario: An invalid timestamp reaches append

- **WHEN** the timestamp has no valid year and month prefix
- **THEN** append returns `logged: false` with an audit reason and writes no row

#### Scenario: A limit would hide the first matching row

- **WHEN** an earlier row has another actor and matching rows occur at both time bounds
- **THEN** the actor query includes both boundary rows and a limit of one returns the earlier matching row

### Requirement: Settings keep their source and authority

Policy SHALL validate changes against settings in force, preserve device overrides, legacy file edits and shared store routing, and refuse a changed destination. It SHALL preserve operator-only controls, authority per list entry and no-op detection.

#### Scenario: Repeated writes and a stronger authority

- **WHEN** a human repeats an identical unseeded scalar setting and an agent then tries to change it
- **THEN** the repeat reports no change and the agent receives the existing refusal with no additional record

#### Scenario: An agent replaces a whole list

- **WHEN** the replacement would remove an entry decided by higher authority
- **THEN** the entire change is refused before append

#### Scenario: An agent changes an operator-only setting

- **WHEN** an agent attempts to set or unset an integrity gate in either storage mode
- **THEN** the result is `operator_only_setting` with unchanged settings bytes

### Requirement: Freeze and path decisions keep their boundaries

A second freeze SHALL preserve the first marker. Lifting an absent freeze SHALL do nothing. Unparseable marker contents SHALL keep content writes blocked. Scope and binding SHALL remain distinct decisions, with each applicable refusal retained.

#### Scenario: A freeze is repeated and lifted twice

- **WHEN** a second agent freezes the same vault with another reason and the freeze is then lifted twice
- **THEN** the first reason and agent survive until removal and only the two state transitions produce events

#### Scenario: A marker cannot be parsed

- **WHEN** a marker contains malformed data
- **THEN** the content check refuses and an authorised unfreeze can remove the marker

#### Scenario: A visible path is outside the declared write prefixes

- **WHEN** inspection admits a path to vault scope but its prefix is outside the active binding
- **THEN** inspection reports the separate binding refusal and scope alone grants no write

### Requirement: A freeze resolves its device only for a new marker

A freeze SHALL require a device provider from its caller and SHALL fail before effects without one. It SHALL call the provider only when it writes a new marker, after the identity check and the check for an existing marker, and SHALL record the value it returns, the empty string included. Lifting a freeze SHALL require no device.

#### Scenario: The device id cannot be read

- **WHEN** an operator freezes a vault on a machine whose device id cannot be resolved
- **THEN** the marker records an empty device id and the freeze takes effect as before

#### Scenario: A freeze or unfreeze that writes no marker

- **WHEN** a vault that is already frozen is frozen again, a freeze is refused by the vault identity check, or an open vault is unfrozen, on a machine whose configuration holds no device id
- **THEN** the provider is not called and the machine configuration bytes are unchanged

### Requirement: Safeguard checkpoints preserve cancellation priority

A checkpoint SHALL report an intentional abort ahead of expiry. It SHALL enforce a positive timeout only past the deadline. Zero SHALL disable the deadline while retaining cancellation.

#### Scenario: Deadline and abort coincide

- **WHEN** the clock reaches the deadline without cancellation
- **THEN** the checkpoint succeeds
- **AND** after the deadline a cancelled operation reports the abort error while an uncancelled one reports the timeout error

### Requirement: Independent contexts cannot share policy state

A portable policy operation SHALL receive its vault, store and identity inputs explicitly. Vault-dependent caches SHALL belong to handles or to a run memo the caller owns and passes. A direct entry point kept for unmigrated callers SHALL hold no state between calls. Closing a handle SHALL release owned state, preserve borrowed stores and be idempotent. All other uses after close SHALL fail.

#### Scenario: Independent vaults alternate in one process

- **WHEN** two handles use separate temporary vaults and stores and the first changes a setting, its binding and its freeze
- **THEN** the first observes those changes and the second retains its own values and permissions
- **AND** closing the first twice leaves the second usable and operations saved from the first fail

#### Scenario: An operation group is loading during close

- **WHEN** a handle closes before its requested operation group is ready
- **THEN** no usable operation or deferred write survives the close

#### Scenario: An unmigrated caller reads around a change

- **WHEN** code outside the door calls a direct settings, binding or marker reader before and after a real change
- **THEN** the second call reports the change and no module-level value of policy retains either answer

### Requirement: Runs read no more than on the base

The reads of `_brain.yaml`, the settings shards and the freeze marker in each run that the design lists SHALL be no more than on the base, unless the rule of the design settles the growth.

#### Scenario: A write batch reuses one memo

- **WHEN** one write batch of ten note operations runs on a vault that declares a write binding, unswitched and store-only
- **THEN** it reads `_brain.yaml` and the settings shards no more often than on the base, and every operation still receives the binding check with its refusal text

#### Scenario: A run reads more than on the base

- **WHEN** a listed run reads the settings, the binding or the marker more often than on the base
- **THEN** its entry point passes a memo or opens a handle, or the measured growth is stated in the acceptance evidence of the change

### Requirement: No file moves and no shim appears

This change SHALL move no source file and SHALL create no relocation shim. Every file of the row SHALL stay at the path `combined-relocation` gave it, and files the change adds SHALL be new files under the module root or under the unit that owns their subject.

#### Scenario: The diff holds no rename and no copy

- **WHEN** the renames and copies of the change under `src` and `hooks` are listed against the merged base, with rename and copy detection on, and the forwarding files of the tree are counted on the base and on the result
- **THEN** no rename and no copy is listed, and the two counts are equal

#### Scenario: A file is moved with a forwarding file

- **WHEN** a file of the module is moved to another directory and a forwarding file is left at its old path
- **THEN** the check prints a copy line for the new path, the count of forwarding files grows by one, and acceptance fails

#### Scenario: A file is moved without a forwarding file

- **WHEN** a file of the module is moved to another directory and nothing is left at its old path
- **THEN** the check prints a rename line, and acceptance fails

### Requirement: Lists are derived on the merged base

The files, importers, exceptions, handlers, tests and inventory rows this change works on SHALL be derived on the merged base by the commands the design gives, at the first task, and derived again on the result. A difference between a derived list and a fixed fact of the design SHALL be recorded with its cause and settled before any edit. No list of files or importers written in advance SHALL decide the work.

#### Scenario: The base differs from the fixed facts

- **WHEN** the module listing of the merged base prints a door name, a dependency or a `planned` line the design does not expect
- **THEN** the difference is recorded with its cause, and the work continues only by the rule the design gives for it

#### Scenario: A list is copied instead of derived

- **WHEN** the acceptance evidence holds no saved output of a listing command for `core/brain/policy`
- **THEN** acceptance fails, because the recorded edges, exceptions and level cannot be compared with the base

### Requirement: Inventory rows that name the module are resolved

Every row of the store remainder inventory whose owner or removal predicate names `core/brain/policy` SHALL be resolved no later than the declaration, by exactly one of the three results the design names. The declaration SHALL leave no row whose predicate a declared `core/brain/policy` makes true.

#### Scenario: Each row has one result

- **WHEN** the rows that name `core/brain/policy` are listed on the base and on the result
- **THEN** each base row either stays in storage with a corrected owner and predicate, or is gone because its whole file already lies in the module, or is narrowed because the symbols of `core/brain/policy` were extracted and the storage part stayed in place

#### Scenario: A row would expire unresolved

- **WHEN** the declaration is added while one inventory row still names `core/brain/policy` with a predicate that the declaration makes true
- **THEN** the inventory test of the store engine fails and names the row

#### Scenario: A storage responsibility is taken by mistake

- **WHEN** a fold that storage itself consumes is extracted into `core/brain/policy`
- **THEN** the store engine imports a later module, and the direction assertion fails and names the edge

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and every guard this change adds SHALL fail when the behaviour it names is removed. The change SHALL record, for each, one run in a disposable copy in which that behaviour is disabled, with the command, the assertion that failed and the restored result.

#### Scenario: A promise test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance, and the evidence file records the failing run of the rewritten test

#### Scenario: A guard without a recorded run

- **WHEN** the evidence file lacks the row of one promise, of the inventory test, of the load test, of the read-count test or of the warning writer test
- **THEN** acceptance fails and names the missing row

### Requirement: Claims capabilities behind the handle

The binding group of the policy handle SHALL carry `governCallerNamedWritePath`, and its settings group `loadBrainConfig`, `loadGuardrailsConfigSafe`, `writeSharedSettingEntries` and `DEFAULT_BRAIN_CONFIG`, as stated contract additions that a caller passes to `core/claims`. Each SHALL load with its group at the demand point, so importing the door loads only its pinned closure.

#### Scenario: A caller passes the write check

- **WHEN** a label or attribute command writes a caller-named note path
- **THEN** it takes `governCallerNamedWritePath` from the binding group of a policy handle and passes it to claims, and a path the binding refuses is refused with the same error as before

#### Scenario: The door stays light

- **WHEN** the static closure of the policy door is measured
- **THEN** it holds only its pinned policy files and declared kernel doors, and the five new settings and binding members load only with their groups

### Requirement: Pure policy facts live in the kernel

The stance primitives, the schema vocabulary, the defaults of the health block and the brain log event kinds SHALL live in `core/paths`, and the untrusted-source fence and intake facts, the schema token grammar, the setting key, the collision command, the similarity primitives and the untrusted-text neutralizer in `core/text`. A policy file keeping a lowered fact SHALL import it from its door and re-export it; a moved file is imported through its door.

#### Scenario: Claims takes a pure fact

- **WHEN** a file of `core/claims` or `core/decision-model` needs one of these facts
- **THEN** it imports the kernel door, and the boundary gate reports no inner edge into the policy module

### Requirement: The policy handle serves the rule lifecycle by stated members

The door of `core/brain/policy` SHALL add for `core/rules` only three whole-statement types, one handle method and nine group members, and no value export. Each member SHALL take its vault and configuration path from its arguments. The pure facts the rule lifecycle reads SHALL come from the kernel doors, so the static closure of the policy door SHALL NOT grow.

#### Scenario: The door inventory is checked

- **WHEN** the values, whole-statement types, handle methods and group members of the policy door are compared with the pinned inventory
- **THEN** the added types are `RulePolicyPort`, `PermissionDecision` and `LessonsPromotionScopesResolution`, the added method is `rulePolicy`, the settings group adds `loadBrainConfigDetailedAt`, `loadIntegrityConfigSafe`, `loadIntegrityConfigForWrite`, `getBrainSettingAt`, `carryOverBrainSetting`, `resolveLessonsPromotionScopes` and `resolveWriteApprovalLane`, the permissions group adds `loadPermissionsDocumentForAt`, the ledger group adds `appendDecisionLedgerAt`, and the door exports no new value

#### Scenario: The port is opened

- **WHEN** a caller calls `rulePolicy` on an open handle
- **THEN** the settings, permissions and ledger groups load at that demand point and the result holds exactly the members `RulePolicyPort` names

#### Scenario: The door is loaded

- **WHEN** the static closure of the policy door is measured
- **THEN** it equals the closure the policy load test pins, unchanged by this change

### Requirement: The policy handle has read groups for search

The policy handle SHALL have two further groups. `settingReads` SHALL hold `loadIntegrityConfigSafe`, `readBrainSettingsFromStore` and `readSettingsInStore`, the operation of `load.ts` that takes its vault and configuration path as arguments, and SHALL load `load.ts` and `settings-source.ts` only. `checkpoint` SHALL hold `throwIfAborted` and load no file beyond the door. The group `scope` SHALL also hold `admitToIndex`. Every member the handle had before SHALL stay in its group.

#### Scenario: A pack stamp reads settings

- **WHEN** a caller loads the group `settingReads` in a fresh process
- **THEN** no file of the settings writer, the permission ledger, the freeze or the protection is loaded

#### Scenario: The walk scope

- **WHEN** the group `scope` resolves
- **THEN** it holds `admitToIndex`, which calls the function `src/core/brain/policy/vault-scope/index-admission.ts` declares behind the closed-handle check of every member, and no hook or route loads a file it did not load on the base

### Requirement: The policy handle has a read group for the daily pass

The policy handle SHALL have the further group `dreamSettings`, which holds `loadBrainConfig` and `resolveGuardrails`. `resolveGuardrails` is new on the handle. The door SHALL export its type `PolicyDreamSettingsGroup`. Every member the handle had before SHALL stay in its group. The method SHALL import only files that a daily pass loaded before the group existed.

#### Scenario: A pass reads its settings

- **WHEN** a caller loads the group `dreamSettings` in a fresh process
- **THEN** the settings writer, the permission ledger and the freeze writer are not loaded for it

#### Scenario: The same answer

- **WHEN** a brain is read through the group and through the function its file declares
- **THEN** both return an equal configuration, and an unreadable document raises the same error

#### Scenario: The handle is closed

- **WHEN** a function of the group is called after `close()`
- **THEN** it is refused as every member of the handle is

### Requirement: The policy handle has a group for settings writes bound to a store

The policy handle SHALL have the further group `boardSettings` with `setBrainSetting`, `unsetBrainSetting`, `writeStoreSettingEntries`, `storeSettingEntriesPrivate` and `BrainSettingError`, and no raw commit. Its operations SHALL require the store in the context, refuse by name a call without it, and write to that store only. The door SHALL export its type `PolicyBoardSettingsGroup`. Every member the handle had before SHALL stay in its group.

#### Scenario: The configuration changes before the write

- **WHEN** a caller passes the store it read and the configuration names another store by the time of the write
- **THEN** the record is in the store that was passed, and the other store gets nothing

#### Scenario: A call without the store

- **WHEN** any operation of the group is called with a context that lacks the store
- **THEN** it is refused with its name before anything is read, and no store and no vault file changes

#### Scenario: A machine whose settings live in the vault file

- **WHEN** such a machine sets a setting through the group with a store
- **THEN** the record is in that store, and the vault file is unchanged

#### Scenario: The same bindings

- **WHEN** the door test compares the group with the files that declare its names
- **THEN** each member behaves as that file's function, and `BrainSettingError` is the same class

#### Scenario: An agent writes an entry only the operator may write

- **WHEN** `writeStoreSettingEntries` is called with agent authority for an operator-only setting
- **THEN** it is refused with the code `operator_only_setting`, and the store gets no record

#### Scenario: A private verdict

- **WHEN** a value whose privacy verdict is private is written through the group
- **THEN** it is refused with the code `private_setting_value`, and no partition gets a record

#### Scenario: The handle is closed

- **WHEN** a function of the group is called after `close()`
- **THEN** it is refused as every member of the handle is

### Requirement: The policy handle has a read group for the settings import

The policy handle SHALL have the further group `settingsImport`, which holds `brainConfigKey`, `brainKeyHome`, `BRAIN_YAML_KEYS`, `PERMISSIONS_DOCUMENT_REL`, `PERMISSIONS_DOCUMENT_SETTING`, `storedPermissionsText`, `legacyPermissionsConflict` and `DEFAULT_BRAIN_CONFIG`. The door SHALL export its type `PolicySettingsImportGroup`. Every member the handle had before SHALL stay in its group.

#### Scenario: A migration imports the settings

- **WHEN** a caller loads the group `settingsImport` in a fresh process
- **THEN** its method imports `settings-keys.ts`, `defaults.ts` and, under `permissions/`, `document.ts`, `document-source.ts` and `legacy-conflict.ts` alone, and the settings writer and the freeze writer are not loaded for it

#### Scenario: A repeated member

- **WHEN** the groups `settings` and `settingsImport` resolve
- **THEN** `DEFAULT_BRAIN_CONFIG` is the same binding in both

#### Scenario: The handle is closed

- **WHEN** a function of the group is called after `close()`
- **THEN** it is refused as every member of the handle is

### Requirement: The policy handle has read groups for upkeep and diagnostics

The policy handle SHALL have the further groups `upkeepSettings`, `diagnosticSettings` and `diagnosticSignals`, which hold the readers the design lists. Each SHALL load only files that a storage report, a pass of the doctor or a repair loads on the base. The scope group SHALL also hold `walkVaultScopePaths`, and the settings group `setBrainSettingAt` and `unsetBrainSettingAt`. Every member the handle had before SHALL stay in its group.

#### Scenario: A storage report

- **WHEN** `o2b brain storage` opens `upkeepSettings`
- **THEN** no file of the write binding group is loaded

#### Scenario: The same results

- **WHEN** each member is called beside the function of its owner
- **THEN** the results are equal

### Requirement: A pass does not load what only a repair reads

The codes of the repairs and the next step of a finding SHALL be in the group `diagnosticSignals` alone.

#### Scenario: A pass without a repair

- **WHEN** `o2b brain health` runs a pass of the doctor
- **THEN** the group `diagnosticSignals` is not opened

### Requirement: Policy errors come from the paths door

The files of the policy module SHALL take `BrainConfigError` and `BrainSettingsUnreadableError` from the `core/paths` door. The forwarding file `src/core/brain/policy/errors.ts` SHALL be gone, and the policy door SHALL export the same classes as before.

#### Scenario: One class

- **WHEN** an error of the settings is compared with the class of both doors
- **THEN** it is an instance of each

### Requirement: The setting reads serve the host modules

The group `settingReads` of the policy handle SHALL also hold the safe reader of the install settings and the reader of the vault configuration. Opening the group SHALL load no file more than before, and every member it had SHALL stay.

#### Scenario: The same results

- **WHEN** each new member is called beside the function of its owner, for a valid, a missing and a malformed configuration
- **THEN** the results and the errors are equal

#### Scenario: The group loads nothing new

- **WHEN** the group is opened on the base and after the change
- **THEN** the same files are loaded
