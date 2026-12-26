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

### Requirement: Private text is not sent to an embedding provider on another machine

Text of the vault or the store SHALL be sent to an embedding provider on another machine only when a remote reader may read the page it was taken from, and without its private regions. Where the visibility of the page cannot be read or is written in a form that is not known, the text SHALL NOT be sent. The rule SHALL hold on every path that asks for a vector of stored text. The text of a query is not stored text.

#### Scenario: Every path of the index

- **GIVEN** an open page, a private page and a page whose visibility cannot be told
- **WHEN** the vault is indexed, rebuilt or backfilled with a provider on another machine
- **THEN** the provider receives the text of the open page alone

#### Scenario: A page is marked private during a run

- **WHEN** a page is marked private after a run began and before its text is sent
- **THEN** its text is not sent

#### Scenario: A private region on an open page

- **WHEN** an open page with a private region is embedded
- **THEN** the provider receives the page without the text of the region

#### Scenario: A region longer than one chunk

- **GIVEN** an open page whose private region is split over several chunks
- **WHEN** the page is embedded
- **THEN** no part of the region is sent

#### Scenario: A tag that is one of the words

- **GIVEN** an open page with the tag `access` or the alias `Sensitivity`
- **WHEN** the vault is indexed
- **THEN** the page is sent like any open page

### Requirement: A page that repeats another page follows it

A tension, a pledge, a distillation and an ingest summary SHALL be sent to another machine only when each page they repeat may be sent and holds no private region. A remote reader SHALL be shown one only when that reader may read the page it repeats. A distillation or a summary whose source is no page of the vault SHALL be judged by its own mark. The tension detector SHALL NOT read private regions.

#### Scenario: The note became private later

- **GIVEN** a pledge that was read from an open page
- **WHEN** the page is marked private
- **THEN** a remote reader does not see the pledge, and no text of it is sent

#### Scenario: A tension of an earlier release

- **GIVEN** a tension page with a sentence of a private region
- **WHEN** the vault is indexed while the note still has a private region
- **THEN** nothing of the tension page is sent

#### Scenario: A source in another spelling

- **GIVEN** a distillation whose source is recorded as an absolute path into the vault, or without the ending of the file
- **WHEN** that page is private
- **THEN** no text of the distillation is sent

### Requirement: Lists the product writes over the vault stay on this machine

The page index and the proposals, clusters, forecasts, triggers and stage reports the product writes SHALL NOT be sent to another machine, and a remote reader SHALL NOT be able to open them. A tool that shows a remote caller single entries of such a list SHALL leave out each entry that names a page that caller may not read.

#### Scenario: The page index

- **GIVEN** a vault with a private page and a page index written by `o2b index`
- **WHEN** the vault is embedded with a provider on another machine
- **THEN** neither the title nor the path of the private page is sent
- **AND** a remote reader cannot open the page index

### Requirement: What a marker makes has the visibility of its text

A signal, a fact and a skill draft made of an `@o2b` marker SHALL carry the visibility of the note the marker stands in, and SHALL be private when that visibility cannot be told or when the marker touches a private region. A rule or a skill made of them SHALL be no less private. A marker in an open note SHALL make what it made before. A signal that exists SHALL NOT be rewritten.

#### Scenario: A marker in a private note

- **GIVEN** a private note with a feedback marker
- **WHEN** the note is scanned
- **THEN** the signal is private, and so is a rule the nightly pass makes of it

#### Scenario: A marker in a private region of a conversation

- **WHEN** a conversation with a marker inside a private region is captured
- **THEN** the signal is private

### Requirement: A page the product writes takes nothing private while it is open

A page the product writes about another page SHALL be private when it takes over text of a private page, and SHALL otherwise leave out the name and the words of the private page. A mark the reader cannot parse SHALL count as private here, and SHALL be kept by every write that replaces the page. A successor the owner names in a command SHALL be written as named.

#### Scenario: An open rule merged into a private one

- **WHEN** an open rule is merged into a private one
- **THEN** its page stays readable as retired, and holds neither the name nor the principle of the private rule
- **AND** the log entry it names says which rule it became

#### Scenario: Evidence from a private note

- **GIVEN** an open rule that was applied to a private note
- **WHEN** the nightly pass writes the page of the rule
- **THEN** the page shows no line about that note, and its counters count the use

#### Scenario: An entity with an unclear mark

- **WHEN** an entity page whose visibility cannot be told is merged into an open one
- **THEN** the page that stays is private

#### Scenario: Commits of a private repository

- **GIVEN** a repository whose digest is marked private
- **WHEN** its commits are mined and its architecture notes written
- **THEN** the drafts are private, and an open list of decisions names none of them

#### Scenario: An old merge into a private rule

