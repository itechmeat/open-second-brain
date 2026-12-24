# Spec Delta

## ADDED Requirements

### Requirement: Shared answer rules have a row of their own

The catalogue SHALL hold the row `core/answers`, of the domain layer and tier 0, directly after `core/brain/policy`. It SHALL own the rules commands and tools share when they shape an answer: counts, cursors, progress, response shape and the limits of a model window. The relative order of the other rows SHALL NOT change.

#### Scenario: Who owns the response shape

- **WHEN** a contributor looks up the owner of `response-shape.ts`
- **THEN** the row `core/answers` gives it, and no entry unit or feature row does

#### Scenario: The order of the older rows

- **WHEN** the order check compares the rows with the recorded order
- **THEN** every older pair keeps its order, and the new row is the only addition

### Requirement: Every flat-root file has an owner

Each file of the two flat roots SHALL be claimed by a group of the row that owns its subject, wherever the file lies. Recording an owner SHALL move no file. The facade `createBrain` SHALL belong to `core/serving`, since an owner in the row of the configuration would tie every module it opens to the cycle of that row.

#### Scenario: A file without an owner

- **WHEN** a flat-root file matches no group
- **THEN** the test of the owners names the file and fails

#### Scenario: The cycle after the owners

- **WHEN** the cycle report runs once every owner is recorded
- **THEN** its members are policy, secrets, runtime and the store engine, as before

## MODIFIED Requirements

### Requirement: One row per planned module

The catalogue SHALL list every planned module once, with its name (the path of its planned root relative to `src/`), its layer, its tier, whether it is portable, the existing units that feed it whole, the flat-root groups that feed it, and the modules it may depend on. The number of modules below the composition layer SHALL be between 20 and 40, and the composition layer SHALL hold exactly the entry units.

#### Scenario: Looking up a directory

- **WHEN** a contributor wants to know which module a directory under `src/core` or `src/core/brain` is planned to belong to
- **THEN** the directory is named as feeding exactly one module

#### Scenario: Counting modules

- **WHEN** the modules below the composition layer are counted
- **THEN** the count is between 20 and 40

#### Scenario: The briefs and the session context

- **WHEN** the catalogue is read for the files that brief a person and the files that give a session its context
- **THEN** they are two rows, and the hypothesis that tested them is recorded as settled
