# Spec Delta

## ADDED Requirements

### Requirement: Rule D7 reaches every undeclared file

The document SHALL state that rule D7 judges every undeclared file under `src/core`, that a file which moves or is cut keeps its place in a list by the names it declares, and that a declaration records for a caller only the imports it had before. It SHALL state which reverts the gate accepts.

#### Scenario: Preparing a door by a cut

- **WHEN** a contributor cuts a listed file so that a door can be made
- **THEN** the document says that the callers may follow the moved names and may not take new ones in the same change
