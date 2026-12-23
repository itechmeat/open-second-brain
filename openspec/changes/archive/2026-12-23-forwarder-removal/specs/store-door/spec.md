# Spec Delta

## ADDED Requirements

### Requirement: The format names have one home

The names of the store format that the engine reads SHALL be declared in the engine. `src/core/store/constants.ts` SHALL keep only names the engine does not read, and SHALL import nothing from the engine.

#### Scenario: A setting key without the engine

- **WHEN** a load point takes only setting keys from `core/store/constants.ts` after the names have left it
- **THEN** its load set holds no file of the engine

#### Scenario: A released store

- **WHEN** a store of each released version is opened
- **THEN** it is read and upgraded as before

## MODIFIED Requirements

### Requirement: The release states its level and its limits

The contract page SHALL group the names of the door by operation and state the level, the number of files of the row still outside and each exception of the declaration with its owner and the change that ends it. The engine SHALL gain no exception.

#### Scenario: A reader asks what is left

- **WHEN** the contract page and the declaration are compared
- **THEN** both name the same single exception, `core/store/format-doc-text.ts`

#### Scenario: An exception is added

- **WHEN** a file of the engine imports another source file outside its allowed modules
- **THEN** the gate fails, because the declaration does not list it
