# Spec Delta

## Purpose

Independent registrations for the command line and MCP server of Open Second Brain, with stable composition and independent test timing contributions.

## ADDED Requirements

### Requirement: One registration per owner and surface

Each entry unit SHALL hold one registration file per planned module represented on that surface. Each command path and tool name SHALL have exactly one owner. Tool-specific scope and profile membership SHALL live with that registration. Shared composition MAY enumerate owners and define general policies. It SHALL contain no duplicate per-item inventory.

#### Scenario: A mixed family

- **WHEN** a parent has children from several owners, or an existing array supplies tools to several owners
- **THEN** each contribution can change in its owner's file without editing another owner or the composer

#### Scenario: An ambiguous registration

- **WHEN** contributions repeat a full command path or tool name, collide at a position in the same sequence, reference a missing parent or fail to resolve a tool definition uniquely
- **THEN** assembly fails and identifies the offending path, name or position

### Requirement: The command tree retains its public contract

The command manifest and its existing exports SHALL preserve the raw and inherited trees, command and flag order at every depth, runnable status, summaries, help, usage and completions. Reading the manifest SHALL load no command handlers.

#### Scenario: Owners interleave

- **WHEN** two siblings belong to one owner and the sibling between them belongs to another
- **THEN** reversing the order of the contributions still yields the same three siblings in the original order

#### Scenario: Local names repeat

- **WHEN** two parents each have a child called `status` and one child already declares JSON
- **THEN** both children survive with their own flags and each receives exactly one JSON flag in the inherited tree

### Requirement: Tool scope and profile behaviour stays intact

The MCP exports SHALL preserve the ordered definitions, handler bindings, schemas, dispatch metadata, visibility and callable tools of every scope, the ordered Brain subset, the profile definitions and the effective capability reports. Existing defaults, explicit overrides, refusals and lookup errors SHALL remain unchanged.

#### Scenario: The same tool has different visibility

- **WHEN** a tool outside the compact surface is built into the catalog scope
- **THEN** it remains callable and available to hydration, stays out of the listing and does not acquire a hidden mark in another full build

#### Scenario: Two orders apply

- **WHEN** writer tools occur in a different order in the full table and in a profile window
- **THEN** writer scope follows the table, omits hydration and the profile retains its original ordered window

#### Scenario: A profile is unknown

- **WHEN** an unknown name or an inherited object property is requested
- **THEN** resolution reports the unknown profile and the server refuses to start with it

### Requirement: The compatibility records are independent

All existing CLI and MCP snapshot comparisons SHALL pass byte for byte against the unchanged records. The unchanged start-up smoke test SHALL load the expanded inventory and assemble all registries. The manifest, catalog and live Hermes schema checks SHALL pass.

#### Scenario: A permutation preserves the count

- **WHEN** a synthetic surface swaps two different adjacent commands or visible tools
- **THEN** comparison to its original record fails even though the population is unchanged

### Requirement: Each timing fold is independent

A successful fold SHALL write only `.github/test-timings/<platform>/<run-id>.json`, containing the combined raw shard measurements. Identical retries SHALL leave the file untouched. A different payload at the same path, a failed download, no measurements, duplicate normalized keys within a run or invalid input SHALL fail with a diagnostic and leave committed inputs and any previous output intact.

#### Scenario: Independent branches measure the same file

- **WHEN** two different runs fold timings on separate branches from the same base
- **THEN** the sets of written paths are disjoint and their union retains both samples without editing a common file

#### Scenario: A measurement is ambiguous

- **WHEN** separate shards of a run give the same test with different separators
- **THEN** the fold fails naming that path and writes no partial result

### Requirement: Timing files are portable

Inputs SHALL use version 1 with a `files` map of repository-relative test paths to nonnegative integer milliseconds. Normalize backslashes to slashes before comparison, preserve case and compare exactly. Emit sorted keys in code unit order with LF endings. Only `windows` and `linux` and canonical positive decimal run ids are valid. Invalid inputs SHALL fail staging before tests start.

#### Scenario: A malformed contribution

- **WHEN** one committed run contains a negative duration
- **THEN** staging fails naming the input without producing a partial timing map

### Requirement: Shards receive one deterministic timing map per platform

Each shard SHALL receive byte-identical version 1 JSON for its platform, starting from `.github/<platform>-test-timings.json` and replaying runs by increasing numeric id. First samples set values, later samples replace them with the mean rounded half up. Keep unmeasured values. Include only paths tracked by `git ls-files 'tests/*.test.ts'` with known weights, leaving unknowns to Bun's median. Updates SHALL affect temporary copies only.

#### Scenario: Run order matters

- **WHEN** the base gives a test 10 ms, run 2 measures 15 and run 10 measures 30
- **THEN** the staged value is 22 ms in either merge order, with no effect from the other platform's run 2

#### Scenario: An inventory changes

- **WHEN** a measured path uses backslashes, another differs from the tracked spelling only in case, a third was deleted and a new test has no sample
- **THEN** the first path matches by normalized spelling and the other three have no output entry on either platform

#### Scenario: No folds yet

- **WHEN** a platform has no run directory
- **THEN** every shard receives the matching starting map restricted to tracked tests
