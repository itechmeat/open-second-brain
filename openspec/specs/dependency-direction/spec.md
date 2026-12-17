# dependency-direction Specification

## Purpose

The planned modules of Open Second Brain form no import cycle beyond named, dated exceptions, and the files planned for `core/search` form none among themselves. The cuts keep the planned order, portable code receives its host inputs explicitly, and observable behaviour, search ranking included, is unchanged.

## Requirements

### Requirement: Completed owners hold no closing edge

Verification SHALL reject every closing edge and every file-level cycle proposal whose importing file belongs to an owner whose cuts are complete, unless a named exception covers it. A closing edge is an import from an earlier to a later planned module whose target reaches the importer through imports that follow the planned order. Verification SHALL check listed and unlisted proposals alike and SHALL NOT depend on the listed total.

#### Scenario: A kernel file imports a rules file

- **WHEN** a change adds a type-only import from a file of `core/paths` to a file of `core/rules` that imports that same `core/paths` file
- **THEN** verification fails and names the importing file and the target, even when the same change removes other listed entries

#### Scenario: An import that follows the order turns another import closing

- **WHEN** a change adds an import that follows the planned order and thereby makes an existing import of a completed owner closing
- **THEN** verification fails and names that existing import

### Requirement: Residual cycles of completed owners are cut

Verification SHALL remove every closing edge and every exception edge from the graph and SHALL reject each module cycle that remains whose lowest module is a completed owner. On the graph without every closing edge that is not an exception, verification SHALL reject a proposal of a completed owner that stops being one once the exception edges are removed as well, unless it is recorded as held by a relocation shim exception.

#### Scenario: Two upward edges close a cycle together

- **WHEN** two imports against the order, neither of them closing, form a cycle with imports that follow the order, and the lowest module of that cycle is a completed owner
- **THEN** verification fails and names the edges of that module in the cycle

#### Scenario: A storage exception holds an edge of a completed owner

- **WHEN** an import of a completed owner stays a proposal only because an exception from the storage row to `core/machine` keeps its cycle alive
- **THEN** verification fails and names that import

### Requirement: The lane ends with no cycle beyond named exceptions

Once every owner is complete, the proposals of the cycle report SHALL be only the named exceptions and the proposals that relocation shim exceptions hold. With the exception edges removed, the graph SHALL have no module cycle and no file cycle in any edge set, type-only edges included. Every unit cycle of that graph SHALL lie inside one planned module.

#### Scenario: A cycle ends

- **WHEN** the last closing edge of a cycle is cut
- **THEN** the other entries of that cycle stop being proposals, and the update removes them from the cut list without adding any line

#### Scenario: Two units of one planned module import each other

- **WHEN** two units that feed the same planned module still import each other at the end of the lane
- **THEN** verification accepts the unit cycle because it lies inside one planned module

#### Scenario: A type-only back reference keeps a file cycle

- **WHEN** two files import each other and one of the two imports is type-only
- **THEN** the final form of verification fails on that file cycle

### Requirement: Cuts follow the planned order

Each cut SHALL either remove the import, move the shared fact to the importing module or to an earlier module, or hand the importing module a result or an operation named for its subject. A cut SHALL add no import against the planned order, no closing edge, no proposal, no direction fault, no baseline entry, no `exceptions` entry of a module declaration, no new flat-root file and no file relocation.

#### Scenario: An extracted fact lands too high

- **WHEN** a shared type moves into a module later than its importer
- **THEN** verification fails on the new import against the order

### Requirement: The planned order and ownership stay stable

The relative order of the catalogue rows SHALL stay as it was when the permanent assertion was first written, while cycles are cut. The storage row SHALL be identified by its layer, not by its name. An ownership correction SHALL concern a flat-root file only, SHALL record its evidence in both catalogue forms and SHALL add no closing edge under either mapping.

#### Scenario: Catalogue rows are reordered

- **WHEN** a change swaps two catalogue rows, whether or not an import runs between them
- **THEN** verification fails and names the rows whose relative order changed

#### Scenario: The storage row is renamed

- **WHEN** the storage row takes a new working name at the same position
- **THEN** verification still finds the storage row by its layer and checks its exceptions

#### Scenario: A flat-root file is reassigned

- **WHEN** an ownership correction assigns a flat-root file to another planned module
- **THEN** both catalogue forms record it with evidence, the catalogue checks pass and no closing edge appears

### Requirement: Portable code receives host inputs explicitly

When a cut removes an import of a host module from portable code, the value SHALL arrive as a required input supplied by host or entry code, and an effect SHALL arrive as an interface named for its subject. No portable path SHALL fall back to reading the process environment, the home directory or another process-global value. Settings SHALL resolve as before, including environment overrides.

