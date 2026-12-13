# Spec Delta

## Purpose

Keep the command and tool surfaces of Open Second Brain stable as registrations change independently, and let independent timing folds merge without losing measurements.

## ADDED Requirements

### Requirement: One registration per owner and surface

Each represented planned module SHALL have one registration file in each entry unit where it contributes. Each full command path or tool name SHALL belong to exactly one such file, including its order and any tool-specific scope and profile membership. Shared composition MAY list owners and general policies but SHALL have no second item inventory.

#### Scenario: A mixed family

- **WHEN** two owners contribute children to the same namespace or use definitions from one array
- **THEN** changing one owner's existing registration requires no change to the other owner or shared composition

#### Scenario: An ambiguous contribution

- **WHEN** assembly encounters a repeated path or tool name, a missing parent, a position collision within one sequence, repeated membership in a window or a tool reference with zero or multiple matching definitions
- **THEN** it fails with the offending path, name or sequence and position

### Requirement: The command tree retains its public contract

The CLI SHALL preserve the existing exports, raw and inherited manifests, sibling and flag order, summaries, runnable status, optional fields, freezing, help, usage, completions and lazy loading.

#### Scenario: Owners interleave

- **WHEN** one owner supplies the first and third children and another supplies the middle child of a runnable namespace
- **THEN** either contribution order produces the same ordered tree without loading handlers

#### Scenario: Local names repeat

- **WHEN** two parents have a child called `status` and only one declares JSON
- **THEN** both keep their own raw flags and each has one JSON flag after inheritance

### Requirement: Tool scopes and profiles retain their public contract

MCP SHALL preserve ordered tables and Brain subset, handlers, schemas, dispatch metadata, visibility, lookup errors, raw profiles, defaults, explicit overrides and effective capability reports.

#### Scenario: Hidden tools remain callable

- **WHEN** a catalog table is built between two full tables
- **THEN** a newly hidden tool remains callable and hydratable, hydration can describe itself and neither full table gains the hidden mark

#### Scenario: Two orders apply

- **WHEN** writer tools occur in different orders in the table and a profile window
- **THEN** writer scope follows table order without hydration and the raw window keeps its original order

#### Scenario: Unknown profile

- **WHEN** an unknown name or an inherited object property is requested as a profile
- **THEN** resolution reports the unknown name and server startup refuses it

### Requirement: Independent compatibility evidence

Existing CLI and MCP snapshot checks SHALL pass byte for byte against unchanged records. The unchanged start-up smoke test SHALL verify the current inventory and registry assembly. Manifest, feature catalog and live Hermes schema comparisons SHALL pass.

#### Scenario: A permutation preserves the count

- **WHEN** two distinct adjacent commands or visible tools exchange places in synthetic input
- **THEN** the corresponding rendered bytes differ from the original record

### Requirement: Independent timing folds

A fold SHALL write only `.github/test-timings/<platform>/<run-id>.json` with combined raw shard measurements. Only `windows` and `linux` and canonical positive decimal run IDs are valid. Identical retries SHALL leave the file untouched. A conflicting retry, failed download, empty measurement set or malformed input SHALL fail with a diagnostic and leave all previous data intact.

#### Scenario: Independent branches measure the same test

- **WHEN** separate branches fold different runs for the same platform from one base
- **THEN** their written paths are disjoint and their union retains both measurements without a shared edit

#### Scenario: A run is repeated

- **WHEN** a second download for the same platform and run changes a duration
- **THEN** the fold reports the conflict and preserves the first file

### Requirement: Portable timing data

Base maps, shard inputs and run files SHALL use version 1 with a `files` map of relative test paths to nonnegative safe integer milliseconds. Normalize backslashes to slashes, preserve case and compare exactly. Reject duplicate normalized keys within a map or across shards of one run. Emit sorted keys in code unit order and LF endings. Invalid data SHALL fail before publishing output or starting the suite.

#### Scenario: Ambiguous measurement

- **WHEN** two shards give the same path with different separators
- **THEN** the fold names that path and publishes nothing

#### Scenario: Invalid contribution

- **WHEN** a committed run contains a negative duration
- **THEN** staging names that input and publishes no partial map

### Requirement: Deterministic shard input

Each shard SHALL receive byte-identical version 1 JSON for its platform and revision. Start with `.github/<platform>-test-timings.json` and replay that platform's runs in increasing numeric ID order. First measurements set values. Later ones replace them with the mean rounded half up at each step. Keep unmeasured values. Emit only tracked test paths with known weights. Bun SHALL update only temporary copies.

#### Scenario: Run order matters

- **WHEN** a test starts at 10 ms, run 2 measures 15 and run 10 measures 30
- **THEN** either merge order produces 22 ms, unaffected by run 2 on the other platform

#### Scenario: Inventory changes

- **WHEN** a measured path uses backslashes, another differs from the tracked spelling only in case, a third was deleted and a new test has no sample
- **THEN** only the first gets an entry on either platform and Bun assigns unknown tests its median weight

#### Scenario: No runs yet

- **WHEN** the platform has no run directory
- **THEN** staging yields the starting map restricted to tracked tests
