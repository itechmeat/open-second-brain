# search-module Specification

## Purpose

The module of Open Second Brain that indexes a vault and ranks what it finds: its declaration, its light door, the operations it takes from its callers, the files its routes load, and the promises it keeps for the vaults it searches.

## Requirements

### Requirement: The search files form one declared domain module

Every file the catalogue assigns to `core/search` SHALL lie under `src/core/search/`, declared as the module `core/search` with layer `domain` and tier 1. Its `allow` SHALL list exactly the declared modules its files import. Every other source file it imports SHALL appear once in `exceptions` with the condition rule M1 gives.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against its base
- **THEN** it reports no finding and the module has the level declared

#### Scenario: An import that is not listed

- **WHEN** an exception entry is deleted while its import remains
- **THEN** the gate fails with a finding of rule M2 that names the file

### Requirement: The module imports no inner file of a declared module

No file of the module SHALL import an inner file of another declared module, a shim, its own door, or a file planned for a host module. The measurement of the module SHALL print no `inner`, `shim`, `host` or `later` line.

#### Scenario: The measurement on the result of part 1

- **WHEN** `bun run boundaries:measure -- --module core/search` runs
- **THEN** it prints no line of those four kinds and no incoming importer of class `forbidden`

#### Scenario: An inner import returns

- **WHEN** a file of the module imports `src/core/claims/schema-pack.ts` after the declaration
- **THEN** the gate fails under D1 for that importer and target

### Requirement: The resolver file declares what it exports

`src/core/search/search-config.ts` SHALL export only names it declares. An importer of any other name SHALL take it from the file that declares it, or from the door once the door exists.

#### Scenario: A re-export returns

- **WHEN** a re-export of `search` is added to `search-config.ts`
- **THEN** the door test fails and names the re-export

### Requirement: A missing operation is refused by name

Every function of the module that reads an operation of another module from its caller SHALL declare the narrow set of members it reads and SHALL check that set before its first read of a vault, an index or a store and before any write. A missing value or member SHALL raise `MissingOperationError` with the member and the consumer in the message. A constant member SHALL be checked for presence.

#### Scenario: One member is absent

- **WHEN** a port function is called with one member of its port removed, for each member in turn
- **THEN** it raises `MissingOperationError` naming that member, and no file, index or store was opened, read or written

#### Scenario: Several operations of one port are absent

- **WHEN** the whole port value is absent
- **THEN** the refusal names the consumer and the missing value

### Requirement: An absorbing catch does not hide a missing operation

A catch between a port check and the entry of a command, tool or library call SHALL rethrow `MissingOperationError` and SHALL absorb every other failure exactly as before, a `TypeError` of any other origin included. A hook SHALL stay fail-open: its entry absorbs the refusal as it absorbs every failure, and the composer test of that hook SHALL prove that no member is missing.

#### Scenario: The schema pack read of a query

- **WHEN** a search runs with a `loadSchemaPack` that throws an ordinary error
- **THEN** the summary surface vocabulary is empty and the search answers, as before

#### Scenario: The schema pack read is missing

- **WHEN** a search runs with `loadSchemaPack` absent from its operations
- **THEN** the search is refused and names `loadSchemaPack`, and no answer with an empty vocabulary is returned

#### Scenario: A repair that failed before

- **WHEN** the automatic rebuild of an index failed and the open after it meets a missing operation
- **THEN** `MissingOperationError` is raised and not a search error, and any other failure of that open raises the search error of the base

#### Scenario: The count of notes behind the index

- **WHEN** the count of unindexed notes runs without `admitToIndex`
- **THEN** it is refused by that name before the index opens, and an index that cannot be opened still counts as not measured

#### Scenario: An ordinary TypeError

- **WHEN** a registered provider file makes the expansion throw a `TypeError` that is not a `MissingOperationError`
- **THEN** the resolver reports the provider as not registered, as before

### Requirement: The configuration resolver takes its operations from the caller

`resolveSearchConfig` SHALL take `SearchConfigOperations` beside the owner protection it already requires. `resolveVaultScope` and `readDeviceId` SHALL be required always, the custody and decision members as the next requirements state. The resolved configuration SHALL carry them for later resolutions of the same request.

#### Scenario: A caller omits one

- **WHEN** a caller passes no `readDeviceId`
- **THEN** the resolver refuses by that name before it reads the configuration file or the vault

### Requirement: Each composer passes the real operations

