# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the shared names of maintenance and diagnostics

The `core/paths` door SHALL export the detector ids, the lane limits and task names, the caps of the journal and of the dead weight list, the lint kind, the nine check codes, the storage defaults, the supported configuration versions and the storage capacity error with its codes. They SHALL be declared in files the door loads already. The files that declared them before SHALL be gone or import them, with no forwarding file.

#### Scenario: The same values

- **WHEN** the test compares each exported name with the value it had in its former file
- **THEN** all are equal, and the error class keeps its name and codes

#### Scenario: The door grows no file

- **WHEN** the load of a hook that uses only the `core/paths` door is measured
- **THEN** its total equals the base

#### Scenario: A name declared twice

- **WHEN** a unit declares one of the names again
- **THEN** the inventory test of the door fails and names it