- **GIVEN** an open page that links a rule merged into a private one
- **WHEN** the consolidating lint is applied
- **THEN** the page keeps its link, and the report says so without the name of the private rule

#### Scenario: A command that links pages

- **GIVEN** an open page and a private one that a command would link by its own choice
- **WHEN** the command is applied
- **THEN** the open page stays as it is, and a private page may still name the private one

#### Scenario: A duplicate of a private page

- **WHEN** an open copy of a private page is to be retired
- **THEN** the command refuses it before any link is changed

#### Scenario: A relation an agent adds

- **WHEN** an agent takes in an open entity with a relation to a private one
- **THEN** the relation is not written, and the answer does not count it as applied

#### Scenario: A conversation that names a private entity

- **WHEN** a fact is taken from the conversation
- **THEN** its open signal does not name the entity

#### Scenario: The source of a new entity

- **WHEN** entities are taken in from a private note on the machine of the brain
- **THEN** their open pages do not name the note

#### Scenario: A private page cited by another of its names

- **WHEN** a report, an entity or a merged rule cites a private page by its path, its name, a heading or an alias
- **THEN** the page that cites it is private or leaves the source out, for each of these names alike

#### Scenario: A private capture

- **GIVEN** a capture that is marked private or holds a private region
- **WHEN** the inbox is drained
- **THEN** the capture stays in the inbox and the report names the reason

#### Scenario: A fact with a private premise

- **WHEN** a fact is derived from an open rule and a private one
- **THEN** its page is private

### Requirement: A page whose visibility cannot be told is closed to a remote reader

A page whose head declares a visibility in a form that cannot be read for certain SHALL be withheld from a remote reader wherever a private page is, by the same rule that decides what is sent to another machine. The answer SHALL be the one a private page gives. Reading on the same machine SHALL NOT change, and a page without a mark or with a plain mark other than private SHALL stay readable.

#### Scenario: A quoted key

- **GIVEN** a page with `"visibility": private`
- **WHEN** a remote reader searches, lists the pages, or asks for it by its name
- **THEN** no answer holds its name or its text, and asked for by name it is answered as a page that is not there
- **AND** the answers are the ones a private page in its place would give
- **AND** a reader on the same machine gets the page

#### Scenario: The page is written again

- **WHEN** a repair or a retirement writes such a page again
- **THEN** the new page is marked private

#### Scenario: A second block of fields

- **WHEN** the mark stands in a block of fields right after the first one, or in a file whose conflict markers stand around all of it
- **THEN** the page is closed

#### Scenario: A write session on a closed page

- **WHEN** a remote caller opens a write session on a page it may not read
- **THEN** the call is refused without a word about the page, and the page is not changed

#### Scenario: The owner looks for closed pages

- **WHEN** the owner runs the diagnosis on the machine of the brain
- **THEN** one warning counts the pages closed for this reason and names the first of them
- **AND** it does so as well when the brain keeps its memory in the store alone

#### Scenario: A closed page in an exported bundle

- **WHEN** a page whose visibility cannot be told is exported for another brain
- **THEN** its copy carries a plain private mark

### Requirement: What this machine prepared is judged when a remote reader reads it

A context pack, a prepared context, a receipt, a trigger, a finding and a list of agent work SHALL name to a remote reader no page that reader may not read, by its path, by its id or by a link on a page that is shown. A record written earlier SHALL be judged when it is read. A page that is gone SHALL be treated like a private one, except in a list of links that lead nowhere. The words of an open page outside a link are its author's and SHALL NOT be changed.

#### Scenario: A page becomes private after a pack

- **GIVEN** a receipt of a pack that held a rule page
- **WHEN** the page is marked private and a remote reader asks for the receipt
- **THEN** the answer holds neither the item nor a figure that measured the whole pack
- **AND** on the same machine the receipt is shown in full

#### Scenario: A link on an open page

- **GIVEN** an open rule page with a link to a private page
- **WHEN** a remote reader asks for a context pack
- **THEN** the link and its label are replaced by a fixed text

#### Scenario: A brain without a private page

- **GIVEN** open pages with links by path, name, heading and alias, a footnote, a link to a picture that is there and links inside code
- **WHEN** a remote reader asks for a context pack
- **THEN** the text of every page is the text as it was written

### Requirement: An entry follows the note it cites, however the reference is written

A claim, a finding, a log row and a recall record that cite a note SHALL be shown to a remote reader only when that reader may read the note, and no count, id or verdict of the answer SHALL rest on one that is left out, save the two named below. The name of the note alone, with or without `.md`, a heading, a block or an alias, in any letter case and with any part of its folders, and a Markdown link SHALL count as its path does. The answers to a reader on the same machine SHALL NOT change.

