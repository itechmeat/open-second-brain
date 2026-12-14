# modularity-conventions Specification Delta

## ADDED Requirements

### Requirement: Two levels of a module

The document SHALL define two levels of a module: declared, once its valid declaration exists, and graduated, by conditions a program decides from the tree, the baseline and the contract page. It SHALL state that a change that declares a module names declared as its level.

#### Scenario: What a graduated module meets

- **WHEN** a reader lists what a graduated module must meet
- **THEN** the document names five conditions: every file the catalogue plans for it lies under its root, it lists no exception, the baseline records no breach in its files and no import of its inner files from outside `tests/`, no shim targets its files, and it records no exception to a Review rule

#### Scenario: A module with recorded test edges only

- **WHEN** a reader checks whether a module whose only remaining recorded edges come from test files is graduated
- **THEN** the document says that it is, because tests keep their recorded edges

### Requirement: The door load of a change

The document SHALL define a load point and SHALL state that a change that declares a module or moves an importer to a door adds to no existing load point a file other than a door of a declared module or a file of a declared kernel module, unless the change names that point and those files as an accepted load.

#### Scenario: A light command of a heavy module

- **WHEN** a contributor routes a command of a module whose door loads many files
- **THEN** the document tells them to load the door by a literal dynamic import inside the command's handler, and that start-up and other commands must not load it

#### Scenario: A lighter door

- **WHEN** a contributor wants importers at busy load points to pay less for a heavy door
- **THEN** the document names three remedies that keep one door: loading at the point of use, a handle whose methods load operation groups on demand, and lowering pure facts into a lower module

### Requirement: Exceptions to Review rules are kept with the module

The document SHALL state that an exception to a Review rule of a declared module is recorded on the module's contract page with its rule id, its subject and the condition that ends it, that a module with such an exception has a contract page whatever its tier, and that rule R1 takes no exception.

#### Scenario: A memo keyed by the vault

- **WHEN** a portable module keeps a module-level memo keyed by the resolved vault root, which checks its source on every call
- **THEN** the document treats the memo as state that depends on a vault, and the exception is recorded on the contract page with the handle that will hold it

#### Scenario: A table keyed by content

- **WHEN** a portable module keeps a module-level table keyed by immutable content that holds no root, handle or identity
- **THEN** the document treats it as a pure lookup table, which needs no exception

### Requirement: Breaches a unit carries into its declaration

The document SHALL state that a unit carries into its declaration the breaches of its own files that the baseline records, that its declaration adds none, and that those breaches keep it from graduating until they are gone.

#### Scenario: A recorded read of the environment

- **WHEN** a unit whose file holds a recorded C2 breach is declared as a portable module
- **THEN** the document says the breach stays tolerated, is named with its end condition on the contract page, and keeps the module declared

## MODIFIED Requirements

### Requirement: Tiers

The document SHALL define verification tiers 0, 1 and 2 in one short section: what a module of each tier owes beyond its door and declaration, including the contract page and the two-vault test, which applies to every module of tier 1 or 2 whose door touches a vault or a store. For tier 2 it SHALL refer to the rules of protocol verification and say when that evidence must be complete.

#### Scenario: What a tier 1 module owes

- **WHEN** a contributor reads the tier section
- **THEN** they can list what a tier 1 module must have before it counts as done

#### Scenario: A host module that keeps state per vault

- **WHEN** a host module of tier 1 reads and writes state of the vault it is given
- **THEN** the document requires the two-vault promise and its test

#### Scenario: Tier 2 evidence before the declaration

- **WHEN** the model of a tier 2 protocol is ready before its module can be declared
- **THEN** the document permits it to land against the code where it lies, and requires it complete no later than the declaring change

### Requirement: Relocation and re-export shims

The document SHALL state that a relocation and a behaviour change never share a pull request, without exception, list the edits a relocation pull request may hold, define the exact form of a re-export shim left at the old path, what a shim is exempt from while it exists, the three steps of its life and which of them may share a pull request, that a shim gains no new importer and never chains, and which files are not relocated by this procedure.

#### Scenario: Moving a file

- **WHEN** a contributor relocates a file by the document alone
- **THEN** existing importers of the old path keep working after the first step, and the document names the references that are not imports and must change with it

#### Scenario: A file that reads resources beside it

- **WHEN** a contributor wants to relocate a file that reads files next to its own location
- **THEN** the document says that it moves with those files in one change, without a shim

#### Scenario: Moving and rewriting together

- **WHEN** a contributor wants the move and the rewrite of the importers in one pull request
- **THEN** the document permits it, keeps the shims until a later pull request removes them, and forbids removing a shim in the pull request that creates it
