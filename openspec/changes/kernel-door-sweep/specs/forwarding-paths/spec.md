# Spec Delta

## Purpose

Open Second Brain keeps imports of declared modules at their doors. Forwarding paths left by relocations and compatibility exports are removed or named with a reason and an end condition, without a change in behaviour.

## ADDED Requirements

### Requirement: Imports of declared modules go through their doors

An outside statement that the door can serve SHALL NOT import a shim, inner file or named forwarder of a declared module. A statement SHALL keep such an import only for four reasons: the door withholds a requested name, the door cannot serve the form, the statement is a test edge to an inner file recorded in the baseline, or the change would close a cycle through the module.

#### Scenario: A servable import comes back

- **WHEN** a change adds a source import of an inner kernel file whose names the door forwards
- **THEN** the door preview lists the statement for retargeting and the boundary gate rejects the new edge

#### Scenario: The default clock stays where it was

- **WHEN** an existing caller imports `isoSecond` through its old path
- **THEN** the call still uses the current instant and the paths door still withholds the name

### Requirement: A drained forwarding path is removed

A shim, or a file that only re-exports from a declared door, SHALL be removed once three conditions hold: no source, test, script, hook or plugin imports it, no open pull request imports it, and no live document names it. Its records, catalogue groups and inventory rows SHALL go with it. The removal SHALL land in a later pull request than the rewrite that drained it.

#### Scenario: A dormant shim

- **WHEN** a serving or migration shim has no importer in either graph list
- **THEN** it is removed together with its `shim` line and records, and restoring it fails the boundary gate

#### Scenario: A catalogue group of a removed file

- **WHEN** a catalogue group claims only a flat-root shim that was removed
- **THEN** the catalogue check fails until the group is removed from both catalogue forms

#### Scenario: An open pull request still imports the path

- **WHEN** an open pull request imports a drained path
- **THEN** the path stays with the reason `open-change`

### Requirement: A retained forwarding path is named and dated

Every forwarding path in scope that stays SHALL have exactly one row in the register. The row SHALL record the path, its kind and one reason: `withheld`, `form`, `cycle` or `open-change`. It SHALL also record the importer count across both graph lists, the date the path was recorded and its end condition. Acceptance SHALL fail for a retained path without a row and for a row without a path.

#### Scenario: Withheld names keep a shim

- **WHEN** every remaining importer of the time shim requests a default-clock function
- **THEN** the shim stays, and its row gives `withheld`, the names, the importer count, the date and the end condition

#### Scenario: A row out of step

- **WHEN** a retained path has no row, or a row names a removed path
- **THEN** acceptance fails

### Requirement: The sweep preserves behaviour

The sweep SHALL leave unchanged, relative to the merged base: the command line, MCP and plugin surfaces, stored bytes, upgrades from released stores, start-up loading, and the OpenClaw reach and bundle inventories.

#### Scenario: A compatible tree

- **WHEN** the surface, golden, released-store, start-up and load-trace suites run on the swept tree
- **THEN** they pass with the base snapshots, fixtures and exclusions, and two bundle builds are byte-identical
