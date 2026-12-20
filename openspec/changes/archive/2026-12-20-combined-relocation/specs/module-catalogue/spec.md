# Spec Delta

## MODIFIED Requirements

### Requirement: One row per planned module

The catalogue SHALL list every planned module once, with its name (the path of its planned root relative to `src/`), its layer, its tier, whether it is portable, the existing units that feed it whole, the flat-root groups that feed it, and the modules it may depend on. The number of modules below the composition layer SHALL be between 20 and 39, and the composition layer SHALL hold exactly the entry units.

#### Scenario: Looking up a directory

- **WHEN** a contributor wants to know which module a directory under `src/core` or `src/core/brain` is planned to belong to
- **THEN** the directory is named as feeding exactly one module

#### Scenario: Counting modules

- **WHEN** the modules below the composition layer are counted
- **THEN** the count is between 20 and 39

#### Scenario: The briefs and the session context

- **WHEN** the catalogue is read for the files that brief a person and the files that give a session its context
- **THEN** they are two rows, and the hypothesis that tested them is recorded as settled
