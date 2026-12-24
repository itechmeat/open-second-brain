# sessions-module Specification

## Purpose

The module of Open Second Brain that imports agent session logs: its door, its declared dependencies, the code that reaches it, and the promises it keeps for the vaults it imports into.

## Requirements

### Requirement: The unit is a declared host module

The directory `src/core/brain/sessions/` SHALL be the declared module `core/brain/sessions`, with layer `host` and tier 1. It SHALL hold its 16 existing source files, its door `index.ts` and its `module.json`. Its `allow` SHALL be exactly `core/paths`. Every other source file the module imports SHALL be listed exactly once in `exceptions`, with a nonempty condition of removal.

#### Scenario: The gate accepts the declaration

- **WHEN** the boundaries gate checks the tree against the base
- **THEN** it reports no finding, and the progress report counts five declared modules, of which this one has 34 exceptions

#### Scenario: An import that is not listed

- **WHEN** a file of the module imports a source file that is in no declared module and not in `exceptions`
- **THEN** the gate fails with a finding of rule M2 that names the importing file

#### Scenario: A dependency that is declared but not used

- **WHEN** `allow` names a module that no file of the module imports
- **THEN** the gate fails with a finding of rule M2

### Requirement: The door exports what other code uses

The door SHALL export by explicit name exactly the 17 values and 7 types of the inventory in the design: the names that outside source files which may ever use the door imported from the unit before it was declared. Each export SHALL be the original binding. Types SHALL be exported by whole `export type` statements. Names that only tests use, or only importers the plan keeps from the door, SHALL stay private.

#### Scenario: Public inventory

- **WHEN** a consumer imports the door
- **THEN** its value names and type names equal the inventory in the design, and nothing else is exported

#### Scenario: A name only kept-out importers use

- **WHEN** a name was imported before the declaration only by files planned into the module, by files the module reaches, or by files whose planned module may not import this one
- **THEN** the door does not export it

#### Scenario: A test helper stays private

- **WHEN** a caller requests `lineReaderRetainedBytes` from the door
- **THEN** the named import fails to type-check

### Requirement: Code reaches the module through its door or a recorded edge

The module's own command handler and every outside importer that meets the four conditions of the design SHALL import only the door. Every other outside importer SHALL keep only the inner imports recorded when the module was declared, and the design SHALL name for each the way its recorded edges end. A new import of an inner file from outside the module SHALL fail the gate. Declaring the module SHALL leave the list of cycle cuts unchanged.

#### Scenario: The import command

- **WHEN** `o2b brain import-session` runs
- **THEN** its handler reaches the module only through the door

#### Scenario: A new inner import

- **WHEN** an outside file that imported the door imports an inner file instead
- **THEN** the gate fails with a finding of rule D1 for that edge

#### Scenario: An importer the plan keeps from the door

- **WHEN** an outside file whose planned module may not import this module, or whose edge is a listed cut, imports the unit
- **THEN** it keeps its recorded inner edge, and the list of cycle cuts is identical to the base

### Requirement: Declaring the module loads nothing beyond doors and its declared dependency

Declaring the module and moving importers to its door SHALL add to no load point a file other than a door of a declared module or a file of a module that the declaration allows, among the files its static value imports load. No load point SHALL be added. A load point is the command-line entry, the MCP entry, the OpenClaw entry, a top-level hook file or the target of a dynamic import.

#### Scenario: Load points compared with the base

- **WHEN** the load-point listings of the design taken on the base and on the change are compared
- **THEN** every file a load point gains is a door of a declared module or a file of `core/paths`, and the comparison reports no finding

#### Scenario: A light importer moved to the door

- **WHEN** an importer whose move would load the import pipeline is pointed at the door
- **THEN** the comparison reports inner files of the module for at least one hook or entry

### Requirement: Timestamps come from an explicit instant

Every timestamp the module writes into a signal, the import ledger or a resume checkpoint SHALL come from an instant passed explicitly to the `core/paths` door. For every valid instant, the text SHALL be identical to the text written before.

#### Scenario: A pinned clock

- **WHEN** an applied import and a ledger record run with a pinned `now`
- **THEN** the stamps written are the whole-second and calendar-day forms of that instant, as before

### Requirement: A log's format is decided by its content

Unless the caller names a format, the module SHALL choose a session adapter from the head of a log, from a closed set of registered formats. A head that no adapter claims SHALL give no adapter. A named format SHALL select that registered adapter without reading the head, and a request for an unregistered format SHALL fail and name every registered format. No input SHALL fall back to a parser of another format.

#### Scenario: Each registered format

- **WHEN** the head of a minimal log of each registered format is read and detected
- **THEN** the adapter of that format is chosen, and the listed format choices are `auto` followed by exactly the registered formats

#### Scenario: An unknown format

- **WHEN** a log of no registered format is imported without a named format, or an unregistered format id is requested
- **THEN** the import fails with a session import error and writes nothing, and the lookup names every registered format

### Requirement: The detection head holds whole lines of a regular file

The detection head of a log SHALL contain only complete lines of a regular file. A missing path SHALL give an empty head, and so SHALL a directory or any other file that is not regular, without the module opening it for a read. A last line that ends at the end of the file without a newline SHALL count as complete.

#### Scenario: Non-regular paths

- **WHEN** the head of a directory or of a missing path is requested
- **THEN** it is empty

#### Scenario: A final line without a newline

- **WHEN** a log ends with a line and no newline
- **THEN** that line is part of the head

### Requirement: An import is idempotent and a dry run writes nothing

A second applied import of an unchanged log into the same vault SHALL create no signal and SHALL report each item of the first run as already present. A dry run SHALL leave every file of the vault byte-identical while reporting its counters.

#### Scenario: Import twice

- **WHEN** a log that yields signals is imported twice into one vault
- **THEN** the first run creates them, and the second creates none and reports them as deduplicated

#### Scenario: Dry run

- **WHEN** the same log is imported with a dry run into a fresh vault
- **THEN** the counters are reported and the vault's files are byte-identical to before

### Requirement: Discovery judges by content and writes nothing

Discovery SHALL report a log as outstanding until its import is recorded. After that it SHALL report the log as imported for as long as its bytes are unchanged, whatever its modification time. A log whose bytes change SHALL be outstanding again. Discovery itself SHALL write nothing, neither into the vault nor into the machine state that holds the vault's import ledger.

#### Scenario: Recorded, touched, changed

- **WHEN** a log is discovered, recorded as imported, touched with a new modification time and finally changed
- **THEN** it is outstanding, then not outstanding, still not outstanding after the touch, and outstanding after the change

#### Scenario: Discovery is read-only

- **WHEN** discovery runs against a vault
- **THEN** every file of the vault folder and every file of the machine state, the import ledger included, is byte-identical to before

### Requirement: Vaults do not affect each other

Operations of the module on one vault SHALL NOT change what the module reports for, or writes into, another vault in the same process.

#### Scenario: Two vaults in one process

- **WHEN** imports and ledger records run alternately against two temporary vaults with the same logs
- **THEN** each vault's signals and discovery result, which reads its ledger, reflect only the operations made on that vault

### Requirement: Surfaces and stored data stay as they were

Declaring the module SHALL NOT change any command, tool, profile, resource, plugin record, stored byte or supported upgrade of Open Second Brain.

#### Scenario: Compatibility evidence

- **WHEN** the surface snapshots, the startup smoke test, the store golden archive and the released-store upgrades are checked
- **THEN** each passes without a snapshot, fixture or exclusion being changed
