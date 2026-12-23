# Spec Delta

## ADDED Requirements

### Requirement: The lists of the callers are tracked data

The gate SHALL read the files under `boundaries/callers/` from the tree, from the index with `--staged` and from the base, with the rules for line endings and malformed lines that hold for the baseline. A file there that no capability defines SHALL be a finding. The line `callers flat-roots` SHALL never leave `boundaries/recorded.txt` once a base holds it.

#### Scenario: An unknown list

- **WHEN** `boundaries/callers/` holds a file named after a directory that is no caller
- **THEN** the gate fails and names the file

#### Scenario: A second first recording

- **WHEN** a change deletes the lists and their line and runs the update on a tree with a new target
- **THEN** the gate with the base fails
