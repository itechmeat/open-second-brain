# Spec Delta

## MODIFIED Requirements

### Requirement: Declarations are discovered from the inventory of all files

Units, declarations and layout facts SHALL be derived from an inventory of every file under `src/`, not from the TypeScript files alone. A unit that is not a flat root and whose root holds a `module.json` SHALL be counted as declared, also when it holds no other file. A `module.json` anywhere else SHALL be counted as misplaced. The gate SHALL read the contents of placed declarations to enforce the module rules. A malformed declaration SHALL still count as placed when its path qualifies.

#### Scenario: A unit root with only a declaration

- **WHEN** `src/core/fs/module.json` exists and the directory holds no TypeScript file
- **THEN** the unit `core/fs` exists and is counted as declared

#### Scenario: A file of another extension in a flat root

- **WHEN** a file `src/core/notes.json` is added
- **THEN** it is counted among the files of that flat root and one L4 record names it

#### Scenario: A declaration deeper inside a unit

- **WHEN** a `module.json` lies in a subdirectory of a unit or in a flat root
- **THEN** it is counted as misplaced and one L5 record names it
