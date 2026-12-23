# Spec Delta

## ADDED Requirements

### Requirement: The door adds no file to a load point

A change that moves names behind the door SHALL add no file to the load set of any existing load point, a door or a kernel file included, and SHALL need no accepted load. Minting an identifier SHALL not load the engine.

#### Scenario: A kernel file joins the engine's imports

- **WHEN** a point that already loads the engine gains a kernel file
- **THEN** the raw comparison of loads names the point and the file

#### Scenario: Search mints an identifier

- **WHEN** a load point uses only the function that mints identifiers
- **THEN** its load set holds no file of the engine

### Requirement: The release states its level and its limits

The contract page SHALL group the names of the door by operation and state the level, the number of files of the row still outside and each exception of the declaration with its owner and the change that ends it. The engine SHALL gain no exception.

#### Scenario: A reader asks what is left

- **WHEN** the contract page and the declaration are compared
- **THEN** both name the same two exceptions, `core/store/constants.ts` and `core/store/format-doc-text.ts`

#### Scenario: An exception is added

- **WHEN** a file of the engine imports another source file outside its allowed modules
- **THEN** the gate fails, because the declaration does not list it

## MODIFIED Requirements

### Requirement: One portable storage boundary

Open Second Brain SHALL expose one tier 2 storage module at `src/core/store-engine/index.ts`, whose declaration and catalogue row agree. The door SHALL expose exactly the names its surface test pins, by named exports of files of the module, and share one protocol with legacy callers. The engine SHALL have no feature, host or entry dependency, even through a shim. A file SHALL enter the module without a new shim and without a change of behaviour in the same pull request.

#### Scenario: The implementation diff is checked

- **WHEN** a pull request moves names or files into the engine
- **THEN** its difference holds the moved declarations, import statements, references and generated records only, and a correction of behaviour is in another pull request

#### Scenario: An outside caller reaches the engine

- **WHEN** a source or test uses a private engine file directly, even in a type position
- **THEN** the change fails acceptance even if the first declaration could record that edge

#### Scenario: The legacy adapter values

- **WHEN** the surface check compares the door with its literal list of values, types and signatures
- **THEN** it finds the operations of the protocol, the legacy adapter values `buildRecord`, `initPreflight`, `createFileOnce` and `writeBlob`, the descriptor type, the partition path, the guard of derived files and the reconciliation report, and nothing else

#### Scenario: The door spreads

- **WHEN** a feature fold is exported, an operation is missing or a context parameter becomes optional
- **THEN** the surface check fails and identifies the differing name or signature

#### Scenario: Type-only drift

- **WHEN** a synthetic consumer loses a result type, a required location or service becomes optional, or a descriptor is passed as a live handle
- **THEN** the TypeScript compiler checks fail at the intended assertion even if the runtime export names are unchanged

#### Scenario: A failure crosses the boundary

- **WHEN** a legacy caller receives any error class the door exports, from an open, an initialisation, an append, a lock, an envelope or an unsafe path
- **THEN** the old and door constructors are identical for every such class, `instanceof` and the discriminants agree across both interfaces and existing recovery still runs

#### Scenario: An old writer and a new reader

- **WHEN** an existing product command and a door call append in turn to the same temporary store
- **THEN** each interface can read the other's records with the same identities, contents and order
