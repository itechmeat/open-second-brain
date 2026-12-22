# Spec Delta

## ADDED Requirements

### Requirement: The creation of a store lies with the installation

The step that creates the configured store of a machine and binds the machine to it SHALL lie under the root of `core/install`, the catalogue SHALL name `core/install` as its owner, and no file SHALL remain at its former path under `core/upkeep`.

#### Scenario: Looking up the step

- **WHEN** the file that declares `ensureBrainStore` is looked up
- **THEN** it is `src/core/install/init-store.ts`, and nothing lies at `src/core/upkeep/init-store.ts`

#### Scenario: Installation without upkeep

- **WHEN** the imports of `core/install` are measured after the move
- **THEN** none leads to `core/upkeep`

#### Scenario: A store is created

- **WHEN** a brain is initialised on a machine with no store, or the store migration creates one
- **THEN** the store, its identity, the claims and the messages are the same as before the move
