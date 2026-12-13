# Spec Delta

## Purpose

Open Second Brain keeps imports of declared modules at their doors. Forwarding paths left by relocations and compatibility exports are removed or named with a reason and an end condition, without a change in behaviour.

## ADDED Requirements

### Requirement: Imports of declared modules go through their doors

For every path of the sweep's scope list, an outside statement that the door can serve SHALL import the door, not the shim, inner file or named forwarder. A statement SHALL keep its old import only for a recorded reason: a test edge to an inner file recorded in the baseline, a form the door cannot serve, a declaration that would have to change, a direction fault, a withheld name, a door that loads more, or a cycle.

#### Scenario: A servable import comes back

- **WHEN** a change adds a source import of an inner kernel file whose names the door forwards
- **THEN** the door preview lists the statement for retargeting and the boundary gate rejects the new edge

#### Scenario: The default clock stays where it was

- **WHEN** an existing caller imports `isoSecond` through its old path
- **THEN** the call still uses the current instant and the paths door still withholds the name

### Requirement: Candidates outside the scope list stay as they are

The sweep SHALL act only on the paths of its scope list, which it records once from the first preview on the merged base. A candidate outside the scope list SHALL keep every import it had on the merged base.

#### Scenario: A path outside the scope list

- **WHEN** the preview lists a candidate that the scope list does not name
- **THEN** its importer list equals the one of the merged base

### Requirement: A drained forwarding path is removed

A shim or pure forwarder of the scope list, and a forwarded name of a mixed forwarder, SHALL be removed once no source, test, script, hook or plugin imports it on the merged base, no open pull request imports it in its merge result, and no live document names it apart from a recorded dated measurement. Its records, catalogue groups, inventory rows and register row SHALL go with it.

#### Scenario: A dormant shim

- **WHEN** a serving or migration shim has no importer in either graph list
- **THEN** it is removed together with its `shim` line and records, and restoring it fails the boundary gate

#### Scenario: A catalogue group of a removed file

- **WHEN** a catalogue group claims only a flat-root shim that was removed
- **THEN** the catalogue check fails until the group is removed from both catalogue forms

#### Scenario: A drained name of a mixed forwarder

- **WHEN** no statement requests a name that a mixed forwarder exports from the door
- **THEN** the export of that name is deleted, the name leaves its row of `docs/modules/core/store-remainder.md`, and the file keeps its other exports

#### Scenario: An open pull request still imports the path

- **WHEN** the merge result of an open pull request imports a drained path
- **THEN** the path stays with the reason `open-change` and the number of that pull request

### Requirement: Removals land after every rewrite that drained them

A removal SHALL land in a later pull request than every rewrite that drained the path or name. That pull request SHALL take its removal set from the merged base before any edit and SHALL retarget no importer of a shim or forwarder.

#### Scenario: A path drained in the removal part

- **WHEN** the last importer of a path would be retargeted in the pull request that removes paths
- **THEN** the path is missing from the removal set taken from the merged base, and it stays

### Requirement: A retained forwarding path is named and dated

Every shim and forwarder of the scope list that stays SHALL have exactly one row in the register `docs/modules/forwarding-paths.md`, and inner files SHALL have none. A row SHALL record the path, its kind, every reason that keeps an importer with its count, the importer count across both graph lists, the details its reasons need, the date it was recorded and its end condition. Acceptance SHALL fail for a retained path of the scope list without a row.

#### Scenario: Withheld names keep a shim

- **WHEN** every remaining importer of the time shim requests a default-clock function
- **THEN** the shim stays, and its row gives `withheld` with the importer count, the names, the date and the end condition

#### Scenario: Two reasons

- **WHEN** a retained path keeps one importer for `form` and the others for `withheld`
- **THEN** its row lists both reasons, each with its count, and the counts add up to the importer count

#### Scenario: A missing row

- **WHEN** a retained path of the scope list has no row
- **THEN** the completeness check of the acceptance fails

### Requirement: The register is checked against the tree

A test SHALL fail for a register row whose path is gone or forwards nothing, whose kind, counts or reasons differ from the tree, whose reason is unknown or whose end condition is missing.

#### Scenario: A stale row

- **WHEN** a row names a removed path or gives an importer count that differs from the tree
- **THEN** the register test fails

### Requirement: The sweep preserves behaviour

The sweep SHALL leave unchanged, relative to the merged base: the command line, MCP and plugin surfaces, stored bytes and upgrades from released stores.

#### Scenario: A compatible tree

- **WHEN** the surface, golden, released-store, start-up and load-trace suites run on the swept tree
- **THEN** they pass with the base snapshots, fixtures and exclusions, and two bundle builds are byte-identical

### Requirement: The sweep loads only the doors it names

Start-up loading and the OpenClaw reach SHALL change only by files of the declared modules whose doors a retargeted statement names, by the external targets `node:fs`, `node:path` and `node:crypto`, and by forwarding paths that no statement loads any more. No other file, external target or `node:child_process` caller SHALL be added.

#### Scenario: A door that would load more

- **WHEN** a retarget would add a file outside declared modules or another external target to what start-up or the OpenClaw entry loads
- **THEN** the statement keeps its old import with the reason `load`, and the reach comparison against the merged base stays within the allowed additions