#### Scenario: Settings arrive resolved

- **WHEN** a command or tool runs an operation that formerly read the configuration file itself
- **THEN** the entry resolves the configuration, and the operation sees the same agent, device, directories and setting values as before, environment overrides included

#### Scenario: A host resolver leaves a portable module

- **WHEN** a function that reads the environment or the configuration file moves out of a portable module into host code
- **THEN** every portable caller receives the resolved value as a required input and imports no host module

### Requirement: Missing host inputs fail safely

A portable operation called without a required host input SHALL fail before any write or effect. Owner protection, liveness probes and detached launches SHALL behave as before on every supported platform.

#### Scenario: An input is missing

- **WHEN** a caller invokes a portable operation without a required host input
- **THEN** the operation refuses before any write, and no fallback reads the process environment

#### Scenario: Owner protection is supplied

- **WHEN** a portable operation that protected a path for its owner runs after the cut
- **THEN** the supplied protection runs at the same point with the same warning behaviour, and the operation cannot run without it

### Requirement: Cycle exceptions are named and dated

Every exception SHALL name its importing file, its target, its kind, the date it was recorded and one condition that ends it from a closed list. Its kind SHALL be either the forwarding edge of a validated relocation shim whose target is a later module, or an import from the storage row to `core/machine`. Every import from the storage row to `core/machine` SHALL be an exception from the first pull request of the lane on.

#### Scenario: A new storage import of the machine module

- **WHEN** a change adds an import from a storage file to a file of `core/machine`
- **THEN** verification fails because no exception names it

#### Scenario: An end condition outside the list

- **WHEN** an exception names an end condition that is not on the closed list
- **THEN** verification fails and names the exception

### Requirement: Proposals outside the cut list are recorded

Every proposal of the cycle report that the cut list does not hold SHALL be an exception, a proposal recorded as held by a relocation shim exception, or a proposal recorded as unlisted when the permanent assertion was first written or when the shim that held it was removed. Held and unlisted proposals SHALL be recorded by level, importing file and target, the identity the cut list gives a proposal. Verification SHALL fail on a recorded held or unlisted proposal that is no longer one.

#### Scenario: A new import is held by a shim

- **WHEN** a change adds an import against the order that is a proposal only while a relocation shim exception exists
- **THEN** verification fails because no record names that held proposal

#### Scenario: A recorded pair becomes a proposal at its second level

- **WHEN** a change makes a pair recorded as held or unlisted at one level a proposal at the other level as well
- **THEN** verification fails because no record names that level

#### Scenario: A new unlisted proposal

- **WHEN** a change adds an import that becomes a proposal and the cut list does not hold it
- **THEN** verification fails and names the import

### Requirement: Cycle exceptions only shrink

Verification SHALL fail on an exception that is no longer an edge or no longer a proposal. After an exception is first recorded, the list SHALL only shrink. A relocation MAY record the forwarding edge of a shim it creates.

#### Scenario: A shim is removed

- **WHEN** the last importer of a dormant upward shim is gone and the shim is removed under R3
- **THEN** the same change removes its exception, and the proposals it held stop being held proposals

#### Scenario: A shim is removed before the owners that keep its held proposals are complete

- **WHEN** a shim is removed while closing edges of owners not yet complete keep a pair it held a proposal
- **THEN** the same change removes that pair from the held records, the cut list keeps it when it lists it, the unlisted records take it otherwise, and verification fails on it once it is no longer a proposal

#### Scenario: A storage import of the machine module is cut

- **WHEN** a later change removes a storage import of `core/machine` that an exception names
- **THEN** verification fails until that exception is removed

### Requirement: The cut list holds the storage exceptions it lists

A storage exception SHALL be an entry of the cut list unless it was recorded as unlisted when the permanent assertion was first written, so that the cut list gate, which rejects an entry its base does not hold, rejects an added one. For storage exceptions recorded as unlisted and for shim exceptions, shrinking is a review rule: verification does not compare the list with its base.

#### Scenario: An added storage exception

- **WHEN** a change adds a storage import of `core/machine` and names it as an exception without a cut list entry
- **THEN** verification fails, and adding the cut list entry makes the cut list gate fail instead

### Requirement: Cutting cycles preserves behaviour

The command line, MCP and plugin surfaces, start-up, lazy loading demand points, stored bytes and upgrades from supported releases SHALL remain compatible while cycles are cut.

#### Scenario: A lazy load is turned around

- **WHEN** a lazily loaded module stops loading its caller and receives the operation from it
- **THEN** fresh-process traces load the same modules at the same demand points, and the start-up smoke passes

