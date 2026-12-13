# Spec Delta

## Purpose

The planned modules of Open Second Brain form no import cycle beyond named, dated exceptions. The cuts keep the planned order, portable code receives its host inputs explicitly, and observable behaviour is unchanged.

## ADDED Requirements

### Requirement: Completed owners hold no closing edge

Verification SHALL reject every closing edge and every file-level cycle proposal whose importing file belongs to an owner whose cuts are complete, unless a named exception covers it. A closing edge is an import from an earlier to a later planned module whose target reaches the importer through imports that follow the planned order. Verification SHALL check listed and unlisted proposals alike and SHALL NOT depend on the listed total.

#### Scenario: A kernel file imports a rules file

- **WHEN** a change adds a type-only import from a file of `core/paths` to a file of `core/rules` that imports that same `core/paths` file
- **THEN** verification fails and names the importing file and the target, even when the same change removes other listed entries

#### Scenario: An import that follows the order turns another import closing

- **WHEN** a change adds an import that follows the planned order and thereby makes an existing import of a completed owner closing
- **THEN** verification fails and names that existing import

### Requirement: Residual cycles of completed owners are cut

Verification SHALL remove every closing edge and every exception edge from the graph and SHALL reject each module cycle that remains whose lowest module is a completed owner. On the graph without every closing edge, verification SHALL reject a proposal of a completed owner that the exception edges alone hold, unless it is recorded as held by a relocation shim exception.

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

Every proposal of the cycle report that the cut list does not hold SHALL be an exception, a proposal recorded as held by a relocation shim exception, or a proposal recorded as unlisted when the permanent assertion was first written. Verification SHALL fail on a recorded held or unlisted proposal that is no longer one.

#### Scenario: A new import is held by a shim

- **WHEN** a change adds an import against the order that is a proposal only while a relocation shim exception exists
- **THEN** verification fails because no record names that held proposal

#### Scenario: A new unlisted proposal

- **WHEN** a change adds an import that becomes a proposal and the cut list does not hold it
- **THEN** verification fails and names the import

### Requirement: Cycle exceptions only shrink

Verification SHALL fail on an exception that is no longer an edge or no longer a proposal. After an exception is first recorded, the list SHALL only shrink. A storage exception SHALL be an entry of the cut list unless it was recorded as unlisted when the permanent assertion was first written, so that the cut list gate, which rejects an entry its base does not hold, rejects an added one. A relocation MAY record the forwarding edge of a shim it creates.

#### Scenario: A shim is removed

- **WHEN** the last importer of a dormant upward shim is gone and the shim is removed under R3
- **THEN** the same change removes its exception, and the proposals it held stop being proposals

#### Scenario: A storage import of the machine module is cut

- **WHEN** a later change removes a storage import of `core/machine` that an exception names
- **THEN** verification fails until that exception is removed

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
