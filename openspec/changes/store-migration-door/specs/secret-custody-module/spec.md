# Spec Delta

## MODIFIED Requirements

### Requirement: One declared custody boundary

The unit `src/core/brain/secrets/` SHALL declare `core/brain/secrets` as domain tier 2 and reach the level declared. Its only door SHALL be `index.ts` with explicit named re-exports of local bindings and separate type exports. Verification SHALL pin both inventories. The value inventory SHALL include `resolveNamedSecret` from the resolver file, and `copyOwnerOnly` and `ensureOwnerOnlyRoot` from `owner-copy.ts`, the file that defines them.

#### Scenario: The module is declared

- **WHEN** the module listing of the boundaries measurement runs on the result
- **THEN** it prints `level declared` with one `unmet` line for each condition of graduation the design expects, and no `inner`, `shim`, `host` or `later` line

#### Scenario: A new consumer reaches behind the door

- **WHEN** a command whose inner imports were removed imports `listSecrets` from `store.ts` again
- **THEN** the boundary gate rejects the new inner edge under D1

#### Scenario: A compatibility dependency ends

- **WHEN** a file becomes part of a declared dependency or its last import disappears
- **THEN** the file exception must disappear in the same change
- **AND** the dependency enters `allow` only if the unit imports its door

#### Scenario: The declaring change adds an inner edge

- **WHEN** the change that declares the module adds an import of an inner file, such as a type-only import of `envelope.ts` in `src/cli/bootstrap/run.ts`
- **THEN** the recorded D1 entries into the unit differ from the base inventory minus the removed pairs and acceptance fails naming the pair

#### Scenario: A private helper appears in the door

- **WHEN** a named export exposes `readStore` or `resolveSecretForExec`
- **THEN** the inventory check fails even though the export uses valid syntax

#### Scenario: The named resolve is taken through the door

- **WHEN** the handler of the `decision-model` command group needs the named resolve
- **THEN** it takes `resolveNamedSecret` from the door by a literal dynamic import at its demand point, the binding is the one the resolver file defines, and the door test lists the name

#### Scenario: The composer of the migration takes the owner-only copies

- **WHEN** the builder of the host record of the store migration or the applying form of the state move resolves
- **THEN** its `copyOwnerOnly` and `ensureOwnerOnlyRoot` are the bindings the door exports, the door test lists both names, no file of the store migration imports the door for them, and the door loads no file it did not load before
