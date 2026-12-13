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

### Requirement: The lane ends with no cycle beyond named exceptions

Once every owner is complete, the proposals of the cycle report SHALL be only the named exceptions and the proposals that relocation shim exceptions hold. With the exception edges removed, the graph SHALL have no module cycle and no file cycle in any edge set. Every unit cycle of that graph SHALL lie inside one planned module.

#### Scenario: A cycle ends

- **WHEN** the last closing edge of a cycle is cut
- **THEN** the other entries of that cycle stop being proposals, and the update removes them from the cut list without adding any line

#### Scenario: Two units of one planned module import each other

- **WHEN** two units that feed the same planned module still import each other at the end of the lane
- **THEN** verification accepts the unit cycle because it lies inside one planned module

### Requirement: Cuts follow the planned order

Each cut SHALL either remove the import, move the shared fact to the importing module or to an earlier module, or hand the importing module a result or an operation named for its subject. A cut SHALL add no import against the planned order, no closing edge, no direction fault, no baseline entry, no new flat-root file and no file relocation.

#### Scenario: An extracted fact lands too high

- **WHEN** a shared type moves into a module later than its importer
- **THEN** verification fails on the new import against the order

### Requirement: The planned order and ownership stay stable

The order of catalogue rows SHALL stay unchanged while cycles are cut. An ownership correction SHALL concern a flat-root file only, SHALL record its evidence in both catalogue forms and SHALL add no closing edge under either mapping.

#### Scenario: Catalogue rows are reordered

- **WHEN** a change swaps two catalogue rows so that listed entries stop being proposals
- **THEN** verification fails on the imports that the new order turns into closing edges

#### Scenario: A flat-root file is reassigned

- **WHEN** an ownership correction assigns a flat-root file to another planned module
- **THEN** both catalogue forms record it with evidence, the catalogue checks pass and no closing edge appears

### Requirement: Portable code receives host inputs explicitly

When a cut removes an import of a host module from portable code, the value SHALL arrive as a required input supplied by host or entry code, and an effect SHALL arrive as an interface named for its subject. No portable path SHALL fall back to reading the process environment, the home directory or another process-global value. Settings SHALL resolve as before, including environment overrides.

#### Scenario: Settings arrive resolved

- **WHEN** a command or tool runs an operation that formerly read the configuration file itself
- **THEN** the entry resolves the configuration, and the operation sees the same agent, device, directories and setting values as before, environment overrides included

### Requirement: Missing host inputs fail safely

A portable operation called without a required host input SHALL fail before any write or effect. Owner protection, liveness probes and detached launches SHALL behave as before on every supported platform.

#### Scenario: An input is missing

- **WHEN** a caller invokes a portable operation without a required host input
- **THEN** the operation refuses before any write, and no fallback reads the process environment

#### Scenario: Owner protection is supplied

- **WHEN** a portable operation that protected a path for its owner runs after the cut
- **THEN** the supplied protection runs at the same point with the same warning behaviour, and the operation cannot run without it

### Requirement: Cycle exceptions are named and dated

Every exception SHALL name its importing file, its target, its kind, the date it was recorded and the condition that ends it. Its kind SHALL be either the forwarding edge of a validated relocation shim whose target is a later module, or an import from the storage row to `core/machine`.

#### Scenario: A new storage import of the machine module

- **WHEN** a change adds an import from a storage file to a file of `core/machine`
- **THEN** verification fails because no exception names it

### Requirement: Cycle exceptions only shrink

Verification SHALL fail on an exception that is no longer an edge or no longer a proposal. After an exception is first recorded, the list SHALL only shrink. A relocation MAY record the forwarding edge of a shim it creates.

#### Scenario: A shim is removed

- **WHEN** the last importer of a dormant upward shim is gone and the shim is removed under R3
- **THEN** the same change removes its exception, and the proposals it held stop being proposals

#### Scenario: A storage import of the machine module is cut

- **WHEN** a later change removes a storage import of `core/machine` that an exception names
- **THEN** verification fails until that exception is removed

### Requirement: Cutting cycles preserves behaviour

The command line, MCP and plugin surfaces, start-up, lazy loading demand points, stored bytes and upgrades from supported releases SHALL remain compatible while cycles are cut.

#### Scenario: A lazy load is turned around

- **WHEN** a lazily loaded module stops loading its caller and receives the operation from it
- **THEN** fresh-process traces load the same modules at the same demand points, and the start-up smoke passes

#### Scenario: A compatible tree

- **WHEN** the surface, start-up, golden store and released upgrade suites run after a cut
- **THEN** they pass with the original snapshots, exclusions, golden data and upgrade expectations