#### Scenario: A compatible tree

- **WHEN** the surface, start-up, golden store and released upgrade suites run after a cut
- **THEN** they pass with the original snapshots, exclusions, golden data and upgrade expectations

### Requirement: Planned search files form no import cycle among themselves

Verification SHALL reject every strongly connected component of more than one file among the files the module catalogue assigns to `core/search`, over the import edges between those files of every kind: value, dynamic and type-only, including `import("x").T` in type position. Verification SHALL name the member files and the edges of the component that have no value kind. Verification SHALL fail when it finds fewer files or fewer edges among them than its floors.

#### Scenario: A type-only back reference closes a loop

- **WHEN** a change appends `export type {} from "./search.ts";` to `src/core/search/feedback.ts`
- **THEN** verification fails and names `src/core/search/feedback.ts` and `src/core/search/search.ts`, although no run-time cycle exists

#### Scenario: A lazy back reference returns

- **WHEN** a change adds a lazy import of `src/core/search/self-heal.ts` to `src/core/search/indexer.ts`
- **THEN** verification fails and names both files, the permanent assertion fails on a file-level proposal of a completed owner, and the cycle report shows one more unlisted proposal

#### Scenario: The input is lost

- **WHEN** the catalogue row or the graph yields fewer files or edges than the floors
- **THEN** verification fails instead of reporting no cycle

### Requirement: Search cuts keep search behaviour identical

The cuts inside `core/search` SHALL keep byte-identical the ordered path and score results over the committed benchmark corpus, the recall benchmark figures, the recorded recall-feedback event and the learned weights folded from it, the index status and upgrade decisions, and the decision whether a search starts the background build.

#### Scenario: The pinned score window

- **WHEN** the search cuts are in place
- **THEN** `tests/core/search/score-stability.test.ts` and `tests/core/search/recall-benchmark.test.ts` pass with their pinned values unchanged

#### Scenario: A recall-feedback verdict

- **WHEN** a verdict is captured for a judged result
- **THEN** the event, its contributions and the folded weights equal those of the old implementation for the same vault, query, reach and clock

### Requirement: Search cuts keep names and type-only edges

The cuts inside `core/search` SHALL keep every exported name of `src/core/search/index.ts` and `src/core/search/self-heal.ts`. A type-only edge inside the search cycle that lies on no cycle once the dynamic edges are cut SHALL NOT be cut.

#### Scenario: An importer of the self-heal file

- **WHEN** a file imports `openReadWithUpgrade` or `planIndexRepair` from `src/core/search/self-heal.ts`
- **THEN** the import resolves and behaves as before

#### Scenario: The type-only edges of the search cycle

- **WHEN** the three dynamic back references inside `core/search` are cut
- **THEN** the planned search files hold no cycle in any edge set, and the type-only imports of `src/core/search/pipeline/assemble.ts` and `src/core/search/pipeline/outcome.ts` are unchanged

### Requirement: Search cuts keep lazy demand points

Every lazy demand point of the search cuts SHALL stay at the same call site, as a lazy load or as a call of a host-supplied operation that loads its module lazily when first called, and SHALL load no module earlier than before. Fresh-process traces SHALL show the same modules at the same demand points, apart from the new search files that load through a re-export and the modules a lazy load no longer needs.

#### Scenario: A lazy load becomes a host-supplied operation

- **WHEN** a search file calls a host-supplied operation where it loaded a module lazily before
- **THEN** the operation loads that module only when first called, and fresh-process traces show it loaded at the same demand point as before

### Requirement: Searches receive the reindex-start input from entry code

Every search that may start the background build SHALL receive the reindex-start input as a required search option. Each portable caller of such a search SHALL forward the input from its own caller, up to the host or entry code that builds it.

#### Scenario: A portable caller runs a search

- **WHEN** a portable operation runs a search that may start the background build
- **THEN** it passes the input it received from its caller and imports no host module to build one

### Requirement: The background build receives the child configuration from host code

A search file SHALL NOT read process state or load the search index file to learn the configuration that a started reindex child resolves. It SHALL receive that resolution as a required member of the reindex-start input that host code supplies. A missing member SHALL fail before any start. There SHALL be no default that reads process state and no catch that turns the absence into a skipped step.

#### Scenario: The member is missing

- **WHEN** a search reaches the background build with an input that lacks the child resolution
- **THEN** it fails before any child starts

#### Scenario: The child resolution throws

- **WHEN** the child resolution throws
- **THEN** the search builds the index itself, as it did before the cut

#### Scenario: Own overrides change the index shape

- **WHEN** the caller's own overrides give an index shape that the child would not resolve
- **THEN** no child starts and the search builds the index itself
