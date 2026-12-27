# link-graph-module Specification

## Purpose

Define how Open Second Brain exposes the link graph, scopes its state and preserves the results of reading and repairing links.

## Requirements

### Requirement: One declared domain module owns the link graph

`core/brain/link-graph` SHALL be a domain module of tier 1 owning its complete directory, including `backlinks.ts` and `session-refs.ts`, which `combined-relocation` already placed there with no shim. The declaration SHALL list exactly the declared dependencies it imports and one expiring exception per remaining undeclared source target, including type-only targets. No declared caller SHALL retain an exception into this module.

#### Scenario: Declaration on the merged base

- **WHEN** the boundary check runs on the declaration and its report and cycle figures are compared with the base the declaration starts from
- **THEN** the check passes, there is one more declared module, the two catalogue forms agree with it, no shim exists, and no new cycle member, unlisted cut or proposal exists

#### Scenario: A compatibility reader is omitted

- **WHEN** an imported storage file outside the declared engine has no matching exception
- **THEN** the gate rejects the missing dependency under M2 even if its planned owner is declared

#### Scenario: Sessions already has a declaration

- **WHEN** the link graph is declared, sessions being declared already
- **THEN** sessions names the link graph in its sorted allowed dependencies and in both catalogue rows, reaches mining through the door by a literal dynamic import and has no exception for `session-mining.ts`

### Requirement: The door is the only public entry

`src/core/brain/link-graph/index.ts` SHALL export exactly one value, the opener `openLinkGraph`, and types by whole type exports. The handle `openLinkGraph()` returns SHALL have the method `groups` and one method for each group pinned in its door test. Each group method SHALL load exactly the files pinned for it by literal relative dynamic imports and return their members, each the identical binding its file declares. Each member SHALL be in exactly one group.

#### Scenario: The inventory is checked

- **WHEN** the value exports, the type exports and the members of every group are compared with the pinned inventory
- **THEN** all names and source bindings match, no member is in two groups and `buildAliasIndex` is in none

#### Scenario: Two groups are loaded together