#### Scenario: A note cited by its name alone

- **GIVEN** a private note and two claims that contradict each other and cite it as `[[note]]`
- **WHEN** a remote reader asks for the conflicts, the claims or a hygiene scan
- **THEN** the answer is the one of a brain without these claims
- **AND** on the same machine both claims are shown

#### Scenario: The same note in another spelling

- **WHEN** the claims, a log row or a recall record cite the note with `.md`, a heading, a block, an alias, another letter case, a part of its folders or a Markdown link
- **THEN** a remote reader is shown none of them, for each of these spellings alike

#### Scenario: A path or an address in a sentence of a log row

- **WHEN** the sentence names the note by its path with the separators of Windows, with `.MD`, or by the address that opens it in Obsidian
- **THEN** a remote reader is not shown the row

#### Scenario: A row about a rule whose id was used twice

- **GIVEN** an open rule that was retired and a private rule that has its id since
- **WHEN** a row links the id or the page of the rule, with any part of the folders
- **THEN** a remote reader is shown the row from the time of the open rule and not the one from the time of the private rule

#### Scenario: The part of the store a row goes to

- **WHEN** a row whose links lead to a private note, as a wikilink or a Markdown link, is written to the store
- **THEN** it goes to the private part, so a machine that has the shared part alone does not hold it

#### Scenario: Figures worked out from recall records and log rows

- **GIVEN** a recall record that cites a private note beside an open one
- **WHEN** a remote reader asks for the cost or the dead weight of recall, or for the unused rules in a hygiene scan
- **THEN** each figure is the one of a brain without this record
- **AND** the observed reuse and the use a context receipt reports, which hold a verdict for each artifact, leave out the one about the private note alone

#### Scenario: The two results that rest on every recall record

- **WHEN** a remote reader searches, or asks for the gaps of recall
- **THEN** the order of the results and the number of times a gap was found rest on every recall record
- **AND** neither names the private note a record cites

### Requirement: A name several notes have is judged by all of them

An entry that cites a name several notes have SHALL be shown to a remote reader only when that reader may read each of these notes.

#### Scenario: An open note and a private one of the same name

- **GIVEN** an open note and a private note of the same name in different folders
- **WHEN** a claim cites that name alone
- **THEN** a remote reader is not shown the claim
- **AND** a claim that cites the open note by its full path without a link is shown

### Requirement: A link that names no note hides nothing

A claim, a log row or a recall record whose link names no note SHALL be shown to a remote reader. A reference that is, as a whole, a path that ends in `.md` and leads to no file SHALL be withheld, as plain text and in double brackets, since the page may have been private before it was moved or deleted. Such a path inside a sentence of a log row names nothing and hides nothing.

#### Scenario: A note nobody has written

- **GIVEN** a claim that cites `[[a note to write]]`, and no note of that name
- **WHEN** a remote reader asks for the claims
- **THEN** the claim is shown

#### Scenario: A path that leads to no file

- **WHEN** a claim cites `Notes/gone.md` or `[[Notes/gone.md]]`, and there is no such file
- **THEN** a remote reader is not shown the claim

### Requirement: A refusal names no page its caller may not read

A refusal to retire a copy SHALL name, of the pages that link to it, only those its caller may read, and SHALL say when there is another.

#### Scenario: Locked pages that link to a copy

- **GIVEN** a copy that an open page and a private page link to, and both pages are locked
- **WHEN** a remote reader asks to retire the copy
- **THEN** the refusal names the open page alone, and says that there is a page it does not name

### Requirement: A private region of an open page is not shown to a remote reader

The text of a private region on a page a remote reader may read SHALL give way to a fixed placeholder in tool results, resource bodies and refusals. Where an answer holds a piece cut from the page, the page SHALL decide which part of the piece is private. The answer to a reader on the same machine SHALL NOT change.

#### Scenario: A search row inside a region

- **GIVEN** an open page with a private region longer than one search chunk
- **WHEN** a remote reader searches for a word that stands in the middle of the region
- **THEN** the row holds the placeholder and no other word of the region

#### Scenario: A region inside a line

- **WHEN** a remote reader asks for a record with a private region between open words
- **THEN** the open words are shown and the region is replaced by the placeholder

### Requirement: Pieces and lists of a private region follow the region

A piece of a page of another vault SHALL be judged by the page in that vault, and SHALL be withheld when the page cannot be read there. A report made of links, tags or headings SHALL leave out those of a private region. Text marked, changed or taken out after the last index run MAY follow only at the next one, and an open line that also stands in a private region MAY be withheld.

#### Scenario: A page of another vault

- **WHEN** a remote reader searches several vaults and a piece from inside a private region of another vault's page is found
- **THEN** the row holds the placeholder and no word of the region