The composers for commands, tools and hooks SHALL be the only shipped places that build the configuration operations. The custody members they pass SHALL be the bindings of the secrets door, and their scope and walk members SHALL come from the policy handle.

#### Scenario: The custody bindings

- **WHEN** each composer runs for a configuration that holds a secret reference
- **THEN** `resolveNamedSecret` and `resolveMergedValue` are identical to the exports of the secrets door

#### Scenario: An excluded folder

- **WHEN** the operations of each composer resolve and walk a vault that excludes a folder
- **THEN** the scope and the walk equal those of the policy door, and no file of the folder is returned

### Requirement: Secret custody loads when a key needs it

One predicate of the module SHALL decide whether a configuration needs custody: a value of the configuration or the environment is a secret reference, or an embedding provider is configured whose name is not built in. The composer and the resolver SHALL both use it. Only when it holds SHALL the composer load the secrets door, by a dynamic import that is awaited, and the resolver require `resolveNamedSecret` and `resolveMergedValue`. No file SHALL gain a use of `require`.

#### Scenario: No reference is configured

- **WHEN** the configuration holds no secret reference and no registered embedding provider, with or without a registered rerank provider
- **THEN** the operations load no custody file and the resolver accepts them without the custody members

#### Scenario: A reference without the operations

- **WHEN** a configured key or an environment value is a reference and the caller passes no `resolveNamedSecret`
- **THEN** the resolver refuses by that name before it reads the vault

#### Scenario: A configuration that cannot be read

- **WHEN** the configuration file cannot be read
- **THEN** the composer loads no door for it and the resolver raises the same read error as before

#### Scenario: A locked store

- **WHEN** a configured key is a reference and the custody store is locked
- **THEN** the resolver raises the same error with the same name and message as before

### Requirement: The decision rerank names its operations

Exactly when the configured rerank kind is `decision-model`, the resolver SHALL require `resolveDecisionModelConfig`, `decisionThresholdsPathFor` and `decisionModelModeFor`. With any other kind they SHALL be neither required nor loaded.

#### Scenario: The kind without the operations

- **WHEN** the rerank kind is `decision-model` and the caller passes no `resolveDecisionModelConfig`
- **THEN** the resolver refuses by that name before it reads the vault

### Requirement: Search and index runs load their operations at the run

`search`, `indexVault`, `reindexVault` and `indexRootCoverage` SHALL obtain the operations of rules, claims, policy and the link graph by a literal dynamic import of their doors and pass them to an inner run function. That function SHALL require them, check them outside every catch before the first index read, and hand each synchronous helper only the members it reads. No parameter SHALL exist for tests only.

#### Scenario: A hook that resolves a configuration only

- **WHEN** the prompt hook of the navigation map runs
- **THEN** its trace holds no file of `src/core/rules/trust/` that is loaded for search and no file of the link graph, because no file of the module imports a door of those modules by value

#### Scenario: Callers of search are unchanged

- **WHEN** a caller calls `search` with a resolved configuration and the options of the base
- **THEN** the call type-checks and answers as before

### Requirement: The search door holds the opener, the types and the load-time values

`src/core/search/index.ts` SHALL export the value `openSearch`, type names, and exactly the 12 load-time values the design lists. Its static value closure SHALL hold only the door, `open.ts` and the two dependency-free files that declare those values. Every other value other code takes SHALL be a member of a group, except a value only a recorded importer reads.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door are compared with the pinned inventory
- **THEN** all names and source bindings match

#### Scenario: A heavy value is added

- **WHEN** a value re-export of `negative-recall.ts` is added to the door
- **THEN** the door test fails on the inventory and on the closure

### Requirement: Every search operation is a member of one group

`openSearch()` SHALL return a handle with the method `groups` and one method for each group pinned in its door test. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. Each member of the groups that are no read groups SHALL be in exactly one of them. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

#### Scenario: A synchronous helper

- **WHEN** a helper below a command needs members of a group
- **THEN** its parameter type names those members only, and no caller hands over a whole group

### Requirement: The search handle has read groups for the state move

The groups `migrationReads` and `writerLock` SHALL be read groups, as `diagnostics` is. `migrationReads` SHALL repeat the bindings `estimateIndexBuild` and `SEARCHABLE_STORE_STREAMS`, and its method SHALL import `index-estimate.ts` and `brain-store/constants.ts` alone. `writerLock` SHALL repeat the binding `isWriterLockHeld`, and its method SHALL import `store/writer-lock.ts` alone. The door SHALL export the types `SearchMigrationReadsGroup` and `SearchWriterLockGroup`.

