# Spec Delta

## ADDED Requirements

### Requirement: The gate reads base sources only to judge a successor

The gate SHALL read source texts of the base only when a line of a caller or an entry a declaration records would otherwise be refused, and only the files that can give the origin. A text that cannot be read or parsed SHALL give a finding and never an acceptance.

#### Scenario: A change without a new target

- **WHEN** a change adds no line and no entry for a caller
- **THEN** the gate reads no source text of the base

#### Scenario: An unreadable origin

- **WHEN** the base text of the only possible origin cannot be parsed
- **THEN** the gate fails and names that file

### Requirement: The lists are boundary metadata

The line `callers units` SHALL never leave `boundaries/recorded.txt` once a base holds it. The selection of tests SHALL treat the files the gate defines under `boundaries/callers/` as boundary metadata, by exact path.

#### Scenario: A shrunk list

- **WHEN** a change removes one line of a list together with the import
- **THEN** the selection of tests does not run everything because of the list