#### Scenario: A link inside a region

- **GIVEN** a private region with a link to a page that does not exist
- **WHEN** a remote reader asks for missing links
- **THEN** the target of that link is not named

### Requirement: A private region is not overwritten by a caller that is not shown it

Below local reach a tool that is given a new text for a page or a field SHALL NOT replace one that holds a private region, whatever the new text says, and the refusal SHALL name the reason. Appending to a note SHALL stay possible. A page written anew from its own fields and the removal of a whole note are not covered. At local reach a new text SHALL be refused when it holds the placeholder where the text it replaces has a private region.

#### Scenario: A page sent back

- **GIVEN** a remote reader that was shown an open page with the placeholder in it
- **WHEN** it sends the page back with one word changed
- **THEN** the write is refused with a reason and the page is unchanged

#### Scenario: The owner's own change

- **WHEN** a caller at local reach writes a text that keeps, changes or leaves out the private region and holds no placeholder in its place
- **THEN** the text is written

#### Scenario: A topic with a private description

- **GIVEN** a shared topic whose latest description is private
- **WHEN** a remote caller sends a new description
- **THEN** the change is refused with a reason and the description stays

### Requirement: Rerankers and decision models on another machine follow the same page rule

A reranker, a rerank probe and a decision model on another machine SHALL NOT be sent text of a page whose visibility cannot be told, or of a page that may not be sent because of what it repeats. One entry on another machine SHALL make the whole provider chain count as such. A model on this machine SHALL be sent what it was sent before. A private record that only a model on this machine may get SHALL NOT be sent to one that a proxy stands before.

#### Scenario: A page with a quoted key

- **GIVEN** a page whose visibility cannot be told
- **WHEN** results are reranked, notes recalled, labels suggested, or duplicates, entity names or tensions judged with a hosted model
- **THEN** the request holds nothing of the page

#### Scenario: Labels for a page that repeats a private one

- **WHEN** labels are suggested for a distillation of a private note
- **THEN** the request is refused and nothing is sent

### Requirement: The address used decides whether a provider is on this machine

A provider SHALL count as on this machine only when it computes in the process, or when the host of its address is `localhost`, `127.0.0.1` or `::1` and no proxy of the environment applies to that host. Such a provider SHALL get every page. A request SHALL NOT follow a redirect.

#### Scenario: An address of the local network

- **WHEN** the provider is configured at an address of a private network
- **THEN** private pages are not sent to it

#### Scenario: A proxy before a loopback host

- **GIVEN** a proxy variable is set and `NO_PROXY` does not name the host
- **WHEN** the provider is configured at `127.0.0.1`
- **THEN** private pages are not sent to it

### Requirement: Visibility that changes takes effect at the next run

A page that becomes private SHALL keep the vectors of its unchanged parts, and none of its text SHALL be sent again. A page that becomes public SHALL be embedded by the next run that computes embeddings.

#### Scenario: Private, then rebuilt

- **WHEN** a page is marked private and the index is rebuilt with embeddings
- **THEN** no text of the page is sent, and search finds it by words for a reader who may see it

### Requirement: Text left out on purpose is counted and is no backlog

The index run, the status, the check, the backfill and the doctor SHALL state how many pages and store records stay out and why, without a name, to a caller on this machine. Such text SHALL NOT be counted as pending, SHALL NOT be priced and SHALL NOT lead to advice to compute embeddings or to an answer that calls the index unfinished. Text of a page that changed after it was indexed SHALL NOT be sent and SHALL stay counted as pending.

#### Scenario: Only private pages have no vector

- **WHEN** the check runs on an index where every open page has a vector
- **THEN** it reports no pending vector and the count of the pages left out

#### Scenario: A page edited after the index run

- **WHEN** a backfill meets a page whose text is no longer the text that was indexed
- **THEN** it sends nothing of the page and names the index run that will embed it

### Requirement: A remote caller is not told how much text is left out

A remote caller SHALL NOT be told the count of the text left out, nor totals of chunks and vectors from which it can be worked out.

#### Scenario: The status of a remote caller

- **WHEN** a remote caller asks for the status of an index with private pages
- **THEN** the answer holds neither the count nor the totals of chunks and vectors

### Requirement: A page left out is not ranked lower for its missing vector

In a hybrid search a keyword hit whose text may not reach the provider SHALL take its semantic share from its keyword score, in both fusion modes, and its reasons SHALL say so. The rank of every other hit SHALL be computed as before.

#### Scenario: The private page answers best

- **GIVEN** a private page that matches the words of a query better than the open pages
- **WHEN** a reader who may see it runs a hybrid search
- **THEN** it is the first result