#### Scenario: The state move asks for the writer lock

- **WHEN** the group `writerLock` resolves in a fresh process
- **THEN** the indexer, the pipeline, the index repair and the index estimate are not loaded for it

### Requirement: A group that cannot be loaded leaves nothing held

An entry SHALL NOT wait for a group outside its error boundary while it holds an interrupt handle, a process ceiling, a lock or a claim. A hook SHALL ask for a group only after its switch and its payload allow the run, and SHALL end with exit code zero and no output for the host when the load fails.

#### Scenario: A hook that is switched off

- **WHEN** a hook with a switch runs while the switch is off
- **THEN** it asks for no group

#### Scenario: A hook whose load fails

- **WHEN** a group a hook asks for cannot be loaded
- **THEN** the hook exits with code zero, writes nothing for the host, and its process ceiling is cancelled

#### Scenario: A command whose load fails

- **WHEN** a group cannot be loaded by a command that takes an interrupt handle
- **THEN** the command fails with that error, no listener of the handle remains, and a self-heal run has recorded the failure under its run id

### Requirement: Only recorded edges reach inner files

A file outside the module SHALL reach an inner file of the module only through an edge the declaration recorded, and every recorded shipped edge SHALL belong to one of the reasons the design lists.

#### Scenario: A new importer

- **WHEN** a command imports `src/core/search/indexer.ts` after the declaration
- **THEN** the gate fails under D1 for that command and target

#### Scenario: The recorded list

- **WHEN** the recorded shipped importers are compared with the list pinned in the door test
- **THEN** the two are equal

### Requirement: No route of another module loads more files

Loads SHALL be measured in a fresh process under the resolve tracer against one base for both parts, the merged tree before part 1. At each traced point the files that arrive SHALL be among those the design names for that point and its condition. No hook and no route of another module SHALL load more files than on the base, and no pin SHALL be raised.

#### Scenario: The hooks

- **WHEN** the load test of the hook entries runs on the head of each part
- **THEN** each entry loads no more files than on the base, every arriving file is one the design names for it, and the pins of the test are equal to or lower than before

#### Scenario: A swap of equal size

- **WHEN** an entry loses one file and loads another that the design does not name
- **THEN** the comparison of the traced sets of that change names the file, although the count and the pin are unchanged, and the change is not accepted before the file is removed or the design names it

#### Scenario: The decision rerank is configured

- **WHEN** the hooks that resolve a search configuration run with the rerank kind `decision-model`
- **THEN** none loads more files than it does on the base with that setting

### Requirement: A route of search does not grow

A route of search SHALL load no more files than on the base. Each arriving file SHALL be one the design names for that route, and each route of search SHALL have a pinned figure.

#### Scenario: A search command

- **WHEN** a verb of the search command runs
- **THEN** its trace holds the file of that verb and of no other verb, and its count is below the base

#### Scenario: A traced search without an index

- **WHEN** the route test traces a search
- **THEN** the fixture holds a current index first, so that no wait for a background build runs under the frozen clock

### Requirement: The module adds no host value

The module SHALL gain no use of rule C2, C3 or L1. The baseline SHALL hold no such entry for a file of the module beyond those recorded on the merged base.

#### Scenario: A new process read

- **WHEN** a file of the module reads the process environment in a new place
- **THEN** the gate fails with a finding of rule C2

### Requirement: Module state is recorded on the contract page

Every module-level value of a module file that is keyed by, or filled from, a root, a path, a store, a handle, a cache object of one vault or an identity SHALL be recorded under `## Exceptions` of the contract page as an exception to rule S1 with the handle that will hold it.

#### Scenario: The contract page

- **WHEN** the shape test reads `docs/modules/core/search.md`
- **THEN** it finds at most 80 lines, a `## State` section, six numbered promises, and one exception line for each such value

### Requirement: Ranking and results stay byte-identical

Neither part SHALL change a ranked path, a score, an order, a field of a result, a warning or a recall measure. The ordered results of every dataset query of each committed recall corpus, captured with a fixed clock in a fresh process, SHALL be byte-identical on the base and the head.

#### Scenario: The capture

- **WHEN** the capture runs on the base and on the head of a part
- **THEN** the two are byte-identical, and the score stability, recall benchmark and clock determinism tests pass unchanged

#### Scenario: A perturbed score

- **WHEN** every score is scaled by 1.0002 in a copy of the tree
- **THEN** the score stability test fails

#### Scenario: A perturbation below the pinned precision

