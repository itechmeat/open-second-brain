# modularity-conventions Specification Delta

## ADDED Requirements

### Requirement: Two levels of a module

The document SHALL define two levels of a module: declared, once its valid declaration exists, and graduated, by conditions a program decides from the tree, the baseline, the package file list and the contract page. It SHALL state that a change that declares a module names declared as its level, and that a declaration whose fields cannot be used has neither level.

#### Scenario: What a graduated module meets

- **WHEN** a reader lists what a graduated module must meet
- **THEN** the document names five conditions: every file the catalogue plans for it lies under its root, it lists no exception, the baseline records no entry for its own files and no import of its inner files from a file the package ships, no shim targets its files or lies under its root, and its contract page exists and records no exception to a Review rule

#### Scenario: A module with recorded test edges only

- **WHEN** a reader checks whether a module whose only remaining recorded edges come from test files or from development scripts the package does not ship is graduated
- **THEN** the document says that it is, because those importers keep their recorded edges and do not ship

### Requirement: The door load of a change

The document SHALL define a load point and the set of files it loads, and SHALL state that a change that declares a module or moves an importer to a door adds to no existing load point a file other than a door of a declared module or a file of a declared kernel module, unless the change names that point and those files as an accepted load. A moved file SHALL be compared with the path it succeeds.

#### Scenario: A light command of a heavy module

- **WHEN** a contributor routes a command of a module whose door loads many files
- **THEN** the document tells them to load the door by a literal dynamic import inside the command's handler, and that start-up and other commands must not load it

#### Scenario: A lighter door

- **WHEN** a contributor wants importers at busy load points to pay less for a heavy door
- **THEN** the document names three remedies that keep one door: loading at the point of use, a handle whose methods load operation groups on demand, and lowering pure facts into a lower module

#### Scenario: What a load point loads

- **WHEN** a reader asks which files a load point loads
- **THEN** the document says: the point itself and every file reached from it by static value edges, following relative specifiers to files under `src/` and `hooks/`, with type-only edges ignored and each literal dynamic import target counted as a load point of its own

#### Scenario: A hook that reaches the source through a helper

- **WHEN** a top-level hook imports a helper under `hooks/lib/` that imports source files
- **THEN** the document counts the helper and those source files in the hook's load set

### Requirement: Exceptions to Review rules are kept with the module

The document SHALL state that an exception to a Review rule of a declared module is recorded on the module's contract page with its rule id, its subject and the condition that ends it, that every declared module has a contract page whatever its tier, and that rule R1 takes no exception.

#### Scenario: A memo keyed by the vault

- **WHEN** a portable module keeps a module-level memo keyed by the resolved vault root, which checks its source on every call
- **THEN** the document treats the memo as state that depends on a vault, and the exception is recorded on the contract page with the handle that will hold it

#### Scenario: A value keyed by a handle

- **WHEN** a portable module keeps a module-level map keyed by an object that belongs to one vault or store, such as a handle or a fold
- **THEN** the document treats the map as state that depends on that vault

#### Scenario: A table keyed by content

- **WHEN** a portable module keeps a module-level table keyed by immutable content that holds no root, handle or identity
- **THEN** the document treats it as a pure lookup table, which needs no exception

### Requirement: Breaches a unit carries into its declaration

The document SHALL state that a unit carries into its declaration every entry the baseline records whose file or importing file lies in it, that its declaration adds none, that the baseline stays their only record, and that those entries keep it from graduating until they are gone.

#### Scenario: A recorded read of the environment

- **WHEN** a unit whose file holds a recorded C2 breach is declared as a portable module
- **THEN** the document says the breach stays tolerated, is not repeated on the contract page, and keeps the module declared

### Requirement: The condition of an exception follows its target

The document SHALL give one fixed form of the condition of an `exceptions` entry for each kind of target, decided by the owner the module catalogue plans for the file and by whether the declaring module may import that owner. A shim SHALL take the form of its target. It SHALL state that a declaring change carries no entry that names a shim or states that the import is removed.

#### Scenario: A renamed catalogue row

- **WHEN** a change renames a row of the catalogue that the condition of an entry names
- **THEN** the document requires that change to rewrite that condition in the same pull request

## MODIFIED Requirements

### Requirement: Tiers

The document SHALL define verification tiers 0, 1 and 2 in one short section: what a module of each tier owes beyond its door and declaration, including the contract page, which every declared module has and which holds promises from tier 1 on, and the two-vault test, which applies to every module of tier 1 or 2 whose door touches a vault or a store. For tier 2 it SHALL refer to the rules of protocol verification and say when that evidence must be complete.

#### Scenario: What a tier 1 module owes

- **WHEN** a contributor reads the tier section
- **THEN** they can list what a tier 1 module must have before it counts as done

#### Scenario: A host module that keeps state per vault

- **WHEN** a host module of tier 1 reads and writes state of the vault it is given
- **THEN** the document requires the two-vault promise and its test

#### Scenario: Tier 2 evidence before the declaration

- **WHEN** the model of a tier 2 protocol is ready before its module can be declared
- **THEN** the document permits it to land against the code where it lies, and requires it complete no later than the declaring change

#### Scenario: The page of a tier 0 module

- **WHEN** a tier 0 module is declared
- **THEN** the document requires a contract page with its title, its state and any exception to a Review rule, and no promises

### Requirement: Relocation and re-export shims

The document SHALL state that a relocation and a behaviour change never share a pull request, without exception, list the edits a relocation pull request may hold, define the exact form of a re-export shim left at the old path, what a shim is exempt from while it exists, the three steps of its life and which of them may share a pull request, that a shim gains no new importer and never chains, and which files are not relocated by this procedure.

#### Scenario: Moving a file

- **WHEN** a contributor relocates a file by the document alone
- **THEN** existing importers of the old path keep working after the first step, and the document names the references that are not imports and must change with it

#### Scenario: A file that reads resources beside it

- **WHEN** a contributor wants to relocate a file that reads files next to its own location
- **THEN** the document says that it moves with those files in one pull request, without a shim

#### Scenario: Moving and rewriting together

- **WHEN** a contributor wants the move and the rewrite of the importers in one pull request
- **THEN** the document permits it, lets the rewrite change only the import specifiers of the importers, keeps the shims until a later pull request removes them, and forbids removing a shim in the pull request that creates it

#### Scenario: A claim into a declared module

- **WHEN** a relocation moves a file into a module that is already declared
- **THEN** the document keeps every importer outside that module on the shim, with the edge recorded when the shim was created, until a later pull request moves it to the door under the load rule, and never rewrites it to the inner path

#### Scenario: A moved file that another declaration excepts

- **WHEN** a relocation moves a file that an entry of another declaration names, and the move changes the form of that entry's condition
- **THEN** the document requires the relocation to rewrite that condition in the same pull request
