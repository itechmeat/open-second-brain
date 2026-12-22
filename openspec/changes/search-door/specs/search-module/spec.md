# Spec Delta

## Purpose

The module of Open Second Brain that indexes a vault and ranks what it finds: its declaration, its light door, the operations it takes from its callers, the files its routes load, and the promises it keeps for the vaults it searches.

## ADDED Requirements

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

#### Scenario: An ordinary TypeError

- **WHEN** a registered provider file makes the expansion throw a `TypeError` that is not a `MissingOperationError`
- **THEN** the resolver reports the provider as not registered, as before

### Requirement: The configuration resolver takes its operations from the caller

`resolveSearchConfig` SHALL take `SearchConfigOperations` beside the owner protection it already requires: `resolveVaultScope`, `resolveNamedSecret`, `resolveMergedValue` and `readDeviceId`. The resolved configuration SHALL carry them for later resolutions of the same request.

#### Scenario: A caller omits one

- **WHEN** a caller passes no `readDeviceId`
- **THEN** the resolver refuses by that name before it reads the configuration file or the vault

### Requirement: Secret custody loads when a key needs it

Resolving a search configuration SHALL load no file of `src/core/brain/secrets/` for its key reads unless a configured value is a secret reference or the provider is a registered one.

#### Scenario: No reference is configured

- **WHEN** the configuration holds no secret reference and no registered provider
- **THEN** the operations load no custody file

#### Scenario: A locked store

- **WHEN** a configured key is a reference and the custody store is locked
- **THEN** the resolver raises the same error with the same name and message as before

### Requirement: The decision rerank names its operations

Exactly when the configured rerank kind is `decision-model`, the resolver SHALL require `resolveDecisionModelConfig`, `decisionThresholdsPathFor` and `decisionModelModeFor`. With any other kind they SHALL be neither required nor loaded.

#### Scenario: The kind without the operations

- **WHEN** the rerank kind is `decision-model` and the caller passes no `resolveDecisionModelConfig`
- **THEN** the resolver refuses by that name before it reads the vault

### Requirement: Search and index runs load their operations at the run

`search`, `indexVault` and `reindexVault` SHALL obtain the operations of rules, claims, policy and the link graph by a literal dynamic import of the doors of those modules, check them outside every catch before the first index read, and hand each synchronous helper only the members it reads. Loading a file of the module SHALL load no door of those modules by a value import.

#### Scenario: A hook that resolves a configuration only

- **WHEN** the prompt hook of the navigation map runs
- **THEN** its trace holds no file of `src/core/rules/trust/` that is loaded for search and no file of the link graph

#### Scenario: Callers of search are unchanged

- **WHEN** a caller calls `search` with a resolved configuration and the options of the base
- **THEN** the call type-checks and answers as before

### Requirement: The search door holds the opener, the types and the load-time values

`src/core/search/index.ts` SHALL export the value `openSearch`, type names, and exactly the 11 load-time values the design lists. Its static value closure SHALL hold only the door, `open.ts` and the six dependency-free files that declare those values. Every other value other code takes SHALL be a member of a group.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door are compared with the pinned inventory
- **THEN** all names and source bindings match

#### Scenario: A heavy value is added

- **WHEN** a value re-export of `negative-recall.ts` is added to the door
- **THEN** the door test fails on the inventory and on the closure

### Requirement: Every search operation is a member of one group

`openSearch()` SHALL return a handle with the method `groups` and one method for each of the 14 groups of the design. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. A member SHALL be in one group. Opening the handle SHALL load no file and hold no state.

#### Scenario: A group is loaded

- **WHEN** a group method resolves in a fresh process
- **THEN** its members are the pinned names, each identical to the export of its file

#### Scenario: A synchronous helper

- **WHEN** a helper below a command needs members of a group
- **THEN** its parameter type names those members only, and no caller hands over a whole group

### Requirement: Only recorded edges reach inner files

A file outside the module SHALL reach an inner file of the module only through an edge the declaration recorded, and every recorded shipped edge SHALL belong to one of the reasons the design lists.

#### Scenario: A new importer

- **WHEN** a command imports `src/core/search/indexer.ts` after the declaration
- **THEN** the gate fails under D1 for that command and target

#### Scenario: The recorded list

- **WHEN** the recorded shipped importers are compared with the list pinned in the door test
- **THEN** the two are equal

### Requirement: No route of another module loads more files

No hook and no route of another module SHALL load more source files than on the merged base of its part, measured in a fresh process under the resolve tracer. No pin SHALL be raised. A route of search MAY exceed its base by at most four opener files after its own compensation, and its figure SHALL then be stated and pinned.

#### Scenario: The hooks

- **WHEN** the load test of the hook entries runs on the head of each part
- **THEN** each entry loads no more files than its measured base, and the pins of the test are equal to or lower than before

#### Scenario: The decision rerank is configured

- **WHEN** the hooks that resolve a search configuration run with the rerank kind `decision-model`
- **THEN** none loads more files than it does on the base with that setting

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

- **WHEN** indexing, searches, feedback, catch-up and status reads alternate between two temporary vaults with the same note names, so that every value of the state list is filled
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