- **WHEN** `groups("backlinks", "mocAudit")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

#### Scenario: The door costs two files

- **WHEN** the static value closure of the door is measured
- **THEN** it holds the door and the opener only, and no entry or hook holds them in its own closure

### Requirement: Outside files and kernel names stay out of the module

Only outside pairs recorded at the declaration MAY reach inner files. No name a kernel door declares SHALL be an export of the door or a member of a group.

#### Scenario: A kernel name

- **WHEN** the exports of the door and the members of its groups are compared with the names of the kernel doors
- **THEN** no name is in both

#### Scenario: An outside importer bypasses the door

- **WHEN** a command takes `buildBacklinkIndex` directly from its file after the declaration
- **THEN** D1 fails for that command and target

### Requirement: The contract page states the promises

The contract page SHALL give the state and six numbered promises in at most 80 lines, and tests SHALL exercise the promises through the door.

#### Scenario: A promise and its test

- **WHEN** the page is compared with `tests/contract/link-graph-promises.test.ts`
- **THEN** every numbered promise has a test group of the same number that takes its subject from the door

### Requirement: Operations of other modules come from the caller

A function of the module that reads through the rules, claims, notes or policy modules SHALL take the operations from a value its caller passes, typed by a narrow port. A synchronous consumer outside the module that needs the backlink index or the session scan SHALL take it the same way.

#### Scenario: One policy value

- **WHEN** a command passes the composed policy value to the doctor, the digest or the explorer
- **THEN** the pass reads the backlink index through that value and takes only types from the link graph door

### Requirement: A missing operation is refused by name

A value that is missing or lacks a member a function reads SHALL be refused with a `TypeError` that names the member, before anything is read or written. No fallback SHALL turn a missing member into an empty or default result.

#### Scenario: A member is missing

- **WHEN** the backlink index, the mention scan, the concept cluster, the map audit, the session scan, the orphan repair, the holdout gate, the hub stager, the repair candidates, the doctor, the digest, the explorer, the stale dependency audit or the backlink resource receives a policy value without one member it reads
- **THEN** it throws a `TypeError` naming that member and the vault is not read

#### Scenario: A repair that creates missing targets

- **WHEN** a confirmed repair run is asked to create missing targets and the caller passes no scaffold operation
- **THEN** the run is refused by name before any page is written

### Requirement: Existing registrations call the door on demand

All eleven link graph commands and five MCP tools SHALL use the door for link graph operations. Open Second Brain SHALL preserve registration order, schemas, profiles, writer membership, visibility, output and error behavior, apart from the one difference stated below. Startup, hooks and unrelated dispatch SHALL acquire no new eager graph implementation dependency. Persisted bytes and supported upgrades SHALL remain compatible.

#### Scenario: A route reaches the graph

- **WHEN** the command manifest and MCP table are composed and each owned route is exercised
- **THEN** every route occurs once at its existing position and reaches the door with the same caller scope, guards and result as before

#### Scenario: An unrelated request

- **WHEN** the entries start or an unrelated tool sharing a handler file runs
- **THEN** the graph door is not loaded as a consequence of registration or that unrelated request

#### Scenario: Compatibility checks

- **WHEN** the surface, startup, golden store and released upgrade suites run
- **THEN** they pass without changes to snapshots, fixtures or exclusions

### Requirement: Backlinks preserve identity and visibility

The index SHALL resolve aliases to canonical targets, omit self references and deduplicate by source, canonical target, anchor and block. Hidden sources SHALL contribute neither links nor parse failures. Withheld private log entries SHALL contribute no links. A concept cluster SHALL pass the requested scope to both readers, and its options SHALL require `nowMs`, which it stamps at whole-second precision.

#### Scenario: Two spellings and two headings

- **WHEN** a visible source links by alias and canonical spelling to the same heading and to a second heading
- **THEN** there are two references, with distinct anchors and the first surviving spelling's alias information

#### Scenario: A restricted view

- **WHEN** a cluster with mentions and its backlink index are read with an excluded owner and private log entries withheld
- **THEN** their results exclude those references and the hidden owner's mentions and failures, and the cluster timestamp matches the supplied instant

### Requirement: Normalization changes only a uniquely resolved path

Normalization SHALL accept the known paths as an array or as an index value built once by `buildWikilinkIndex`, and an array SHALL build a call-local index. It SHALL preserve aliases, heading and block suffixes, code regions, embeds and unknown targets. It SHALL leave ambiguous targets unchanged and report each ambiguous spelling once in sorted order. Preserve mode SHALL return identical content with zero changes.

#### Scenario: Colliding basenames

- **WHEN** full mode sees one unique short target, a repeated ambiguous basename and a link inside code
- **THEN** only the unique target expands, its decorations remain and the ambiguity list contains the basename once

#### Scenario: Short mode

- **WHEN** two paths share a basename but differ in the next segment
- **THEN** shortening a unique full path keeps enough trailing segments to identify it

### Requirement: Graph measurements follow the index revision

The graph SHALL ignore self links and unknown endpoints, count distinct directed neighbors per direction and count each undirected pair once. Repeated reads of one open index at one revision SHALL reuse the same snapshot. The first read after a revision change SHALL rebuild it, and closing the store SHALL release the snapshot, after which further work SHALL fail.

#### Scenario: Repeated and reciprocal edges

- **WHEN** two indexed documents link in both directions with duplicates, a loop and a missing endpoint
- **THEN** each has one backlink and one outlink, there is one undirected edge and an isolated document contributes only to the document count

#### Scenario: Revision change

- **WHEN** a second read precedes an index revision bump and a third follows it
- **THEN** the first two snapshots are identical by reference and the third reflects the new revision and graph

### Requirement: Mention mining protects private input and bounds writes

Mining SHALL use the supplied home, vault and time, through a handle that `openSessionMining({ vault, home })` returns and that its host closes. It SHALL withhold a private turn, refuse secret-shaped candidates and abbreviate the supplied home prefix before persisting a path mined from prose. It SHALL deduplicate by family, key and session across turns and readable ledger seeds. It SHALL count excess keys beyond 512 per session and leave failed appends retryable.

#### Scenario: Repeated import and dry run

- **WHEN** a turn is forecast, imported in a fresh run and imported again from a fresh run with a readable ledger
- **THEN** the forecast writes nothing, the admitted keys are appended once and the repeat counts duplicates

#### Scenario: Sensitive input and limits

- **WHEN** separate turns contain a private region, a secret-shaped candidate, a path in prose under a custom home and more than 512 distinct admitted keys for one session
- **THEN** no private text or secret is persisted, the path uses its abbreviated form and additional new keys count as overflow

#### Scenario: Tokens in code

- **WHEN** a turn names a path inside a code span or a fenced block
- **THEN** its key keeps the spelling of the turn

### Requirement: Repairs require evidence and confirmation

Both repair operations SHALL default to dry runs and reject an incorrect apply phrase before writes. The repair command SHALL withhold application when any proposed holdout fails resolution or hydration. Orphan repair SHALL refuse incomplete reads and preserve the observation when detaching a reference. Both the session id collection and the orphan repair SHALL take a required observation instant. Each lane SHALL default to at most 25 repairs per run.

#### Scenario: Store-only lifecycle evidence

- **WHEN** the only record of a captured session is a lifecycle event on the supplied observation instant's UTC day
- **THEN** the session is known to both the diagnostic check and the repair scan, and its reference stays attached

#### Scenario: Refusal leaves the vault intact

- **WHEN** a dry run, an unconfirmed apply, a failing graph holdout or an incomplete session scan occurs
- **THEN** no repair is written and the caller receives the corresponding plan or refusal

#### Scenario: Confirmed detach

- **WHEN** 26 proven dangling references are submitted for confirmed repair with default limits
- **THEN** 25 are detached, their observation bodies survive and the remaining reference is reported as skipped by the cap

#### Scenario: Stub notes and the limit

- **WHEN** a confirmed repair run also asks to create the missing targets
- **THEN** the limit counts the links it adds and not the stub notes it creates

### Requirement: State follows its owner

Graph snapshots, suffix indexes and mining state SHALL belong to their store or run. Different stores and vaults SHALL remain independent in one process. Closing each handle SHALL release its state, tolerate another close and reject subsequent work. The suffix index SHALL be a value its caller owns with no module-level memo, so no module-level collection SHALL remain.

#### Scenario: Two vaults in one process

- **WHEN** two temporary vaults with matching paths, session ids and revision numbers interleave reads, mining and a revision change in only one store
- **THEN** each vault sees only its own links, path choices, budget and mentions, and the unchanged store reuses its snapshot

#### Scenario: Cleanup

- **WHEN** a handle closes twice and another operation is attempted
- **THEN** both closes succeed, the operation fails and a separate live handle continues to work

### Requirement: The one stated difference in error behavior

`brain_bridges accept` SHALL answer `INVALID_PARAMS` for the Windows drive-relative note path refusal of the paths context, which the command reports with exit 1.

#### Scenario: A drive-relative accept on Windows

- **WHEN** `brain_bridges accept` names a drive-relative source or target such as `C:note.md` on Windows
- **THEN** the tool answers `INVALID_PARAMS` with the paths context refusal and the command exits 1

### Requirement: Doors at a demand point load at execution

A handler SHALL load the link graph door, and the door of any other module whose operations it passes on, only at execution and within the figure its route test pins. No route, hook or entry SHALL load more files than before the declaration, with the one exception of `brain orphan-repair`, which SHALL load at most four more.

#### Scenario: An owned route

- **WHEN** an owned command or tool runs in a fresh process
- **THEN** its traced files stay within the pinned figure, and a command that performs a graph operation has loaded the opener of the link graph handle

#### Scenario: The one accepted growth

- **WHEN** `brain orphan-repair` runs in a fresh process
- **THEN** it loads at most 358 files, against 354 before the declaration

### Requirement: The search store holds values per open index

`slot(key, create)` SHALL return the value held under the key for that open store, creating it on first use. `close()` SHALL close every slot value in insertion order before the database and SHALL close the database even when a slot value fails. A repeated close SHALL do nothing and a slot request after close SHALL throw.

#### Scenario: Slot lifetime

- **WHEN** two slot values are created on one open store, one key is requested twice and the store closes twice
- **THEN** the second request returns the first value, both values close in insertion order while the database is still open, the repeated close does nothing and a later slot request throws `store is closed`

### Requirement: Hub thresholds read settings through the caller's port

The hub thresholds SHALL read the configuration through the settings port the caller passes. Every failure of the configuration read SHALL fall back to the shipped defaults, as before the port existed. A closed policy handle and a port that lacks a member SHALL be refused before the read and SHALL never answer the defaults.

#### Scenario: Settings that cannot be read

- **WHEN** the hub thresholds are resolved over an invalid settings file and over a settings read that fails with any other error through an open settings port, then through the members of a closed policy handle, and then through a port that lacks a member
- **THEN** the first two answer the shipped defaults, the third throws the closed handle's error and the fourth throws a refusal naming the missing member

### Requirement: A bridge accept keeps its own refusals

Accepting a bridge SHALL take its scope and claims operations from the caller through the accept port and SHALL refuse a port with a missing member before any read or write. Every refusal that is not a policy or claims decision SHALL stay inside the operation: the vault identity guard, a path outside the vault through a link or not, and a missing endpoint.

#### Scenario: A refusal the caller cannot skip

- **WHEN** an accept names a target linked out of the vault, an accept port lacks one of its operations, or the schema pack composed by the command, the tool or the test helper forbids the link
- **THEN** each accept refuses, the link refusal reads `link constraint violation`, the tool answers `INVALID_PARAMS`, the command exits 1, and the source note is byte-identical

### Requirement: A session scan takes its snapshot and instant

The session id collection SHALL take the caller's log snapshot and observation instant, both required. It SHALL refuse an instant that is not a finite number before any surface is read, and its store-only lifecycle read SHALL end on the instant's UTC day, inclusive.

#### Scenario: The instant of a session scan

- **WHEN** the session ids of a store-only vault are collected with no log entries at an instant on the day of one lifecycle event and before the day of another, and then with an instant that is not a finite number
- **THEN** the first collection knows only the session of that day and the second throws before reading any surface

### Requirement: The link graph handle has a snapshot group

The handle `openLinkGraph()` returns SHALL have the group `snapshot`, with the members `getGraphSnapshot` and `degreeForPath`, each the identical binding its file declares. The synchronous stages of `core/search` SHALL take the members they read from their caller, and `planRead` and `searchReadOperations` SHALL load the group through the door at the point of use. The two recorded edges from `src/core/search/graph-prepass.ts` and `src/core/search/result-filters.ts` SHALL leave the baseline.

#### Scenario: The group is loaded

- **WHEN** the group `snapshot` resolves
- **THEN** it holds the two members and loads only the files pinned for it

#### Scenario: The recorded edges

- **WHEN** the baseline of the search files is read after part 1
- **THEN** it holds no edge to a file of the link graph
