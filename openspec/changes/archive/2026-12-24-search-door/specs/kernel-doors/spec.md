# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the refusal of a missing operation

The `core/paths` door SHALL export the class `MissingOperationError`, a subclass of `TypeError` declared in `src/core/paths/platform-dirs.ts`. `requirePolicyOperations` SHALL raise it, with the messages it has now, for a missing value and for a missing member. The door SHALL export `requireOperationFacts`, which raises it for a constant member that is undefined.

#### Scenario: Callers that test for a TypeError

- **WHEN** a note write with a missing policy member is refused
- **THEN** the error is an instance of `TypeError` and of `MissingOperationError`, and its message is unchanged

#### Scenario: A missing constant

- **WHEN** `requireOperationFacts` reads a value without `ENTITY_STATUS_SCOPE`
- **THEN** it raises `MissingOperationError` naming that member and the consumer