- **WHEN** every score is scaled by 1 + 1e-12 in a copy of the tree
- **THEN** the capture differs from the base

### Requirement: Ranking is deterministic

Two searches over the same index with the same configuration, query and instant SHALL return the same paths in the same order with the same scores.

#### Scenario: Repeated search

- **WHEN** the committed recall corpus is indexed with the deterministic local embedder and each dataset query is searched twice through the door
- **THEN** both runs give deeply equal paths and scores

### Requirement: Indexing an unchanged vault changes nothing

A second index run over a vault whose notes did not change SHALL leave every stored link as it was and skip the link resolution pass. After one note changes, the next run SHALL index it.

#### Scenario: Index twice, then edit

- **WHEN** a vault is indexed twice without an edit, and once more after one note is rewritten
- **THEN** the second run skips link resolution with equal stored links, and a search after the third run finds the new text

### Requirement: Results stay within the caller's visibility

A search SHALL return a page that carries a visibility tag only when the scope of the request holds that tag, and SHALL return a page without such a tag in every scope.

#### Scenario: Tagged and untagged pages

- **WHEN** a tagged and an untagged page both match a query that runs with and without the tag in scope
- **THEN** the untagged page is returned in both runs and the tagged page only in the run whose scope holds its tag

### Requirement: A missing semantic lane is reported

A search that wants the semantic lane and cannot have it SHALL answer from the keyword lane and carry a degradation warning. A keyword search by choice SHALL carry no such warning.

#### Scenario: Wanted but unavailable

- **WHEN** a hybrid search runs without a usable embedding provider, and a keyword search runs by choice
- **THEN** the first returns keyword results with the warning, and the second returns them without it

### Requirement: One writer per index

A second writer on the index of a vault SHALL be refused with the index-locked error while the first is open, and SHALL succeed after the first closes. Writers on the indexes of different vaults SHALL coexist.

#### Scenario: Two writers

- **WHEN** two writers open the index of one vault, the first closes, and a writer opens the index of another vault meanwhile
- **THEN** the second writer is refused, a later writer succeeds, and the writer of the other vault is never refused

### Requirement: Vaults do not affect each other

Operations of the module on one vault SHALL NOT change what the module reports for, or writes into, another vault in the same process.

#### Scenario: Two vaults in one process

- **WHEN** indexing, searches, feedback, catch-up and status reads alternate between two temporary vaults with the same note names, so that every value of the state list that can carry a result from one vault to another is filled
- **THEN** each vault's index, results, learned weights and status reflect only the operations made on it

### Requirement: Surfaces and stored data stay as they were

The change SHALL NOT alter any command, tool, profile, resource, plugin record, stored byte or supported upgrade. It SHALL move no file and leave no shim.

#### Scenario: Compatibility evidence

- **WHEN** the surface snapshots, the startup smoke test, the store golden archive and the released-store upgrades are checked
- **THEN** each passes without a changed snapshot, fixture or exclusion

### Requirement: Every guard and promise has a disabled-behaviour run

Every promise test and guard this change adds SHALL fail when the behaviour it names is removed. The evidence file SHALL record for each the command, the assertion that failed and the restored result. A run that fails on a missing import SHALL NOT count.

#### Scenario: A test that cannot fail

- **WHEN** the behaviour a promise names is disabled and its test still passes
- **THEN** the test is rewritten before acceptance and its failing run is recorded

### Requirement: The place of the index is a fact of storage

The functions that locate the search index SHALL be declared in `src/core/store/index-location.ts`. The files `src/core/search/paths.ts` and `src/core/search/brain-store/location.ts` SHALL be gone, with no forwarding file. For every combination of vault, store, override and unreadable store the place SHALL be the one of the base.

#### Scenario: The table of places

- **WHEN** each combination is resolved on temporary stores
- **THEN** the path or the refusal equals the one of the base

#### Scenario: The storage report

- **WHEN** `o2b brain storage` runs
- **THEN** no file of the search module is loaded

### Requirement: The search handle has a group for diagnostics

The search handle SHALL have the read group `diagnostics`, which holds the configuration reader, the sunset surveys, the rerank registry, the chunk and vector counts, the exclusion of held chunks, the summary of the recall telemetry, the entity extraction, the freshness reader and the endpoint check. It SHALL load only files a pass of the doctor loads on the base. Every member the handle had before SHALL stay in its group.

#### Scenario: A pass of the doctor

- **WHEN** `o2b brain doctor` opens the group
- **THEN** the traced total is not above the base
